'use strict';
// Local-disk backend. For development, tests, or a server that has its own persistent disk.
// NOT suitable for Render's free plan (its filesystem is wiped on every restart/deploy).
const fs = require('fs');
const path = require('path');
const { StoreError } = require('./errors');

const SAFE_NAME = /^[A-Za-z0-9_-]+\.(jpg|png|webp)$/;

function createLocalStore({ dataDir }) {
  const uploadDir = path.join(dataDir, 'uploads');
  const ordersFile = path.join(dataDir, 'orders.json');
  const messagesFile = path.join(dataDir, 'messages.json');
  fs.mkdirSync(uploadDir, { recursive: true });

  const read = (file) => {
    try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { if (e.code === 'ENOENT') return []; throw e; }
  };
  const write = (file, data) => {
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
    fs.renameSync(tmp, file); // atomic replace
  };
  const newestFirst = (list) => list.sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  return {
    kind: 'local',
    describe: () => `local disk (${dataDir})`,

    async listOrders() { return newestFirst(read(ordersFile)); },
    async getOrder(id) { return read(ordersFile).find((o) => o.id === id) || null; },
    async insertOrder(order) {
      const orders = read(ordersFile);
      if (orders.some((o) => o.id === order.id)) throw new StoreError('duplicate id', { code: 'conflict' });
      orders.push(order);
      write(ordersFile, orders);
      return order;
    },
    async updateOrder(id, patch) {
      const orders = read(ordersFile);
      const o = orders.find((x) => x.id === id);
      if (!o) return null;
      Object.assign(o, patch);
      write(ordersFile, orders);
      return o;
    },
    async deleteOrder(id) { write(ordersFile, read(ordersFile).filter((o) => o.id !== id)); },

    async listMessages() { return newestFirst(read(messagesFile)); },
    async insertMessage(msg) {
      const list = read(messagesFile);
      if (list.some((m) => m.id === msg.id)) throw new StoreError('duplicate id', { code: 'conflict' });
      list.push(msg);
      write(messagesFile, list);
      return msg;
    },
    async deleteMessage(id) { write(messagesFile, read(messagesFile).filter((m) => m.id !== id)); },

    async putPhoto(name, buffer) {
      if (!SAFE_NAME.test(name)) throw new StoreError('bad photo name');
      fs.writeFileSync(path.join(uploadDir, name), buffer, { mode: 0o600 });
    },
    async getPhoto(name) {
      if (!SAFE_NAME.test(name)) return null;
      try { return { data: fs.readFileSync(path.join(uploadDir, name)) }; } catch (e) { if (e.code === 'ENOENT') return null; throw e; }
    },
    async deletePhoto(name) {
      if (SAFE_NAME.test(name)) fs.rmSync(path.join(uploadDir, name), { force: true });
    },

    async ping() { read(ordersFile); return true; },
    async selfCheck() { return { warnings: [] }; },
  };
}

module.exports = { createLocalStore };
