'use strict';
/**
 * One-off helper: copy orders/messages/photos from the old local data folder into Supabase.
 * Safe to run more than once - orders that already exist are skipped.
 *
 *   SUPABASE_URL=https://xxxx.supabase.co SUPABASE_SERVICE_ROLE_KEY=... node tools/import-local-data.js ./data
 *
 * (Only needed if you ran the site locally or on a disk-backed host and have real orders to keep.)
 */
const fs = require('fs');
const path = require('path');

async function importLocalData({ dataDir, store, log = console.log }) {
  const readList = (f) => { try { return JSON.parse(fs.readFileSync(path.join(dataDir, f), 'utf8')); } catch (e) { if (e.code === 'ENOENT') return []; throw e; } };
  const orders = readList('orders.json');
  const messages = readList('messages.json');
  const result = { orders: 0, skippedOrders: 0, photos: 0, messages: 0, skippedMessages: 0 };

  for (const o of orders) {
    if (o.photo) {
      const file = path.join(dataDir, 'uploads', o.photo);
      if (fs.existsSync(file) && !(await store.getPhoto(o.photo))) {
        const ext = path.extname(o.photo).slice(1);
        await store.putPhoto(o.photo, fs.readFileSync(file), ext === 'jpg' ? 'image/jpeg' : `image/${ext}`);
        result.photos++;
      }
    }
    try { await store.insertOrder(o); result.orders++; } catch (e) {
      if (e.code === 'conflict') result.skippedOrders++; else throw e;
    }
  }
  for (const m of messages) {
    try { await store.insertMessage(m); result.messages++; } catch (e) {
      if (e.code === 'conflict') result.skippedMessages++; else throw e;
    }
  }
  log(`Imported ${result.orders} orders (${result.skippedOrders} already present), ${result.photos} photos, ${result.messages} messages (${result.skippedMessages} already present).`);
  return result;
}

module.exports = { importLocalData };

if (require.main === module) {
  const { createStore } = require('../store');
  const dataDir = path.resolve(process.argv[2] || path.join(__dirname, '..', 'data'));
  let store;
  try { store = createStore(process.env, { dataDir }); } catch (e) { console.error(e.message); process.exit(1); }
  if (store.kind !== 'supabase') { console.error('Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY first.'); process.exit(1); }
  console.log(`Importing ${dataDir} -> ${store.describe()}`);
  importLocalData({ dataDir, store }).catch((e) => { console.error('Import failed:', e.message); process.exit(1); });
    }
