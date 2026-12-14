'use strict';

const { StoreError } = require('./errors');

const SAFE_NAME = /^[A-Za-z0-9_-]+\.(jpg|png|webp)$/;
const SAFE_ID = /^[A-Za-z0-9-]{3,40}$/;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function jwtRole(key) {
  try {
    const parts = key.split('.');
    if (parts.length !== 3) return null;
    return JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')).role || null;
  } catch (_) {
    return null;
  }
}

function toIso(value) {
  if (!value) return value;
  const date = new Date(value);
  return isNaN(date) ? value : date.toISOString();
}

function rowToOrder(r) {
  const order = {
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
    notes: r.notes || ''
  };

  if (r.delivered_at) {
    order.deliveredAt = toIso(r.delivered_at);
  }

  return order;
}

function orderToRow(o) {
  return {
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
    notes: o.notes || ''
  };
}

function rowToMessage(r) {
  return {
    id: r.id,
    createdAt: toIso(r.created_at),
    name: r.name,
    email: r.email,
    message: r.message
  };
}

function createSupabaseStore({
  url,
  key,
  bucket = 'order-photos',
  timeoutMs = 15000
}) {
  const base = String(url || '')
    .trim()
    .replace(/\/+$/, '')
    .replace(/\/(rest|storage)\/v1$/, '');

  if (
    !/^https:\/\/[^/\s]+$/i.test(base) &&
    !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(base)
  ) {
    throw new Error('SUPABASE_URL must look like https://YOUR-PROJECT-REF.supabase.co');
  }

  key = String(key || '').trim();

  if (!key) {
    throw new Error('SUPABASE_SERVICE_ROLE_KEY is empty.');
  }

  if (key.startsWith('sb_publishable_') || jwtRole(key) === 'anon') {
    throw new Error('SUPABASE_SERVICE_ROLE_KEY contains the PUBLIC key. Use the secret/service_role key.');
  }

  const auth = { apikey: key };

  if (key.startsWith('eyJ')) {
    auth.Authorization = `Bearer ${key}`;
  }

  const host = new URL(base).host;

  async function http(method, path, options = {}) {
    const headers = Object.assign({}, auth, options.headers || {});
    const attempts = options.idempotent ? 2 : 1;

    for (let i = 0; i < attempts; i++) {
      try {
        const response = await fetch(base + path, {
          method,
          headers,
          body: options.body,
          signal: AbortSignal.timeout(timeoutMs)
        });

        const buffer = Buffer.from(await response.arrayBuffer());

        if (
          response.status >= 502 &&
          response.status <= 504 &&
          i < attempts - 1
        ) {
          await sleep(400);
          continue;
        }

        return {
          status: response.status,
          buf: buffer,
          type: response.headers.get('content-type') || ''
        };
      } catch (error) {
        if (i < attempts - 1) {
          await sleep(400);
          continue;
        }

        throw new StoreError(
          'Could not reach Supabase (' +
          ((error.cause && error.cause.code) || error.name || 'network error') +
          ').'
        );
      }
    }

    throw new StoreError('Could not reach Supabase.');
  }

  function failure(what, response) {
    let detail = '';

    try {
      const json = JSON.parse(response.buf.toString('utf8'));
      detail = json.message || json.error || '';
    } catch (_) {
      detail = response.buf.toString('utf8').slice(0, 160);
    }

    let hint = '';

    if (response.status === 401 || response.status === 403) {
      hint = ' - Check your Supabase service role key.';
    } else if (/column/i.test(detail)) {
      hint = ' - A database column may be missing.';
    } else if (
      response.status === 404 ||
      /relation .* does not exist|schema cache/i.test(detail)
    ) {
      hint = ' - Table or bucket may be missing.';
    }

    return new StoreError(
      `Supabase ${what} failed (HTTP ${response.status}): ${detail}${hint}`,
      { status: response.status }
    );
  }

  async function rest(method, table, options = {}) {
    const headers = {
      'Content-Type': 'application/json'
    };

    if (options.prefer) {
      headers.Prefer = options.prefer;
    }

    const response = await http(
      method,
      `/rest/v1/${table}${options.query || ''}`,
      {
        headers,
        body: options.body === undefined
          ? undefined
          : JSON.stringify(options.body),
        idempotent: method === 'GET'
      }
    );

    const text = response.buf.toString('utf8');
    let data = null;

    if (text) {
      try {
        data = JSON.parse(text);
      } catch (_) {}
    }

    if (response.status >= 200 && response.status < 300) {
      return data;
    }

    if (response.status === 409 || (data && data.code === '23505')) {
      throw new StoreError('duplicate id', {
        code: 'conflict',
        status: 409
      });
    }

    throw failure(`${method} ${table}`, response);
  }

  function idFilter(id) {
    if (!SAFE_ID.test(String(id))) {
      throw new StoreError('bad id');
    }

    return `?id=eq.${encodeURIComponent(id)}`;
  }

  function isNotFound(response) {
    return response.status === 404 ||
      (
        response.status === 400 &&
        /not.?found/i.test(response.buf.toString('utf8'))
      );
  }

  async function listAll(table) {
    const output = [];

    for (let page = 0; page < 50; page++) {
      const rows = await rest('GET', table, {
        query: `?select=*&order=created_at.desc&limit=1000&offset=${page * 1000}`
      });

      output.push(...rows);

      if (rows.length < 1000) break;
    }

    return output;
  }

  return {
    kind: 'supabase',

    describe() {
      return `Supabase (${host}), bucket "${bucket}"`;
    },

    async listOrders() {
      const rows = await listAll('orders');
      return rows.map(rowToOrder);
    },

    async getOrder(id) {
      const rows = await rest('GET', 'orders', {
        query: idFilter(id) + '&select=*'
      });

      return rows && rows[0] ? rowToOrder(rows[0]) : null;
    },

    async insertOrder(order) {
      const rows = await rest('POST', 'orders', {
        body: orderToRow(order),
        prefer: 'return=representation'
      });

      return rows && rows[0] ? rowToOrder(rows[0]) : order;
    },

    async updateOrder(id, patch) {
      const row = {};

      if (patch.status !== undefined) {
        row.status = patch.status;
      }

      if (patch.notes !== undefined) {
        row.notes = patch.notes;
      }

      if (patch.deliveredAt !== undefined) {
        row.delivered_at = patch.deliveredAt;
      }

      const rows = await rest('PATCH', 'orders', {
        query: idFilter(id),
        body: row,
        prefer: 'return=representation'
      });

      return rows && rows[0] ? rowToOrder(rows[0]) : null;
    },

    async deleteOrder(id) {
      await rest('DELETE', 'orders', {
        query: idFilter(id)
      });
    },

    async listMessages() {
      const rows = await listAll('messages');
      return rows.map(rowToMessage);
    },

    async insertMessage(message) {
      await rest('POST', 'messages', {
        body: {
          id: message.id,
          created_at: message.createdAt,
          name: message.name,
          email: message.email,
          message: message.message
        }
      });

      return message;
    },

    async deleteMessage(id) {
      await rest('DELETE', 'messages', {
        query: idFilter(id)
      });
    },

    async putPhoto(name, buffer, contentType) {
      if (!SAFE_NAME.test(name)) {
        throw new StoreError('bad photo name');
      }

      const response = await http(
        'POST',
        `/storage/v1/object/${bucket}/${name}`,
        {
          headers: {
            'Content-Type': contentType || 'application/octet-stream',
            'Cache-Control': 'private, max-age=0',
            'x-upsert': 'false'
          },
          body: buffer
        }
      );

      if (response.status < 200 || response.status >= 300) {
        throw failure('photo upload', response);
      }
    },

    async getPhoto(name) {
      if (!SAFE_NAME.test(name)) return null;

      const response = await http(
        'GET',
        `/storage/v1/object/${bucket}/${name}`,
        { idempotent: true }
      );

      if (isNotFound(response)) return null;

      if (response.status < 200 || response.status >= 300) {
        throw failure('photo download', response);
      }

      return {
        data: response.buf,
        contentType: response.type
      };
    },

    async deletePhoto(name) {
      if (!SAFE_NAME.test(name)) return;

      const response = await http(
        'DELETE',
        `/storage/v1/object/${bucket}/${name}`,
        { idempotent: true }
      );

      if (isNotFound(response)) return;

      if (response.status < 200 || response.status >= 300) {
        throw failure('photo delete', response);
      }
    },

    async ping() {
      await rest('GET', 'orders', {
        query: '?select=id&limit=1'
      });

      return true;
    },

    async selfCheck() {
      const warnings = [];

      await rest('GET', 'orders', {
        query: '?select=id&limit=1'
      });

      await rest('GET', 'messages', {
        query: '?select=id&limit=1'
      });

      const response = await http(
        'GET',
        `/storage/v1/bucket/${encodeURIComponent(bucket)}`,
        { idempotent: true }
      );

      if (response.status !== 200) {
        throw new StoreError(
          `Storage bucket "${bucket}" was not found (HTTP ${response.status}).`
        );
      }

      try {
        const json = JSON.parse(response.buf.toString('utf8'));

        if (json.public === true) {
          warnings.push(
            `Bucket "${bucket}" is PUBLIC - customer photos could be reachable by URL.`
          );
        }
      } catch (_) {}

      return { warnings };
    }
  };
}

module.exports = 
{ createSupabaseStore };
