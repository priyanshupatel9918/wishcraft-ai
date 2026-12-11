'use strict';

/** Raised for any storage failure. `code === 'conflict'` means a duplicate id. */
class StoreError extends Error {
  constructor(message, props) {
    super(message);
    this.name = 'StoreError';
    Object.assign(this, props || {});
  }
}

module.exports = { StoreError };
