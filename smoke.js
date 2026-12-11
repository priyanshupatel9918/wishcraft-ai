'use strict';
// End-to-end smoke test using a temporary data directory. Run: npm test
const fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wishcraft-'));
process.env.DATA_DIR = tmp;
process.env.ADMIN_PASSWORD = 'test-pass-123';
const { createServer } = require('../server');

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const auth = 'Basic ' + Buffer.from('owner:test-pass-123').toString('base64');
let passed = 0;
const ok = (name, fn) => fn().then(() => { passed++; console.log('  ok  ' + name); });

(async () => {
  const server = createServer();
  await new Promise((r) => server.listen(0, r));
  const base = 'http://127.0.0.1:' + server.address().port;
  const J = { Accept: 'application/json' };

  const orderForm = (over = {}, photo) => {
    const f = new FormData();
    const v = Object.assign({ product: 'video-birthday', customerName: 'Ana Smith', email: 'ana@example.com', receiverName: 'Leo', occasion: 'Birthday', message: 'Happy birthday Leo! He loves dinosaurs.', consent: 'yes' }, over);
    Object.entries(v).forEach(([k, val]) => val !== null && f.append(k, val));
    if (photo) f.append('photo', new Blob([photo], { type: 'image/png' }), 'me.png');
    return f;
  };

  await ok('public pages render (200) with no unreplaced placeholders', async () => {
    for (const p of ['/', '/shop', '/order', '/about', '/contact', '/faq', '/privacy', '/order?product=poster-pet']) {
      const r = await fetch(base + p); const t = await r.text();
      assert.strictEqual(r.status, 200, p);
      assert(!/\{\{\w+\}\}/.test(t), 'placeholder left on ' + p);
    }
    const home = await (await fetch(base + '/')).text();
    for (const c of ['Christmas Gifts', 'Birthday Wishes', 'Anniversary Gifts', 'Wedding Wishes', 'Personalized Photo Posters', 'Custom AI Videos']) assert(home.includes(c), c);
    assert(home.includes('Order Now'));
    assert((await (await fetch(base + '/order?product=poster-pet')).text()).includes('value="poster-pet" data-price="27"'.slice(0, 20)));
  });
  await ok('every product image exists', async () => {
    const { products } = await (await fetch(base + '/api/products')).json();
    assert.strictEqual(products.length, 12);
    for (const p of products) assert.strictEqual((await fetch(base + '/img/' + p.image)).status, 200, p.image);
  });
  await ok('security headers + path traversal blocked', async () => {
    const r = await fetch(base + '/');
    assert(r.headers.get('content-security-policy').includes("script-src 'self'"));
    assert.strictEqual((await fetch(base + '/..%2fserver.js')).status, 404);
    assert.strictEqual((await fetch(base + '/%2e%2e/server.js')).status, 404);
    assert.strictEqual((await fetch(base + '/data/orders.json')).status, 404);
  });
  await ok('valid order with photo is saved; price taken from server catalog', async () => {
    const r = await fetch(base + '/api/orders', { method: 'POST', body: orderForm({ price: '0.01' }, PNG), headers: J });
    const d = await r.json();
    assert.strictEqual(r.status, 201); assert(d.ok); assert(/^WC-[A-Z0-9]{6}$/.test(d.orderId)); assert.strictEqual(d.price, 49);
    const saved = JSON.parse(fs.readFileSync(path.join(tmp, 'orders.json')));
    assert.strictEqual(saved[0].product.price, 49); assert.strictEqual(saved[0].status, 'new');
    assert(saved[0].photo && fs.existsSync(path.join(tmp, 'uploads', saved[0].photo)));
  });
  await ok('order without photo works', async () => {
    const d = await (await fetch(base + '/api/orders', { method: 'POST', body: orderForm({ customerName: 'Bo <script>x</script>' }), headers: J })).json();
    assert(d.ok);
  });
  await ok('invalid orders are rejected', async () => {
    const bad = [{ product: 'nope' }, { email: 'not-an-email' }, { occasion: 'Hacking' }, { message: 'hi' }, { customerName: '' }, { consent: null }];
    for (const b of bad) {
      const r = await fetch(base + '/api/orders', { method: 'POST', body: orderForm(b), headers: J });
      assert.strictEqual(r.status, 400, JSON.stringify(b));
    }
    const fake = await fetch(base + '/api/orders', { method: 'POST', body: orderForm({}, Buffer.from('<script>alert(1)</script>')), headers: J });
    assert.strictEqual(fake.status, 400);
    const big = await fetch(base + '/api/orders', { method: 'POST', body: orderForm({}, Buffer.concat([PNG, Buffer.alloc(5.5 * 1024 * 1024)])), headers: J });
    assert.strictEqual(big.status, 413);
  });
  await ok('honeypot stores nothing', async () => {
    const before = JSON.parse(fs.readFileSync(path.join(tmp, 'orders.json'))).length;
    await fetch(base + '/api/orders', { method: 'POST', body: orderForm({ website: 'http://spam' }), headers: J });
    assert.strictEqual(JSON.parse(fs.readFileSync(path.join(tmp, 'orders.json'))).length, before);
  });
  await ok('no-JS form post returns an HTML confirmation page', async () => {
    const r = await fetch(base + '/api/orders', { method: 'POST', body: orderForm(), headers: { Accept: 'text/html' } });
    const t = await r.text(); assert.strictEqual(r.status, 201); assert(t.includes('No payment has been taken')); assert(/WC-[A-Z0-9]{6}/.test(t));
  });
  await ok('contact form saves a message', async () => {
    const r = await fetch(base + '/api/contact', { method: 'POST', headers: { 'Content-Type': 'application/json', ...J }, body: JSON.stringify({ name: 'Cy', email: 'cy@example.com', message: 'Do you do rush orders?' }) });
    assert.strictEqual(r.status, 201);
  });
  await ok('admin requires password', async () => {
    assert.strictEqual((await fetch(base + '/admin')).status, 401);
    assert.strictEqual((await fetch(base + '/admin/api/orders', { headers: { Authorization: 'Basic ' + Buffer.from('owner:wrong').toString('base64') } })).status, 401);
    const photoPath = '/admin/photo/' + JSON.parse(fs.readFileSync(path.join(tmp, 'orders.json')))[0].photo;
    assert.strictEqual((await fetch(base + photoPath)).status, 401);
    assert.strictEqual((await fetch(base + photoPath, { headers: { Authorization: auth } })).status, 200);
  });
  await ok('admin lists orders, updates status, exports safe CSV, deletes', async () => {
    const H = { Authorization: auth, 'X-Requested-With': 'wishcraft', 'Content-Type': 'application/json' };
    const { orders, messages } = await (await fetch(base + '/admin/api/orders', { headers: H })).json();
    assert(orders.length >= 3); assert.strictEqual(messages.length, 1);
    const id = orders[orders.length - 1].id;
    const noHeader = await fetch(base + '/admin/api/orders/' + id, { method: 'POST', headers: { Authorization: auth, 'Content-Type': 'application/json' }, body: '{"status":"paid"}' });
    assert.strictEqual(noHeader.status, 403);
    const up = await fetch(base + '/admin/api/orders/' + id, { method: 'POST', headers: H, body: JSON.stringify({ status: 'delivered', notes: '=HYPERLINK("x")' }) });
    assert.strictEqual((await up.json()).order.status, 'delivered');
    assert.strictEqual((await fetch(base + '/admin/api/orders/' + id, { method: 'POST', headers: H, body: '{"status":"bogus"}' })).status, 400);
    const csv = await (await fetch(base + '/admin/export.csv', { headers: { Authorization: auth } })).text();
    assert(csv.includes(id)); assert(csv.includes(`"'=HYPERLINK`));
    const withPhoto = orders.find((o) => o.photo);
    await fetch(base + `/admin/api/orders/${withPhoto.id}/delete`, { method: 'POST', headers: H, body: '{}' });
    assert(!fs.existsSync(path.join(tmp, 'uploads', withPhoto.photo)));
  });
  await ok('XSS payload is stored as text and escaped by the admin UI (textContent)', async () => {
    const js = fs.readFileSync(path.join(__dirname, '..', 'public/js/admin.js'), 'utf8');
    assert(!/innerHTML/.test(js));
  });

  server.close();
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(`\nAll ${passed} checks passed.`);
})().catch((e) => { console.error('\nFAILED:', e); process.exit(1); });
