'use strict';
// Supabase backend: Postgres (PostgREST) for orders/messages, Storage for photos.
// Uses only Node's built-in fetch. The secret key is read from the environment and is
// only ever sent to your own Supabase project from the server - never to browsers.
const { StoreError } = require('./errors');

const SAFE_NAME = /^[A-Za-z0-9_-]+\.(jpg|png|webp)$/;
const SAFE_ID = /^[A-Za-z0-9-]{3,40}$/;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function jwtRole(key) {
  try {
    const parts = key.split('.');
    if (parts.length !== 3) return null;
    return JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')).role || null;
  } catch (_) { return null; }
}

const toIso = (v) => { if (!v) return v; const d = new Date(v); return isNaN(d) ? v : d.toISOString(); };

function rowToOrder(r) {
  const o = {
    id: r.id,
    createdAt: toIso(r.created_at),
    status: r.status,
    product: { id: r.product_id, name: r.product_name, price: Number(r.product_price), currency: r.currency || 'USD' },
    customerName: r.customer_name,
    email: r.email,
    receiverName: r.receiver_name,
    occasion: r.occasion,
    message: r.message,
    photo: r.photo || null,
    notes: r.notes || '',
  };
  if (r.delivered_at) o.deliveredAt = toIso(r.delivered_at);
  return o;
}
const orderToRow = (o) => ({
  id: o.id, created_at: o.createdAt, status: o.status,
  product_id: o.product.id, product_name: o.product.name, product_price: o.product.price, currency: o.product.currency || 'USD',
  customer_name: o.customerName, email: o.email, receiver_name: o.receiverName,
  occasion: o.occasion, message: o.message, photo: o.photo || null, notes: o.notes || '',
});
const rowToMessage = (r) => ({ id: r.id, createdAt: toIso(r.created_at), name: r.name, email: r.email, message: r.message });

function createSupabaseStore({ url, key, bucket = 'order-photos', timeoutMs = 15000 }) {
  // ---- validate configuration up front, with actionable messages ----
  let base = String(url || '').trim().replace(/\/+$/, '').replace(/\/(rest|storage)\/v1$/, '');
  if (!/^https:\/\/[^/\s]+$/i.test(base) && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(base)) {
    throw new Error('SUPABASE_URL must look like https://YOUR-PROJECT-REF.supabase.co');
  }
  key = String(key || '').trim();
  if (!key) throw new Error('SUPABASE_SERVICE_ROLE_KEY is empty.');
  if (key.startsWith('sb_publishable_') || jwtRole(key) === 'anon') {
    throw new Error('SUPABASE_SERVICE_ROLE_KEY contains the PUBLIC (anon/publishable) key. Use the secret / service_role key from Supabase > Project Settings > API Keys.');
  }
  // Legacy service_role keys are JWTs (sent as apikey + Bearer). New "sb_secret_..." keys are not
  // JWTs and must be sent in the apikey header only.
  const auth = { apikey: key };
  if (key.startsWith('eyJ')) auth.Authorization = `Bearer ${key}`;

  const host = new URL(base).host;

  async function http(method, pathAndQuery, { headers = {}, body, idempotent = false } = {}) {
    const attempts = idempotent ? 2 : 1;
    for (let i = 0; i < attempts; i++) {
      const last = i + 1 >= attempts;
      try {
        const res = await fetch(base + pathAndQuery, {
          method, headers: Object.assign({}, auth, headers), body, signal: AbortSignal.timeout(timeoutMs),
        });
        const buf = Buffer.from(await res.arrayBuffer());
        if (res.status >= 502 && res.status <= 504 && !last) { await sleep(400); continue; }
        return { status: res.status, buf, type: res.headers.get('content-type') || '' };
      } catch (e) {
        if (!last) { await sleep(400); continue; }
        throw new StoreError('Could not reach Supabase (' + ((e.cause && e.cause.code) || e.name || 'network error') + ').', { cause: undefined });
      }
    }
    throw new StoreError('Could not reach Supabase.');
  }

  function failure(what, r) {
    let detail = '';
    try { const j = JSON.parse(r.buf.toString('utf8')); detail = j.message || j.error || ''; } catch (_) { detail = r.buf.toString('utf8').slice(0, 160); }
    let hint = '';
    if (r.status === 401 || r.status === 403) hint = ' - Supabase rejected the key; check SUPABASE_SERVICE_ROLE_KEY is the secret/service_role key for this project.';
    else if (/column/i.test(detail)) hint = ' - a column is missing; re-run the latest supabase/schema.sql in the Supabase SQL Editor.';
    else if (r.status === 404 || /relation .* does not exist|schema cache/i.test(detail)) hint = ' - table/bucket missing; run supabase/schema.sql in the Supabase SQL Editor.';
    return new StoreError(`Supabase ${what} failed (HTTP ${r.status}): ${detail}${hint}`, { status: r.status });
  }

  async function rest(method, table, { query = '', body, prefer } = {}) {
    const headers = { 'Content-Type': 'application/json' };
    if (prefer) headers.Prefer = prefer;
    const r = await http(method, `/rest/v1/${table}${query}`, { headers, body: body === undefined ? undefined : JSON.stringify(body), idempotent: method === 'GET' });
    let data = null;
    const text = r.buf.toString('utf8');
    if (text) { try { data = JSON.parse(text); } catch (_) { /* leave null */ } }
    if (r.status >= 200 && r.status < 300) return data;
    if (r.status === 409 || (data && data.code === '23505')) throw new StoreError('duplicate id', { code: 'conflict', status: 409 });
    throw failure(`${method} ${table}`, r);
  }

  const idFilter = (id) => {
    if (!SAFE_ID.test(String(id))) throw new StoreError('bad id');
    return `?id=eq.${encodeURIComponent(id)}`;
  };
  const isNotFound = (r) => r.status === 404 || (r.status === 400 && /not.?found/i.test(r.buf.toString('utf8')));

  async function listAll(table) {
    const out = [];
    for (let page = 0; page < 50; page++) {
      const rows = await rest('GET', table, { query: `?select=*&order=created_at.desc&limit=1000&offset=${page * 1000}` });
      out.push(...rows);
      if (rows.length < 1000) break;
    }
    return out;
  }

  return {
    kind: 'supabase',
    describe: () => `Supabase (${host}), bucket "${bucket}"`,

    async listOrders() { return (await listAll('orders')).map(rowToOrder); },
    async getOrder(id) {
      const rows = await rest('GET', 'orders', { query: idFilter(id) + '&select=*' });
      return rows && rows[0] ? rowToOrder(rows[0]) : null;
    },
    async insertOrder(order) {
      const rows = await rest('POST', 'orders', { body: orderToRow(order), prefer: 'return=representation' });
      return rows && rows[0] ? rowToOrder(rows[0]) : order;
    },
    async updateOrder(id, patch) {
      const row = {};
      if (patch.status !== undefined) row.status = patch.status;
      if (patch.notes !== undefined) row.notes = patch.notes;
      if (patch.deliveredAt !== undefined) row.delivered_at = patch.deliveredAt;
      const rows = await rest('PATCH', 'orders', { query: idFilter(id), body: row, prefer: 'return=representation' });
      return rows && rows[0] ? rowToOrder(rows[0]) : null;
    },
    async deleteOrder(id) { await rest('DELETE', 'orders', { query: idFilter(id) }); },

    async listMessages() { return (await listAll('messages')).map(rowToMessage); },
    async insertMessage(msg) {
      await rest('POST', 'messages', { body: { id: msg.id, created_at: msg.createdAt, name: msg.name, email: msg.email, message: msg.message } });
      return msg;
    },
    async deleteMessage(id) { await rest('DELETE', 'messages', { query: idFilter(id) }); },

    async putPhoto(name, buffer, contentType) {
      if (!SAFE_NAME.test(name)) throw new StoreError('bad photo name');
      const r = await http('POST', `/storage/v1/object/${bucket}/${name}`, {
        headers: { 'Content-Type': contentType || 'application/octet-stream', 'Cache-Control': 'private, max-age=0', 'x-upsert': 'false' },
        body: buffer,
      });
      if (r.status < 200 || r.status >= 300) throw failure('photo upload', r);
    },
    async getPhoto(name) {
      if (!SAFE_NAME.test(name)) return null;
      const r = await http('GET', `/storage/v1/object/${bucket}/${name}`, { idempotent: true });
      if (isNotFound(r)) return null;
      if (r.status < 200 || r.status >= 300) throw failure('photo download', r);
      return { data: r.buf, contentType: r.type };
    },
    async deletePhoto(name) {
      if (!SAFE_NAME.test(name)) return;
      const r = await http('DELETE', `/storage/v1/object/${bucket}/${name}`, { idempotent: true });
      if (isNotFound(r)) return;
      if (r.status < 200 || r.status >= 300) throw failure('photo delete', r);
    },

    /** Cheap database round-trip (used by /healthz?deep=1 and to keep a free project from pausing). */
    async ping() { await rest('GET', 'orders', { query: '?select=id&limit=1' }); return true; },

    /** Startup diagnostics: tables reachable, bucket exists and is private. */
    async selfCheck() {
      const warnings = [];
      await rest('GET', 'orders', { query: '?select=id&limit=1' });
      await rest('GET', 'messages', { query: '?select=id&limit=1' });
      const r = await http('GET', `/storage/v1/bucket/${encodeURIComponent(bucket)}`, { idempotent: true });
      if (r.status !== 200) {
        throw new StoreError(`Storage bucket "${bucket}" was not found (HTTP ${r.status}). Run supabase/schema.sql, or create a PRIVATE bucket with that name.`);
      }
      try { if (JSON.parse(r.buf.toString('utf8')).public === true) warnings.push(`Bucket "${bucket}" is PUBLIC - customer photos could be reachable by URL. Make it private in Supabase > Storage.`); } catch (_) { /* ignore */ }
      return { warnings };
    },
  };
}

module.exports = { createSupabaseStore };
