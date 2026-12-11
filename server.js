'use strict';
/**
 * WishCraft AI - zero-dependency Node.js server.
 *
 *  - Public storefront (server-rendered pages from /pages, static files from /public)
 *  - POST /api/orders   : validated order intake (+ optional photo upload)
 *  - POST /api/contact  : contact messages
 *  - /admin             : password-protected order management for the owner
 *
 * Orders, messages and photos are kept by the storage layer in ./store:
 * Supabase (database + private Storage bucket) in production, local files in development.
 * The site never generates gifts and never takes or confirms payments.
 */

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { createStore, StoreError } = require('./store');

const ROOT = __dirname;
const PUBLIC = path.join(ROOT, 'public');
const PAGES = path.join(ROOT, 'pages');
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(ROOT, 'data')); // local dev backend only
const IS_PROD = process.env.NODE_ENV === 'production' || !!process.env.RENDER;
const MAX_PHOTO = 5 * 1024 * 1024; // 5 MB
const MAX_BODY = MAX_PHOTO + 256 * 1024;
const STATUSES = ['new', 'confirmed', 'paid', 'in_progress', 'delivered', 'cancelled'];

/* ------------------------------------------------------------------ config */

const config = JSON.parse(fs.readFileSync(path.join(ROOT, 'site.config.json'), 'utf8'));
if (process.env.CONTACT_EMAIL) config.email = process.env.CONTACT_EMAIL;
const catalog = JSON.parse(fs.readFileSync(path.join(ROOT, 'products.json'), 'utf8'));
const categories = catalog.categories;
const products = catalog.products;
const occasions = catalog.occasions;
const productById = new Map(products.map((p) => [p.id, p]));
const categoryById = new Map(categories.map((c) => [c.id, c]));

const ADMIN_USER = process.env.ADMIN_USER || 'owner';

let store;
let admin;
try {
  store = createStore(process.env, { dataDir: DATA_DIR });
  admin = loadAdminPassword();
} catch (e) {
  if (require.main === module) {
    console.error('\n  CONFIGURATION ERROR: ' + e.message + '\n');
    process.exit(1);
  }
  throw e;
}

function loadAdminPassword() {
  if (process.env.ADMIN_PASSWORD) {
    if (IS_PROD && process.env.ADMIN_PASSWORD.length < 12) {
      throw new Error('ADMIN_PASSWORD must be at least 12 characters in production.');
    }
    return { value: process.env.ADMIN_PASSWORD, generated: false, fromEnv: true };
  }
  if (IS_PROD) {
    // Never generate a password onto a disk that is wiped on restart (it would change every time).
    throw new Error('ADMIN_PASSWORD is not set. Add it as an environment variable (at least 12 characters).');
  }
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const file = path.join(DATA_DIR, 'admin-password.txt');
  try {
    const v = fs.readFileSync(file, 'utf8').trim();
    if (v) return { value: v, generated: false, file };
  } catch (_) { /* first run */ }
  const v = crypto.randomBytes(12).toString('base64url');
  fs.writeFileSync(file, v + '\n', { mode: 0o600 });
  return { value: v, generated: true, file };
}

/* ----------------------------------------------------------------- helpers */

const esc = (s) =>
  String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

const money = (n) => '$' + Number(n).toFixed(Number.isInteger(n) ? 0 : 2);

const ID_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
function newId(prefix) {
  let s = '';
  for (const b of crypto.randomBytes(6)) s += ID_ALPHABET[b % ID_ALPHABET.length];
  return prefix + s; // uniqueness is enforced by the database primary key (callers retry on conflict)
}
async function insertWithFreshId(prefix, insert) {
  for (let i = 0; i < 6; i++) {
    const id = newId(prefix);
    try { await insert(id); return id; } catch (e) { if (e.code !== 'conflict') throw e; }
  }
  throw new StoreError('Could not allocate a unique id');
}

const clean = (v, max, multiline) => {
  let s = String(v == null ? '' : v).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '');
  if (!multiline) s = s.replace(/[\r\n\t]+/g, ' ');
  return s.trim().slice(0, max);
};

/* ----------------------------------------------------------- rate limiting */

const hits = new Map();
function count(key, windowMs) {
  const now = Date.now();
  const arr = (hits.get(key) || []).filter((t) => now - t < windowMs);
  hits.set(key, arr);
  return arr.length;
}
function record(key) {
  const arr = hits.get(key) || [];
  arr.push(Date.now());
  hits.set(key, arr);
}
setInterval(() => {
  const now = Date.now();
  for (const [k, arr] of hits) {
    const fresh = arr.filter((t) => now - t < 3600e3);
    if (fresh.length) hits.set(k, fresh); else hits.delete(k);
  }
}, 600e3).unref();

function clientIp(req) {
  if (process.env.TRUST_PROXY === '1') {
    const xff = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
    if (xff) return xff;
  }
  return req.socket.remoteAddress || 'unknown';
}

/* ---------------------------------------------------------------- responses */

function setSecurityHeaders(res) {
  res.setHeader('Content-Security-Policy',
    "default-src 'self'; img-src 'self' data: blob:; style-src 'self'; script-src 'self'; " +
    "form-action 'self'; frame-ancestors 'none'; base-uri 'self'; object-src 'none'");
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-Frame-Options', 'DENY');
}
function send(res, status, body, headers) {
  const buf = Buffer.isBuffer(body) ? body : Buffer.from(body);
  res.writeHead(status, Object.assign({ 'Content-Length': buf.length }, headers));
  res.end(buf);
}
const sendJson = (res, status, obj) =>
  send(res, status, JSON.stringify(obj), { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
const sendHtml = (res, status, html, extra) =>
  send(res, status, html, Object.assign({ 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' }, extra));

const wantsJson = (req) => String(req.headers.accept || '').includes('application/json');

/* --------------------------------------------------------------- templating */

const partial = (name) => fs.readFileSync(path.join(PAGES, 'partials', name + '.html'), 'utf8');

function render(name, extra) {
  let html = fs.readFileSync(path.join(PAGES, name + '.html'), 'utf8');
  const vars = {};
  for (const [k, v] of Object.entries(config)) vars[k] = esc(v);
  Object.assign(vars, {
    year: String(new Date().getFullYear()),
    header: partial('header'),
    footer: partial('footer'),
    head: partial('head'),
  }, extra || {});
  for (let i = 0; i < 2; i++) {
    html = html.replace(/\{\{(\w+)\}\}/g, (m, k) => (Object.prototype.hasOwnProperty.call(vars, k) ? vars[k] : m));
  }
  return html;
}

function productCard(p) {
  const c = categoryById.get(p.category);
  return `<article class="card" id="${esc(p.id)}">
  <a class="card-img" href="/order?product=${encodeURIComponent(p.id)}" tabindex="-1" aria-hidden="true"><img src="/img/${esc(p.image)}" alt="" width="800" height="600" loading="lazy"></a>
  <div class="card-body">
    <span class="chip">${esc(c ? c.name : '')}</span>
    <h3>${esc(p.name)}</h3>
    <p>${esc(p.description)}</p>
    <p class="meta">${esc(p.delivery)}</p>
    <div class="card-foot">
      <span class="price" aria-label="Price in US dollars">${money(p.price)} <small>USD</small></span>
      <a class="btn btn-gold" href="/order?product=${encodeURIComponent(p.id)}">Order Now<span class="sr-only"> - ${esc(p.name)}</span></a>
    </div>
  </div>
</article>`;
}

function categoryTiles() {
  return categories.map((c) => {
    const min = Math.min(...products.filter((p) => p.category === c.id).map((p) => p.price));
    return `<a class="tile" href="/shop#${esc(c.id)}"><img src="/img/${esc(c.image)}" alt="" width="800" height="600" loading="lazy"><span class="tile-label"><strong>${esc(c.name)}</strong><small>from ${money(min)}</small></span></a>`;
  }).join('');
}
const categoryChips = () =>
  categories.map((c) => `<a class="chip-link" href="#${esc(c.id)}">${esc(c.name)}</a>`).join('');
const featuredCards = () => products.filter((p) => p.featured).map(productCard).join('');
const shopSections = () =>
  categories.map((c) => `<section class="cat-section" id="${esc(c.id)}" aria-labelledby="h-${esc(c.id)}">
  <div class="cat-head"><h2 id="h-${esc(c.id)}">${esc(c.name)}</h2><p>${esc(c.blurb)}</p></div>
  <div class="grid">${products.filter((p) => p.category === c.id).map(productCard).join('')}</div>
</section>`).join('');

function productOptions(selectedId) {
  return '<option value="">Choose a gift...</option>' + categories.map((c) =>
    `<optgroup label="${esc(c.name)}">` + products.filter((p) => p.category === c.id).map((p) =>
      `<option value="${esc(p.id)}" data-price="${p.price}" data-occasion="${esc(c.occasion)}" data-desc="${esc(p.description)}"${p.id === selectedId ? ' selected' : ''}>${esc(p.name)} - ${money(p.price)}</option>`
    ).join('') + '</optgroup>'
  ).join('');
}
const occasionOptions = () =>
  '<option value="">Select occasion...</option>' + occasions.map((o) => `<option>${esc(o)}</option>`).join('');

const PAGE_ROUTES = {
  '/': () => render('index', { categoryTiles: categoryTiles(), featured: featuredCards() }),
  '/shop': () => render('shop', { categoryChips: categoryChips(), shopSections: shopSections() }),
  '/order': (u) => render('order', {
    productOptions: productOptions(u.searchParams.get('product')),
    occasionOptions: occasionOptions(),
  }),
  '/about': () => render('about'),
  '/contact': () => render('contact'),
  '/faq': () => render('faq'),
  '/privacy': () => render('privacy'),
};

const messagePage = (res, status, title, body) =>
  sendHtml(res, status, render('message', { title: esc(title), body: esc(body) }));

/* ------------------------------------------------------------ static files */

const MIME = {
  '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8', '.json': 'application/json',
};

function serveStatic(req, res, urlPath) {
  let rel;
  try { rel = decodeURIComponent(urlPath); } catch (_) { return messagePage(res, 400, 'Bad request', 'That address is not valid.'); }
  const file = path.join(PUBLIC, path.normalize(rel));
  if (!file.startsWith(PUBLIC + path.sep)) return messagePage(res, 404, 'Page not found', "We couldn't find that page.");
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) return messagePage(res, 404, 'Page not found', "We couldn't find that page.");
    fs.readFile(file, (e, data) => {
      if (e) return messagePage(res, 500, 'Something went wrong', 'Please try again in a moment.');
      send(res, 200, data, {
        'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
        'Cache-Control': 'public, max-age=3600',
      });
    });
  });
}

/* --------------------------------------------------------------- body parse */

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const declared = Number(req.headers['content-length'] || 0);
    if (declared > limit) return reject(Object.assign(new Error('Upload too large'), { status: 413 }));
    const chunks = [];
    let size = 0;
    let over = false;
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { over = true; chunks.length = 0; } else if (!over) chunks.push(c);
    });
    req.on('end', () => (over ? reject(Object.assign(new Error('Upload too large'), { status: 413 })) : resolve(Buffer.concat(chunks))));
    req.on('error', reject);
  });
}

function parseMultipart(buf, boundary) {
  const fields = Object.create(null);
  const files = Object.create(null);
  const delim = Buffer.from('--' + boundary);
  const sep = Buffer.concat([Buffer.from('\r\n'), delim]);
  let pos = buf.indexOf(delim);
  if (pos < 0) return { fields, files };
  pos += delim.length;
  for (;;) {
    if (buf[pos] === 0x2d && buf[pos + 1] === 0x2d) break; // closing "--"
    if (buf[pos] === 0x0d && buf[pos + 1] === 0x0a) pos += 2;
    const headEnd = buf.indexOf('\r\n\r\n', pos);
    if (headEnd < 0) break;
    const head = buf.slice(pos, headEnd).toString('utf8');
    const next = buf.indexOf(sep, headEnd + 4);
    if (next < 0) break;
    const data = buf.slice(headEnd + 4, next);
    const m = /content-disposition:[^\r\n]*?\bname="([^"]*)"(?:[^\r\n]*?\bfilename="([^"]*)")?/i.exec(head);
    if (m) {
      if (m[2] !== undefined) files[m[1]] = { filename: m[2], data };
      else fields[m[1]] = data.toString('utf8');
    }
    pos = next + sep.length;
  }
  return { fields, files };
}

async function readJsonBody(req, limit) {
  const buf = await readBody(req, limit);
  try { return JSON.parse(buf.toString('utf8')); } catch (_) { throw Object.assign(new Error('Invalid JSON'), { status: 400 }); }
}

function sniffImage(buf) {
  if (buf.length > 12 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  if (buf.length > 12 && buf.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (buf.length > 12 && buf.slice(0, 4).toString('latin1') === 'RIFF' && buf.slice(8, 12).toString('latin1') === 'WEBP') return 'webp';
  return null;
}

/* ---------------------------------------------------------- public handlers */

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function failOrder(req, res, status, error) {
  if (wantsJson(req)) return sendJson(res, status, { ok: false, error });
  return messagePage(res, status, "We couldn't place your order", error);
}

async function handleOrder(req, res) {
  const ip = clientIp(req);
  if (count('order:' + ip, 3600e3) >= 10) {
    return failOrder(req, res, 429, 'Too many orders from your network in the last hour. Please try again later or contact us.');
  }
  const m = /^multipart\/form-data;\s*boundary=(?:"([^"]+)"|([^;]+))/i.exec(req.headers['content-type'] || '');
  if (!m) return failOrder(req, res, 415, 'Unsupported form encoding.');

  let parsed;
  try {
    parsed = parseMultipart(await readBody(req, MAX_BODY), m[1] || m[2]);
  } catch (e) {
    return failOrder(req, res, e.status || 400, e.status === 413 ? 'Your photo is too large. Please upload an image under 5 MB.' : 'We could not read your order. Please try again.');
  }
  const { fields, files } = parsed;

  // Honeypot: real visitors never fill this hidden field. Pretend success, store nothing.
  if (clean(fields.website, 200)) {
    return wantsJson(req) ? sendJson(res, 200, { ok: true, orderId: 'WC-PENDING' }) : messagePage(res, 200, 'Thank you', 'Your order request was received.');
  }

  const product = productById.get(clean(fields.product, 60));
  const order = {
    customerName: clean(fields.customerName, 80),
    email: clean(fields.email, 120),
    receiverName: clean(fields.receiverName, 80),
    occasion: clean(fields.occasion, 40),
    message: clean(fields.message, 1500, true),
  };
  const errors = [];
  if (!product) errors.push('Please select a gift.');
  if (!order.customerName) errors.push('Please enter your name.');
  if (!EMAIL_RE.test(order.email)) errors.push('Please enter a valid email address.');
  if (!order.receiverName) errors.push("Please enter the gift receiver's name.");
  if (!occasions.includes(order.occasion)) errors.push('Please choose an occasion.');
  if (order.message.length < 5) errors.push('Please write a short personal message (at least a few words).');
  if (!fields.consent) errors.push('Please confirm you have read the Privacy Policy.');

  let photoExt = null;
  const photo = files.photo;
  if (photo && photo.data.length > 0) {
    if (photo.data.length > MAX_PHOTO) errors.push('Your photo is too large. Please upload an image under 5 MB.');
    else {
      photoExt = sniffImage(photo.data);
      if (!photoExt) errors.push('Photos must be JPG, PNG or WebP images.');
    }
  }
  if (errors.length) return failOrder(req, res, 400, errors.join(' '));

  let photoFile = null;
  if (photoExt) {
    photoFile = `${crypto.randomBytes(12).toString('hex')}.${photoExt}`;
    await store.putPhoto(photoFile, photo.data, photoExt === 'jpg' ? 'image/jpeg' : `image/${photoExt}`);
  }
  let id;
  try {
    id = await insertWithFreshId('WC-', (candidate) => store.insertOrder({
      id: candidate,
      createdAt: new Date().toISOString(),
      status: 'new',
      product: { id: product.id, name: product.name, price: product.price, currency: 'USD' },
      customerName: order.customerName,
      email: order.email,
      receiverName: order.receiverName,
      occasion: order.occasion,
      message: order.message,
      photo: photoFile,
      notes: '',
    }));
  } catch (e) {
    if (photoFile) await store.deletePhoto(photoFile).catch(() => {}); // don't leave an orphan photo
    throw e;
  }
  record('order:' + ip);

  if (wantsJson(req)) {
    return sendJson(res, 201, { ok: true, orderId: id, productName: product.name, price: product.price, email: order.email });
  }
  return sendHtml(res, 201, render('confirmation', {
    orderId: esc(id), productName: esc(product.name), price: esc(money(product.price)), customerEmail: esc(order.email),
  }));
}

async function handleContact(req, res) {
  const ip = clientIp(req);
  if (count('contact:' + ip, 3600e3) >= 6) {
    return sendJson(res, 429, { ok: false, error: 'Too many messages. Please try again later.' });
  }
  let body;
  try { body = await readJsonBody(req, 20 * 1024); } catch (e) { return sendJson(res, e.status || 400, { ok: false, error: 'Invalid request.' }); }
  if (clean(body.website, 200)) return sendJson(res, 200, { ok: true });
  const msg = {
    name: clean(body.name, 80),
    email: clean(body.email, 120),
    message: clean(body.message, 3000, true),
  };
  if (!msg.name || !EMAIL_RE.test(msg.email) || msg.message.length < 5) {
    return sendJson(res, 400, { ok: false, error: 'Please fill in your name, a valid email and a message.' });
  }
  await insertWithFreshId('MSG-', (candidate) => store.insertMessage(Object.assign({ id: candidate, createdAt: new Date().toISOString() }, msg)));
  record('contact:' + ip);
  return sendJson(res, 201, { ok: true });
}

/* ------------------------------------------------------------------- admin */

function safeEqual(a, b) {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

function requireAdmin(req, res) {
  const ip = clientIp(req);
  if (count('authfail:' + ip, 15 * 60e3) >= 10 || count('authfail:*', 15 * 60e3) >= 60) {
    send(res, 429, 'Too many failed attempts. Try again in 15 minutes.', { 'Content-Type': 'text/plain; charset=utf-8' });
    return false;
  }
  const h = req.headers.authorization || '';
  if (h.startsWith('Basic ')) {
    const decoded = Buffer.from(h.slice(6), 'base64').toString('utf8');
    const i = decoded.indexOf(':');
    if (i >= 0 && safeEqual(decoded.slice(0, i), ADMIN_USER) && safeEqual(decoded.slice(i + 1), admin.value)) return true;
    record('authfail:' + ip);
    record('authfail:*');
  }
  send(res, 401, 'Authentication required', {
    'WWW-Authenticate': 'Basic realm="WishCraft Admin", charset="UTF-8"',
    'Content-Type': 'text/plain; charset=utf-8',
  });
  return false;
}

const csvCell = (v) => {
  let s = String(v == null ? '' : v);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; // neutralise spreadsheet formula injection
  return '"' + s.replace(/"/g, '""') + '"';
};

async function handleAdmin(req, res, u) {
  if (!requireAdmin(req, res)) return;
  const p = u.pathname.replace(/\/+$/, '') || '/';
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');

  if (req.method === 'GET' && p === '/admin') {
    return sendHtml(res, 200, fs.readFileSync(path.join(PAGES, 'admin.html'), 'utf8'), { 'Cache-Control': 'no-store' });
  }
  if (req.method === 'GET' && p === '/admin/api/orders') {
    const [orders, messages] = await Promise.all([store.listOrders(), store.listMessages()]);
    return sendJson(res, 200, { orders, messages, statuses: STATUSES });
  }
  if (req.method === 'GET' && p === '/admin/export.csv') {
    const rows = [['Order ID', 'Created (UTC)', 'Status', 'Product', 'Price USD', 'Customer', 'Email', 'Receiver', 'Occasion', 'Message', 'Photo file', 'Owner notes']];
    for (const o of (await store.listOrders()).reverse()) {
      rows.push([o.id, o.createdAt, o.status, o.product.name, o.product.price, o.customerName, o.email, o.receiverName, o.occasion, o.message, o.photo || '', o.notes || '']);
    }
    return send(res, 200, '﻿' + rows.map((r) => r.map(csvCell).join(',')).join('\r\n'), {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': 'attachment; filename="wishcraft-orders.csv"',
      'Cache-Control': 'no-store',
    });
  }
  let m = /^\/admin\/photo\/([A-Za-z0-9_-]+\.(?:jpg|png|webp))$/.exec(p);
  if (req.method === 'GET' && m) {
    const photo = await store.getPhoto(m[1]);
    if (!photo) return sendJson(res, 404, { ok: false, error: 'Not found' });
    return send(res, 200, photo.data, { 'Content-Type': MIME[path.extname(m[1])], 'Cache-Control': 'private, no-store' });
  }

  // State-changing admin calls must carry a custom header (blocks cross-site form posts).
  if (req.method === 'POST') {
    if (req.headers['x-requested-with'] !== 'wishcraft') return sendJson(res, 403, { ok: false, error: 'Forbidden' });

    m = /^\/admin\/api\/orders\/(WC-[A-Z0-9]+)$/.exec(p);
    if (m) {
      let body;
      try { body = await readJsonBody(req, 20 * 1024); } catch (e) { return sendJson(res, 400, { ok: false, error: 'Invalid request' }); }
      const o = await store.getOrder(m[1]);
      if (!o) return sendJson(res, 404, { ok: false, error: 'Order not found' });
      const patch = {};
      if (body.status !== undefined) {
        if (!STATUSES.includes(body.status)) return sendJson(res, 400, { ok: false, error: 'Invalid status' });
        patch.status = body.status;
        if (body.status === 'delivered' && !o.deliveredAt) patch.deliveredAt = new Date().toISOString();
      }
      if (body.notes !== undefined) patch.notes = clean(body.notes, 2000, true);
      const updated = Object.keys(patch).length ? await store.updateOrder(m[1], patch) : o;
      if (!updated) return sendJson(res, 404, { ok: false, error: 'Order not found' });
      return sendJson(res, 200, { ok: true, order: updated });
    }
    m = /^\/admin\/api\/orders\/(WC-[A-Z0-9]+)\/delete$/.exec(p);
    if (m) {
      const o = await store.getOrder(m[1]);
      if (!o) return sendJson(res, 404, { ok: false, error: 'Order not found' });
      // Photo first: if it fails the order stays intact and you can simply retry.
      if (o.photo) await store.deletePhoto(o.photo);
      await store.deleteOrder(o.id);
      return sendJson(res, 200, { ok: true });
    }
    m = /^\/admin\/api\/messages\/(MSG-[A-Z0-9]+)\/delete$/.exec(p);
    if (m) {
      await store.deleteMessage(m[1]);
      return sendJson(res, 200, { ok: true });
    }
  }
  return sendJson(res, 404, { ok: false, error: 'Not found' });
}

/* ------------------------------------------------------------------ router */

async function route(req, res) {
  setSecurityHeaders(res);
  const u = new URL(req.url, 'http://localhost');
  const p = u.pathname;
  const method = req.method;

  if (p === '/healthz') {
    // /healthz = is the web process up (used by Render). /healthz?deep=1 also touches the database -
    // point a free uptime monitor at it to keep a free Supabase project from pausing after inactivity.
    if (u.searchParams.get('deep') === '1') {
      try { await store.ping(); } catch (e) { console.error('[health] database check failed:', e.message); return send(res, 503, 'database unavailable', { 'Content-Type': 'text/plain' }); }
    }
    return send(res, 200, 'ok', { 'Content-Type': 'text/plain' });
  }
  if (p === '/admin' || p.startsWith('/admin/')) return handleAdmin(req, res, u);
  if (method === 'POST' && p === '/api/orders') return handleOrder(req, res);
  if (method === 'POST' && p === '/api/contact') return handleContact(req, res);
  if (method === 'GET' && p === '/api/products') return sendJson(res, 200, { categories, products });
  if (method === 'GET' || method === 'HEAD') {
    const page = PAGE_ROUTES[p.replace(/\/+$/, '') || '/'];
    if (page) return sendHtml(res, 200, page(u));
    return serveStatic(req, res, p);
  }
  return messagePage(res, 405, 'Not allowed', 'That action is not supported.');
}

function createServer() {
  return http.createServer((req, res) => {
    route(req, res).catch((err) => {
      console.error('[error]', req.method, req.url, err.name === 'StoreError' ? 'storage: ' + err.message : err);
      if (!res.headersSent) {
        if (err instanceof StoreError) {
          const msg = 'We could not save or load your data right now. Please try again in a minute' + (req.url.startsWith('/admin') ? '.' : ', or email us.');
          if (wantsJson(req) || req.url.startsWith('/admin')) sendJson(res, 503, { ok: false, error: msg });
          else messagePage(res, 503, 'Please try again shortly', msg);
        } else if (wantsJson(req)) sendJson(res, 500, { ok: false, error: 'Something went wrong. Please try again.' });
        else messagePage(res, 500, 'Something went wrong', 'Please try again in a moment.');
      } else res.end();
    });
  });
}

module.exports = { createServer, admin, ADMIN_USER };

if (require.main === module) {
  const port = Number(process.env.PORT) || 3000;
  createServer().listen(port, () => {
    console.log(`\n  WishCraft AI is running on port ${port}`);
    console.log(`  Storage:                  ${store.describe()}`);
    console.log(`  Admin username:           ${ADMIN_USER}`);
    if (admin.fromEnv) console.log('  Admin password:           (from ADMIN_PASSWORD env var)');
    else if (admin.generated) console.log(`  Admin password:           ${admin.value}   (generated, saved to ${admin.file})`);
    else console.log(`  Admin password:           stored in ${admin.file}`);
    if (store.kind === 'local') {
      console.log('  NOTE: local-disk storage is for development. On Render, configure Supabase (see SETUP.md).');
    }
    console.log('');
    store.selfCheck().then((r) => {
      console.log('  Storage self-check:       OK');
      r.warnings.forEach((w) => console.warn('  WARNING: ' + w));
    }).catch((e) => console.error('  Storage self-check FAILED: ' + e.message + '\n  The site will load, but orders cannot be saved until this is fixed (see SETUP.md).'));
  });
}
