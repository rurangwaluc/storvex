const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const source = fs.readFileSync(path.join(__dirname, '../src/lib/marketplaceServerApi.js'), 'utf8');
const start = source.indexOf('const PRIVATE_MARKETPLACE_PRODUCT_FIELDS = new Set([');
const end = source.indexOf('export function validateMarketplaceProduct(', start);
assert.ok(start >= 0 && end > start, 'validator implementation must exist');

const context = vm.createContext({
  MarketplaceServerApiError: class MarketplaceServerApiError extends Error {
    constructor(message, options) {
      super(message);
      this.code = options?.code;
    }
  }
});
vm.runInContext(source.slice(start, end), context);
const validate = (payload) =>
  vm.runInContext('assertPublicMarketplaceProductPayload', context)(payload);

const base = () => ({
  store: {
    slug: 'gizmocean-store',
    name: 'Gizmocean Store',
    location: {
      countryCode: 'RW',
      area: 'Kigali',
      locality: 'Gasabo',
      district: 'Kigali',
      sector: 'Gasabo'
    }
  },
  product: {
    slug: 'demo-drill',
    title: 'Drill',
    seller: { slug: 'gizmocean-store', name: 'Gizmocean Store' }
  }
});

test('public seller location is accepted', () => {
  assert.doesNotThrow(() => validate(base()));
});

test('private product location is forbidden', () => {
  const d = base();
  d.product.location = { area: 'private' };
  assert.throws(() => validate(d), { code: 'MARKETPLACE_UPSTREAM_INVALID_DATA' });
});

test('nested seller location is forbidden', () => {
  const d = base();
  d.product.seller.location = { area: 'private' };
  assert.throws(() => validate(d), { code: 'MARKETPLACE_UPSTREAM_INVALID_DATA' });
});

test('extra seller location fields are forbidden', () => {
  const d = base();
  d.store.location.address = 'private';
  assert.throws(() => validate(d), { code: 'MARKETPLACE_UPSTREAM_INVALID_DATA' });
});

test('nested location objects are forbidden', () => {
  const d = base();
  d.store.location.area = { id: 'private' };
  assert.throws(() => validate(d), { code: 'MARKETPLACE_UPSTREAM_INVALID_DATA' });
});

test('private product fields remain forbidden', () => {
  for (const field of [
    'id', 'tenantId', 'qtyOnHand', 'qtyReserved',
    'costPrice', 'sku', 'branchInventory', 'address'
  ]) {
    const d = base();
    d.product[field] = 'private';
    assert.throws(() => validate(d), {
      code: 'MARKETPLACE_UPSTREAM_INVALID_DATA'
    }, field);
  }
});

test('malformed seller location is forbidden', () => {
  for (const location of [null, [], 'Kigali', { area: 23 }]) {
    const d = base();
    d.store.location = location;
    assert.throws(() => validate(d), {
      code: 'MARKETPLACE_UPSTREAM_INVALID_DATA'
    });
  }
});
