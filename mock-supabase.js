'use strict';
/**
 * A small local imitation of the parts of Supabase that WishCraft uses:
 *   - PostgREST  (/rest/v1/<table>)       insert / select / patch / delete with eq. filters
 *   - Storage    (/storage/v1/object/...) private bucket upload / download / delete
 * Table columns, NOT NULL rules, defaults and the status CHECK are read from supabase/schema.sql,
 * so if the server's column names ever drift from the SQL file, the tests fail.
 *
 * This is a stand-in for testing without internet access. It is NOT the real Supabase.
 */
const http = require('http');
const fs = require('fs');
const path = require('path');

function parseSchema(sql) {
  const tables = {};
  const re = /create table if not exists public\.(\w+) \(\n([\s\S]*?)\n\);/g;
  let m;
  while ((m = re.exec(sql))) {
    const cols = {};
    for (const raw of m[2].split('\n')) {
      const line = raw.trim().replace(/,$/, '');
      if (!line || /^(constraint|primary|check|unique|foreign)/i.test(line)) continue;
      const name = line.split(/\s+/)[0];
      const def = /default\s+(?:'([^']*)'|(now\(\)))/i.exec(line);
      const chk = /check \((\w+) in \(([^)]*)\)\)/i.exec(line);
      cols[name] = {
        required: /not null/i.test(line) && !def && !/primary key/i.test(line) ? true : /primary key/i.test(line),
        def: def ? (def[2] ? '__now__' : def[1]) : undefined,
        allowed: chk ? chk[2].split(',').map((x) => x.trim().replace(/'/g, '')) : null,
      };
    }
    tables[m[1]] = cols;
  }
  return tables;
}

function startMockSupabase({ key, bucketPublic = false, dropTables = [] }) {
  const schema = parseSchema(fs.readFileSync(path.join(__dirname, '..', 'supabase', 'schema.sql'), 'utf8'));
  for (const t of dropTables) delete schema[t];
  const state = {
    schema,
    tables: { orders: [], messages: [] },
    objects: new Map(),
    log: [],
    failRest: false,
    failStorage: false,
    forceConflicts: 0,
  };

  const json = (res, status, obj) => {
    const b = Buffer.from(JSON.stringify(obj));
    res.writeHead(status, { 'Content-Type': 'application/json', 'Content-Length': b.length });
    res.end(b);
  };

  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = Buffer.concat(chunks);
    const u = new URL(req.url, 'http://mock');
    const auth = req.headers.authorization;
    state.log.push({ method: req.method, path: u.pathname, apikey: req.headers.apikey, authorization: auth });

    if (req.headers.apikey !== key || (auth !== undefined && auth !== 'Bearer ' + key)) {
      return json(res, 401, { message: 'Invalid API key', hint: 'mock' });
    }

    /* ---------------- PostgREST ---------------- */
    let m = /^\/rest\/v1\/(\w+)$/.exec(u.pathname);
    if (m) {
      if (state.failRest) return json(res, 500, { message: 'boom: internal detail that must never reach customers' });
      const table = m[1];
      const cols = schema[table];
      if (!cols) return json(res, 404, { code: 'PGRST205', message: `Could not find the table 'public.${table}' in the schema cache` });
      const rows = state.tables[table];
      const wantRep = /return=representation/.test(req.headers.prefer || '');
      const eq = [...u.searchParams].filter(([, v]) => v.startsWith('eq.')).map(([k, v]) => [k, decodeURIComponent(v.slice(3))]);
      const match = (r) => eq.every(([k, v]) => String(r[k]) === v);
      const checkCols = (obj) => {
        for (const k of Object.keys(obj)) {
          if (!cols[k]) return `Could not find the '${k}' column of '${table}' in the schema cache`;
          if (cols[k].allowed && obj[k] != null && !cols[k].allowed.includes(obj[k])) return `new row violates check constraint on ${k}`;
        }
        return null;
      };

      if (req.method === 'GET') {
        let out = rows.filter(match);
        const ord = u.searchParams.get('order');
        if (ord) {
          const [col, dir] = ord.split('.');
          out = out.slice().sort((a, b) => (String(a[col]) < String(b[col]) ? -1 : 1) * (dir === 'desc' ? -1 : 1));
        }
        const off = Number(u.searchParams.get('offset') || 0);
        const lim = Math.min(Number(u.searchParams.get('limit') || 1000), 1000);
        return json(res, 200, out.slice(off, off + lim));
      }
      if (req.method === 'POST') {
        let obj;
        try { obj = JSON.parse(body.toString('utf8')); } catch (_) { return json(res, 400, { message: 'bad json' }); }
        const err = checkCols(obj);
        if (err) return json(res, 400, { code: 'PGRST204', message: err });
        const row = {};
        for (const [name, c] of Object.entries(cols)) {
          let v = obj[name];
          if (v === undefined) v = c.def === '__now__' ? new Date().toISOString().replace('Z', '+00:00') : c.def !== undefined ? c.def : null;
          if (v === null && c.required) return json(res, 400, { code: '23502', message: `null value in column "${name}" violates not-null constraint` });
          row[name] = v;
        }
        if (state.forceConflicts > 0 && table === 'orders') { state.forceConflicts--; return json(res, 409, { code: '23505', message: 'duplicate key value violates unique constraint' }); }
        if (rows.some((r) => r.id === row.id)) return json(res, 409, { code: '23505', message: 'duplicate key value violates unique constraint' });
        rows.push(row);
        return wantRep ? json(res, 201, [row]) : (res.writeHead(201), res.end());
      }
      if (req.method === 'PATCH' || req.method === 'DELETE') {
        if (!eq.length) return json(res, 400, { message: 'mock: refusing an unfiltered write (a real server would change EVERY row)' });
        if (req.method === 'DELETE') {
          const gone = rows.filter(match);
          state.tables[table] = rows.filter((r) => !match(r));
          return wantRep ? json(res, 200, gone) : (res.writeHead(204), res.end());
        }
        let patch;
        try { patch = JSON.parse(body.toString('utf8')); } catch (_) { return json(res, 400, { message: 'bad json' }); }
        const err = checkCols(patch);
        if (err) return json(res, 400, { code: 'PGRST204', message: err });
        const hit = rows.filter(match);
        hit.forEach((r) => Object.assign(r, patch));
        return wantRep ? json(res, 200, hit) : (res.writeHead(204), res.end());
      }
    }

    /* ---------------- Storage ---------------- */
    m = /^\/storage\/v1\/bucket\/([\w-]+)$/.exec(u.pathname);
    if (m && req.method === 'GET') {
      if (m[1] !== 'order-photos') return json(res, 404, { statusCode: '404', error: 'Bucket not found', message: 'Bucket not found' });
      return json(res, 200, { id: 'order-photos', name: 'order-photos', public: bucketPublic, file_size_limit: 5242880 });
    }
    m = /^\/storage\/v1\/object\/([\w-]+)\/(.+)$/.exec(u.pathname);
    if (m) {
      if (state.failStorage) return json(res, 500, { message: 'storage boom' });
      const [, bucket, name] = m;
      if (bucket !== 'order-photos') return json(res, 404, { statusCode: '404', error: 'Bucket not found' });
      if (req.method === 'POST') {
        if (body.length > 5 * 1024 * 1024) return json(res, 413, { statusCode: '413', error: 'Payload too large' });
        const ct = req.headers['content-type'] || '';
        if (!['image/jpeg', 'image/png', 'image/webp'].includes(ct)) return json(res, 415, { statusCode: '415', error: 'invalid_mime_type' });
        if (state.objects.has(name)) return json(res, 400, { statusCode: '409', error: 'Duplicate', message: 'The resource already exists' });
        state.objects.set(name, { data: body, contentType: ct });
        return json(res, 200, { Key: `${bucket}/${name}` });
      }
      if (req.method === 'GET') {
        const o = state.objects.get(name);
        // Real Supabase answers a missing object with HTTP 400 + body statusCode "404" (older versions) - mimic that.
        if (!o) return json(res, 400, { statusCode: '404', error: 'not_found', message: 'Object not found' });
        res.writeHead(200, { 'Content-Type': o.contentType, 'Content-Length': o.data.length });
        return res.end(o.data);
      }
      if (req.method === 'DELETE') {
        state.objects.delete(name);
        return json(res, 200, [{ name }]);
      }
    }
    return json(res, 404, { message: 'mock: no such route ' + u.pathname });
  });

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      resolve({ url: 'http://127.0.0.1:' + server.address().port, state, close: () => new Promise((r) => server.close(r)) });
    });
  });
}

module.exports = { startMockSupabase, parseSchema };
