'use strict';
const path = require('path');
const { createLocalStore } = require('./local');
const { createSupabaseStore } = require('./supabase');
const { StoreError } = require('./errors');

/**
 * Chooses where orders and photos live.
 *  - SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY set  -> Supabase (database + storage)
 *  - otherwise, in development                      -> local JSON files / disk
 *  - otherwise, in production (e.g. Render)         -> refuse to start, so orders are never
 *    silently written to a disk that gets wiped. (Set ALLOW_LOCAL_STORAGE=1 only if your host
 *    really has a persistent disk, e.g. a VPS.)
 */
function createStore(env = process.env, { dataDir } = {}) {
  const isProd = env.NODE_ENV === 'production' || !!env.RENDER;
  const hasUrl = !!(env.SUPABASE_URL && env.SUPABASE_URL.trim());
  const hasKey = !!(env.SUPABASE_SERVICE_ROLE_KEY && env.SUPABASE_SERVICE_ROLE_KEY.trim());

  if (hasUrl || hasKey) {
    if (!(hasUrl && hasKey)) {
      throw new Error('Set BOTH SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (only one is set).');
    }
    return createSupabaseStore({ url: env.SUPABASE_URL, key: env.SUPABASE_SERVICE_ROLE_KEY, bucket: env.SUPABASE_BUCKET || 'order-photos' });
  }
  if (isProd && env.ALLOW_LOCAL_STORAGE !== '1') {
    throw new Error(
      'Supabase is not configured. In production, orders must NOT be stored on the local disk (it is erased on every restart on Render).\n' +
      '  Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY - see SETUP.md.\n' +
      '  (If your server has its own persistent disk, set ALLOW_LOCAL_STORAGE=1 and DATA_DIR instead.)');
  }
  return createLocalStore({ dataDir: dataDir || path.resolve(env.DATA_DIR || path.join(__dirname, '..', 'data')) });
}

module.exports = { createStore, StoreError };
