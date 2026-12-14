'use strict';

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

const toIso = (v) => {
  if (!v) return v;
  const d = new Date(v);
  return isNaN(d) ? v : d.toISOString();
};

function rowToOrder(r) {
  const o = {
    id: r.id,
    createdAt: toIso(r.created_at),
    status: r.status,
    product: {
      id: r.product_id,
      name: r.product_name,
      price: Number(r.product_price),
      currency: r.currency || 'USD'
    },
    customerName: r.customer_name,
    email: r.email,
    whatsapp: r.whatsapp || '',
    whatsappConsent: !!r.whatsapp_consent,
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
  id: o.id,
  created_at: o.createdAt,
  status: o.status,
  product_id: o.product.id,
  product_name: o.product.name,
  product_price: o.product.price,
  currency: o.product.currency || 'USD',
  customer_name: o.customerName,
  email: o.email,
  whatsapp: o.whatsapp || '',
  whatsapp_consent: !!o.whatsappConsent,
  receiver_name: o.receiverName,
  occasion: o.occasion,
  message: o.message,
  photo: o.photo || null,
  notes: o.notes || '',
});

const rowToMessage = (r) => ({
  id: r.id,
  createdAt: toIso(r.created_at),
  name: r.name,
  email: r.email,
  message: r.message
});

function createSupabaseStore({
  url,
  key,
  bucket = 'order-photos',
  timeoutMs = 15000
}) {
  let base = String(url || '').trim().replace(/\/+$/, '').replace(/\/(rest|storage)\/v1$/, '');

  if (!/^https:\/\/[^/\s]+$/i.test(base) &&
      !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(base)) {
    throw new Error('SUPABASE_URL must look like https://YOUR-PROJECT-REF.supabase.co');
  }

  key = String(key || '').trim();

  if (!key) throw new Error('SUPABASE_SERVICE_ROLE_KEY is empty.');

  if (key.startsWith('sb_publishable_') || jwtRole(key) === 'anon') {
    throw new Error('SUPABASE_SERVICE_ROLE_KEY contains the PUBLIC key. Use the secret/service_role key.');
  }

  const auth = { apikey: key };

  if (key.startsWith('eyJ')) {
    auth.Authorization = `Bearer ${key}`;
  }

  const host = new URL(base).host;

  async function http(method, pathAndQuery, {
    headers = {},
    body,
    idempotent = false
  } = {}) {
    const attempts = idempotent ? 2 : 1;

    for (let i = 0; i < attempts; i++) {
      const last = i + 1 >= attempts;

      try {
        const res = await fetch(base + pathAndQuery, {
          method,
          headers: Object.assign({}, auth, headers),
          body,
          signal: AbortSignal.timeout(timeoutMs),
        });

        const buf = Buffer.from(await res.arrayBuffer());

        if (res.status >= 502 && res.status <= 504 && !last) {
          await sleep(400);
          continue;
        }

        return {
          status: res.status,
          buf,
          type: res.headers.get('content-type') || ''
        };
      } catch (e) {
        if (!last) {
          await sleep(400);
          continue;
        }

        throw new StoreError(
          'Could not reach Supabase (' +
          ((e.cause && e.cause.code) || e.name || 'network error') +
          ').',
          { cause: undefined }
        );
      }
    }

    throw new StoreError('Could not reach Supabase.');
  }

  function failure(what, r) {
    let detail = '';

    try {
      const j = JSON.parse(r.buf.toString('utf8'));
      detail = j.message || j.error || '';
    } catch (_) {
      detail = r.buf.toString('utf8').slice(0, 160);
    }

    let hint = '';

    if (r.status === 401 || r.status === 403) {
      hint = ' - Supabase rejected the key; check your service role key.';
    } else if (/column/i.test(detail)) {
      hint = ' - a column is missing; run the latest supabase/schema.sql.';
    } else if (r.status === 404 || /relation .* does not exist|schema cache/i.test(detail)) {
      hint = ' - table/bucket missing; run supabase/schema.sql.';
    }

    return new StoreError(
      `Supabase ${what} failed (HTTP ${r.status}): ${detail}${hint}`,
      { status: r.status }
    );
  }

  async function rest(method, table, {
    query = '',
    body,
    prefer
  } = {}) {
    const headers = { 'Content-Type': 'application/json' };

    if (prefer) headers.Prefer
