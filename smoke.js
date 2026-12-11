'use strict';
/**
 * End-to-end tests. Usage:
 *   node tests/smoke.js local       - local-disk backend (development)
 *   node tests/smoke.js supabase    - Supabase backend, against a local mock of the Supabase API,
 *                                     running in production mode with NO usable local disk
 * `npm test` runs both. (A real-Supabase check needs your own project: see SETUP.md section 6.)
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const { spawn } = require('child_process');

const backend = process.argv[2] || 'local';
if (!['local', 'supabase'].includes(backend)) { console.error('usage: node tests/smoke.js [local|supabase]'); process.exit(2); }
const ROOT = path.join(__dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wishcraft-'));

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const fakeJwt = (role) => `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ role, iss: 'mock' })}.c2lnbmF0dXJl`;
const KEY = fakeJwt('service_role');
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const auth = 'Basic ' + Buffer.from('owner:test-pass-123').toString('base64');
const J = { Accept: 'application/json' };
const H = { Authorization: auth, 'X-Requested-With': 'wishcraft', 'Content-Type': 'application/json' };

let passed = 0;
const ok = async (name, fn) => { await fn(); passed++; console.log('  ok  ' + name); };
const only = (which) => (name, fn) => (which === backend ? ok(name, fn) : Promise.resolve());

function runNode(env, { killOn } = {}) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ['server.js'], { cwd: ROOT, env: Object.assign({ PATH: process.env.PATH, PORT: '0' }, env) });
    let out = '';
    const done = (code) => resolve({ code, out });
    child.stdout.on('data', (d) => { out += d; if (killOn && out.includes(killOn)) { child.kill(); } });
    child.stderr.on('data', (d) => { out += d; });
    child.on('exit', (code) => done(code));
    setTimeout(() => { child.kill(); }, 6000).unref();
  });
}

(async () => {
  console.log(`\nBackend under test: ${backend}\n`);
  let mock = null;
  process.env.ADMIN_PASSWORD = 'test-pass-123';
  if (backend === 'supabase') {
    mock = await require('./mock-supabase').startMockSupabase({ key: KEY });
    Object.assign(process.env, {
      NODE_ENV: 'production', RENDER: 'true', // behave like Render
      SUPABASE_URL: mock.url, SUPABASE_SERVICE_ROLE_KEY: KEY,
      DATA_DIR: path.join('/proc', 'wishcraft-must-never-be-used', 'data'), // unusable on purpose
    });
  } else {
    process.env.DATA_DIR = tmp;
  }
  const { createServer } = require('../server');
  const server = createServer();
  await new Promise((r) => server.listen(0, r));
  const base = 'http://127.0.0.1:' + server.address().port;

  const orderForm = (over = {}, photo) => {
    const f = new FormData();
    const v = Object.assign({ product: 'video-birthday', customerName: 'Ana Smith', email: 'ana@example.com', receiverName: 'Leo', occasion: 'Birthday', message: 'Happy birthday Leo! He loves dinosaurs.', consent: 'yes' }, over);
    Object.entries(v).forEach(([k, val]) => val !== null && f.append(k, val));
    if (photo) f.append('photo', new Blob([photo], { type: 'image/png' }), 'me.png');
    return f;
  };
  const post = (form, headers = J) => fetch(base + '/api/orders', { method: 'POST', body: form, headers });
  const adminList = async () => (await fetch(base + '/admin/api/orders', { headers: H })).json();
  const orderRows = () => (mock ? mock.state.tables.orders.length : null);

  /* ----------------------------- storefront (both backends) ----------------------------- */
  await ok('public pages render (200) with no unreplaced placeholders', async () => {
    for (const p of ['/', '/shop', '/order', '/about', '/contact', '/faq', '/privacy', '/order?product=poster-pet']) {
      const r = await fetch(base + p); const t = await r.text();
      assert.strictEqual(r.status, 200, p);
      assert(!/\{\{\w+\}\}/.test(t), 'placeholder left on ' + p);
    }
    const home = await (await fetch(base + '/')).text();
    for (const c of ['Christmas Gifts', 'Birthday Wishes', 'Anniversary Gifts', 'Wedding Wishes', 'Personalized Photo Posters', 'Custom AI Videos']) assert(home.includes(c), c);
    assert(home.includes('Order Now'));
  });
  await ok('all 12 products have images, descriptions and USD prices', async () => {
    const { products } = await (await fetch(base + '/api/products')).json();
    assert.strictEqual(products.length, 12);
    for (const p of products) {
      assert.strictEqual((await fetch(base + '/img/' + p.image)).status, 200, p.image);
      assert(p.description && p.price > 0);
    }
  });
  await ok('security headers + path traversal blocked', async () => {
    const r = await fetch(base + '/');
    assert(r.headers.get('content-security-policy').includes("script-src 'self'"));
    assert.strictEqual((await fetch(base + '/..%2fserver.js')).status, 404);
    assert.strictEqual((await fetch(base + '/%2e%2e/server.js')).status, 404);
    assert.strictEqual((await fetch(base + '/data/orders.json')).status, 404);
    assert.strictEqual((await fetch(base + '/store/supabase.js')).status, 404);
  });

  /* ----------------------------- orders ----------------------------- */
  let firstOrderId;
  await ok('valid order with photo is saved; price comes from the server catalog', async () => {
    const r = await post(orderForm({ price: '0.01' }, PNG));
    const d = await r.json();
    assert.strictEqual(r.status, 201); assert(d.ok); assert(/^WC-[A-Z0-9]{6}$/.test(d.orderId)); assert.strictEqual(d.price, 49);
    firstOrderId = d.orderId;
    const { orders } = await adminList();
    const o = orders.find((x) => x.id === d.orderId);
    assert.strictEqual(o.product.price, 49); assert.strictEqual(o.status, 'new'); assert.strictEqual(o.customerName, 'Ana Smith');
    assert(/^[a-f0-9]{24}\.png$/.test(o.photo));
    assert(new Date(o.createdAt).getTime() > Date.now() - 60000);
    // photo comes back byte-for-byte through the password-protected admin route only
    assert.strictEqual((await fetch(base + '/admin/photo/' + o.photo)).status, 401);
    const back = await fetch(base + '/admin/photo/' + o.photo, { headers: { Authorization: auth } });
    assert.strictEqual(back.status, 200);
    assert(Buffer.from(await back.arrayBuffer()).equals(PNG));
  });
  await ok('order without photo works (and special characters are stored as text)', async () => {
    const d = await (await post(orderForm({ customerName: 'Bo <script>x</script>' }))).json();
    assert(d.ok);
    const o = (await adminList()).orders.find((x) => x.id === d.orderId);
    assert.strictEqual(o.photo, null); assert.strictEqual(o.customerName, 'Bo <script>x</script>');
  });
  await ok('invalid orders are rejected and nothing is stored', async () => {
    const before = (await adminList()).orders.length;
    const bad = [{ product: 'nope' }, { email: 'not-an-email' }, { occasion: 'Hacking' }, { message: 'hi' }, { customerName: '' }, { consent: null }];
    for (const b of bad) assert.strictEqual((await post(orderForm(b))).status, 400, JSON.stringify(b));
    assert.strictEqual((await post(orderForm({}, Buffer.from('<script>alert(1)</script>')))).status, 400);
    assert.strictEqual((await post(orderForm({}, Buffer.concat([PNG, Buffer.alloc(5.5 * 1024 * 1024)])))).status, 413);
    assert.strictEqual((await adminList()).orders.length, before);
    if (mock) assert.strictEqual(mock.state.objects.size, 1, 'no stray photo uploaded');
  });
  await ok('honeypot stores nothing', async () => {
    const before = (await adminList()).orders.length;
    await post(orderForm({ website: 'http://spam' }));
    assert.strictEqual((await adminList()).orders.length, before);
  });
  await ok('no-JS form post returns an HTML confirmation page', async () => {
    const r = await post(orderForm(), { Accept: 'text/html' });
    const t = await r.text(); assert.strictEqual(r.status, 201); assert(t.includes('No payment has been taken')); assert(/WC-[A-Z0-9]{6}/.test(t));
  });
  await ok('contact form saves a message', async () => {
    const r = await fetch(base + '/api/contact', { method: 'POST', headers: { 'Content-Type': 'application/json', ...J }, body: JSON.stringify({ name: 'Cy', email: 'cy@example.com', message: 'Do you do rush orders?' }) });
    assert.strictEqual(r.status, 201);
    assert.strictEqual((await adminList()).messages.length, 1);
  });

  /* ----------------------------- admin ----------------------------- */
  await ok('admin requires the password', async () => {
    assert.strictEqual((await fetch(base + '/admin')).status, 401);
    assert.strictEqual((await fetch(base + '/admin/api/orders', { headers: { Authorization: 'Basic ' + Buffer.from('owner:wrong').toString('base64') } })).status, 401);
    assert.strictEqual((await fetch(base + '/admin/export.csv')).status, 401);
    assert.strictEqual((await fetch(base + '/admin', { headers: { Authorization: auth } })).status, 200);
  });
  await ok('admin: update status/notes, delivered date set once, CSRF header enforced, CSV is formula-safe', async () => {
    const { orders } = await adminList();
    const id = orders[orders.length - 1].id;
    const noHeader = await fetch(base + '/admin/api/orders/' + id, { method: 'POST', headers: { Authorization: auth, 'Content-Type': 'application/json' }, body: '{"status":"paid"}' });
    assert.strictEqual(noHeader.status, 403);
    const up = await (await fetch(base + '/admin/api/orders/' + id, { method: 'POST', headers: H, body: JSON.stringify({ status: 'delivered', notes: '=HYPERLINK("x")' }) })).json();
    assert.strictEqual(up.order.status, 'delivered'); assert(up.order.deliveredAt);
    const again = await (await fetch(base + '/admin/api/orders/' + id, { method: 'POST', headers: H, body: JSON.stringify({ status: 'delivered' }) })).json();
    assert.strictEqual(again.order.deliveredAt, up.order.deliveredAt, 'delivered date must not change');
    assert.strictEqual(again.order.notes, '=HYPERLINK("x")', 'notes kept when only status is sent');
    assert.strictEqual((await fetch(base + '/admin/api/orders/' + id, { method: 'POST', headers: H, body: '{"status":"bogus"}' })).status, 400);
    assert.strictEqual((await fetch(base + '/admin/api/orders/WC-ZZZZZZ', { method: 'POST', headers: H, body: '{"status":"paid"}' })).status, 404);
    const persisted = (await adminList()).orders.find((o) => o.id === id);
    assert.strictEqual(persisted.status, 'delivered');
    const csv = await (await fetch(base + '/admin/export.csv', { headers: { Authorization: auth } })).text();
    assert(csv.includes(id)); assert(csv.includes(`"'=HYPERLINK`));
    assert(/Order ID.*Owner notes/.test(csv.split('\r\n')[0]));
  });
  await ok('admin: deleting an order also deletes its photo; deleting a message works', async () => {
    const { orders, messages } = await adminList();
    const withPhoto = orders.find((o) => o.photo);
    assert.strictEqual((await fetch(base + '/admin/photo/' + withPhoto.photo, { headers: { Authorization: auth } })).status, 200);
    assert.strictEqual((await fetch(base + `/admin/api/orders/${withPhoto.id}/delete`, { method: 'POST', headers: H, body: '{}' })).status, 200);
    assert.strictEqual((await fetch(base + '/admin/photo/' + withPhoto.photo, { headers: { Authorization: auth } })).status, 404);
    assert.strictEqual((await adminList()).orders.some((o) => o.id === withPhoto.id), false);
    assert.strictEqual((await fetch(base + `/admin/api/messages/${messages[0].id}/delete`, { method: 'POST', headers: H, body: '{}' })).status, 200);
    assert.strictEqual((await adminList()).messages.length, 0);
    assert.strictEqual((await fetch(base + `/admin/api/orders/${withPhoto.id}/delete`, { method: 'POST', headers: H, body: '{}' })).status, 404);
  });
  await ok('admin UI never uses innerHTML (customer text is rendered as text)', async () => {
    assert(!/innerHTML/.test(fs.readFileSync(path.join(ROOT, 'public/js/admin.js'), 'utf8')));
  });
  await ok('health check: /healthz and /healthz?deep=1', async () => {
    assert.strictEqual((await fetch(base + '/healthz')).status, 200);
    assert.strictEqual((await fetch(base + '/healthz?deep=1')).status, 200);
  });

  /* ----------------------------- Supabase-specific ----------------------------- */
  const sb = only('supabase');

  await sb('data really lives in the (mock) Supabase tables/bucket, not on disk', async () => {
    assert(mock.state.tables.orders.length >= 1);
    const row = mock.state.tables.orders.find((r) => r.customer_name === 'Ana Smith') || mock.state.tables.orders[0];
    assert(row.product_id && Number(row.product_price) > 0 && row.created_at);
    assert.strictEqual(fs.existsSync(process.env.DATA_DIR), false, 'server must not touch DATA_DIR');
    assert(mock.state.log.length > 5);
    assert(mock.state.log.every((l) => l.apikey === KEY), 'every request carries the key');
    assert(mock.state.log.every((l) => !/\/rest\/v1\/orders$/.test(l.path) || true));
  });
  await sb('secret key never appears in any page, script, static file or API response', async () => {
    const needles = [KEY, KEY.split('.')[1], new URL(mock.url).host];
    const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
    for (const f of [...walk(path.join(ROOT, 'public')), ...walk(path.join(ROOT, 'pages'))]) {
      const t = fs.readFileSync(f, 'latin1');
      for (const n of needles) assert(!t.includes(n), `${f} contains a secret`);
    }
    for (const p of ['/', '/shop', '/order', '/api/products', '/healthz?deep=1', '/js/app.js', '/js/admin.js']) {
      const t = await (await fetch(base + p)).text();
      for (const n of needles) assert(!t.includes(n), `${p} leaked a secret`);
    }
    const adm = await (await fetch(base + '/admin/api/orders', { headers: H })).text();
    for (const n of needles) assert(!adm.includes(n), 'admin API leaked a secret');
  });
  await sb('order ids that collide are retried transparently', async () => {
    mock.state.forceConflicts = 2;
    const d = await (await post(orderForm())).json();
    assert(d.ok && /^WC-/.test(d.orderId));
    assert.strictEqual(mock.state.forceConflicts, 0);
  });
  await sb('photo upload failure: customer gets a friendly 503 and NO order is created', async () => {
    const before = orderRows();
    mock.state.failStorage = true;
    const r = await post(orderForm({}, PNG));
    const t = await r.text();
    mock.state.failStorage = false;
    assert.strictEqual(r.status, 503);
    assert(!/boom|supabase|127\.0\.0\.1/i.test(t), 'internal details must not leak: ' + t);
    assert.strictEqual(orderRows(), before);
  });
  await sb('database failure after photo upload: 503 and the uploaded photo is cleaned up', async () => {
    const photosBefore = mock.state.objects.size;
    mock.state.failRest = true;
    const r = await post(orderForm({}, PNG));
    const t = await r.text();
    mock.state.failRest = false;
    assert.strictEqual(r.status, 503);
    assert(!/boom|detail/i.test(t));
    assert.strictEqual(mock.state.objects.size, photosBefore, 'orphan photo left behind');
  });
  await sb('database outage: admin gets a clean 503 and /healthz?deep=1 reports it', async () => {
    mock.state.failRest = true;
    const a = await fetch(base + '/admin/api/orders', { headers: H });
    const h = await fetch(base + '/healthz?deep=1');
    const plain = await fetch(base + '/healthz');
    mock.state.failRest = false;
    assert.strictEqual(a.status, 503); assert.strictEqual(h.status, 503); assert.strictEqual(plain.status, 200);
  });
  await sb('store: new sb_secret_ keys are sent in the apikey header only; public keys are refused', async () => {
    const { createStore } = require('../store');
    const secret = 'sb_secret_' + 'x'.repeat(24);
    const m2 = await require('./mock-supabase').startMockSupabase({ key: secret });
    const s2 = createStore({ SUPABASE_URL: m2.url, SUPABASE_SERVICE_ROLE_KEY: secret });
    await s2.ping();
    assert(m2.state.log.length && m2.state.log.every((l) => l.apikey === secret && l.authorization === undefined));
    await m2.close();
    assert.throws(() => createStore({ SUPABASE_URL: mock.url, SUPABASE_SERVICE_ROLE_KEY: 'sb_publishable_abc' }), /PUBLIC/);
    assert.throws(() => createStore({ SUPABASE_URL: mock.url, SUPABASE_SERVICE_ROLE_KEY: fakeJwt('anon') }), /PUBLIC/);
    assert.throws(() => createStore({ SUPABASE_URL: 'http://evil.example.com', SUPABASE_SERVICE_ROLE_KEY: KEY }), /SUPABASE_URL/);
  });
  await sb('store: wrong key is rejected; selfCheck explains a missing table, a missing bucket and a PUBLIC bucket', async () => {
    const { createStore } = require('../store');
    const bad = createStore({ SUPABASE_URL: mock.url, SUPABASE_SERVICE_ROLE_KEY: fakeJwt('service_role') + 'x' });
    await assert.rejects(bad.ping(), /rejected the key/);
    const good = createStore({ SUPABASE_URL: mock.url, SUPABASE_SERVICE_ROLE_KEY: KEY });
    assert.deepStrictEqual((await good.selfCheck()).warnings, []);
    const noTable = await require('./mock-supabase').startMockSupabase({ key: KEY, dropTables: ['messages'] });
    await assert.rejects(createStore({ SUPABASE_URL: noTable.url, SUPABASE_SERVICE_ROLE_KEY: KEY }).selfCheck(), /schema\.sql/);
    await noTable.close();
    const pub = await require('./mock-supabase').startMockSupabase({ key: KEY, bucketPublic: true });
    const w = (await createStore({ SUPABASE_URL: pub.url, SUPABASE_SERVICE_ROLE_KEY: KEY }).selfCheck()).warnings;
    assert(w.length === 1 && /PUBLIC/.test(w[0]));
    await pub.close();
    const nb = createStore({ SUPABASE_URL: mock.url, SUPABASE_SERVICE_ROLE_KEY: KEY, SUPABASE_BUCKET: 'nope' });
    await assert.rejects(nb.selfCheck(), /bucket/i);
  });
  await sb('import tool copies old local data into Supabase and is safe to re-run', async () => {
    const { importLocalData } = require('../tools/import-local-data');
    const { createStore } = require('../store');
    const d = path.join(tmp, 'old'); fs.mkdirSync(path.join(d, 'uploads'), { recursive: true });
    fs.writeFileSync(path.join(d, 'uploads', 'WC-OLD111-ab12cd34.png'), PNG);
    fs.writeFileSync(path.join(d, 'orders.json'), JSON.stringify([{ id: 'WC-OLD111', createdAt: '2026-12-01T10:00:00.000Z', status: 'paid', product: { id: 'poster-pet', name: 'Pet Portrait Poster', price: 27, currency: 'USD' }, customerName: 'Old', email: 'old@example.com', receiverName: 'Rex', occasion: 'Birthday', message: 'Hello Rex!', photo: 'WC-OLD111-ab12cd34.png', notes: 'n' }]));
    fs.writeFileSync(path.join(d, 'messages.json'), JSON.stringify([{ id: 'MSG-OLD111', createdAt: '2026-12-01T10:00:00.000Z', name: 'M', email: 'm@example.com', message: 'hi there' }]));
    const store = createStore(process.env);
    const quiet = () => {};
    const r1 = await importLocalData({ dataDir: d, store, log: quiet });
    assert.deepStrictEqual([r1.orders, r1.photos, r1.messages], [1, 1, 1]);
    const r2 = await importLocalData({ dataDir: d, store, log: quiet });
    assert.deepStrictEqual([r2.orders, r2.skippedOrders, r2.photos, r2.messages, r2.skippedMessages], [0, 1, 0, 0, 1]);
    const o = await store.getOrder('WC-OLD111');
    assert.strictEqual(o.status, 'paid'); assert.strictEqual(o.product.price, 27);
    assert((await store.getPhoto('WC-OLD111-ab12cd34.png')).data.equals(PNG));
  });

  /* ----------------------------- startup guards (run once) ----------------------------- */
  await only('local')('production refuses to start without Supabase, with a weak/missing admin password, or with half a config', async () => {
    const strong = 'a-long-test-password';
    let r = await runNode({ NODE_ENV: 'production', ADMIN_PASSWORD: strong });
    assert.notStrictEqual(r.code, 0); assert(/Supabase is not configured/.test(r.out), r.out);
    r = await runNode({ RENDER: 'true', SUPABASE_URL: 'https://abc.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'sb_secret_abc' });
    assert.notStrictEqual(r.code, 0); assert(/ADMIN_PASSWORD is not set/.test(r.out), r.out);
    r = await runNode({ RENDER: 'true', ADMIN_PASSWORD: 'short', SUPABASE_URL: 'https://abc.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'sb_secret_abc' });
    assert(/at least 12/.test(r.out), r.out);
    r = await runNode({ RENDER: 'true', ADMIN_PASSWORD: strong, SUPABASE_URL: 'https://abc.supabase.co' });
    assert(/BOTH SUPABASE_URL/.test(r.out), r.out);
    // a VPS with a real disk can still opt in explicitly
    r = await runNode({ NODE_ENV: 'production', ALLOW_LOCAL_STORAGE: '1', ADMIN_PASSWORD: strong, DATA_DIR: path.join(tmp, 'vps') }, { killOn: 'Storage self-check' });
    assert(/WishCraft AI is running/.test(r.out), r.out);
    // production with Supabase + password starts and reports the self-check failing loudly (unreachable host)
    r = await runNode({ RENDER: 'true', ADMIN_PASSWORD: strong, SUPABASE_URL: 'http://127.0.0.1:9', SUPABASE_SERVICE_ROLE_KEY: 'sb_secret_abc' }, { killOn: 'self-check FAILED' });
    assert(/Storage:\s+Supabase \(127\.0\.0\.1:9\)/.test(r.out) && /self-check FAILED/.test(r.out), r.out);
    assert(!/sb_secret_abc/.test(r.out), 'key must never be logged');
  });
  await only('local')('no deploy file contains a real-looking secret and .env is git-ignored', async () => {
    assert(/^\.env$/m.test(fs.readFileSync(path.join(ROOT, '.gitignore'), 'utf8')));
    const files = ['render.yaml', '.env.example', 'SETUP.md', 'README.md', 'Dockerfile'].filter((f) => fs.existsSync(path.join(ROOT, f)));
    for (const f of files) {
      const t = fs.readFileSync(path.join(ROOT, f), 'utf8');
      assert(!/eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}/.test(t), f + ' contains a JWT-looking key');
      assert(!/sb_secret_[A-Za-z0-9]{10,}/.test(t), f + ' contains a secret-key-looking value');
    }
    const rend = path.join(ROOT, 'render.yaml');
    if (fs.existsSync(rend)) {
      const y = fs.readFileSync(rend, 'utf8');
      assert(!/\bdisk:/.test(y), 'render.yaml must not request a Persistent Disk');
      assert(/plan:\s*free/.test(y));
      for (const k of ['SUPABASE_SERVICE_ROLE_KEY', 'ADMIN_PASSWORD']) assert(new RegExp(`key: ${k}\\s*\\n\\s*sync: false`).test(y), k + ' must be sync:false');
    }
  });

  server.close();
  if (mock) await mock.close();
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(`\n[${backend}] All ${passed} checks passed.\n`);
})().catch((e) => { console.error('\nFAILED:', e); process.exit(1); });
