const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { packagePrice } = require('../utils/packagePrice');
const { serializeCart, serializeProduct, serializeOrder } = require('../utils/serialize');
const { entryData } = require('../utils/finance');

const product = { id: randomUUID(), name: 'Ba chỉ', price: 120000,
  variations: [{ packageName: '500g', quantity: 28 }], categoryName: 'Meat' };
globalThis.prisma = {
  product: { findUnique: async () => product, findMany: async () => [product] },
  category: { findMany: async () => [{ name: 'Meat' }] },
};
const { priceOrderItems } = require('../utils/orderPricing');

test('package sizes, decimal kilograms, rounding and unweighted units', () => {
  for (const [label, price] of Object.entries({
    '250 g': 30000, '500G': 60000, '0,75 kg': 90000, '1kg': 120000, '1.5KG': 180000, box: 120000,
  })) assert.equal(packagePrice(120000, label), price);
  assert.equal(packagePrice(99999, '500g'), 50000);
});

test('catalog, stale cart and checkout use the same price while order history stays fixed', async () => {
  const items = [{ product, product_id: product.id, packageName: '500g', quantity: 2, price: 120000 }];
  assert.equal(serializeProduct(product).variations[0].price, 60000);
  assert.equal(serializeCart({ items }).items[0].price, 60000);
  assert.equal(serializeOrder({ items }).items[0].price, 120000);
  const result = await priceOrderItems([{ ...items[0], price: 1 }]);
  assert.equal(result.orderItems[0].price, 60000);
  assert.equal(result.subtotal, 120000);
  assert.equal(result.total, 120000 + result.shippingFee);
});

test('inventory counts packages and prices their actual weight', async () => {
  const { getInventoryStatistics } = require('../controllers/statistics.controller');
  let data;
  await getInventoryStatistics({ query: {} }, { json(value) { data = value; } });
  assert.deepEqual(data.overview, { totalStock: 28, totalValueSell: 1680000 });
  assert.equal(data.stockByCategory[0].totalValueSell, 1680000);
});

test('usable grams are optional and cannot exceed live weight or change expenses', () => {
  const batch = { kind: 'batch', day: '2025-02-01', liveGrams: 100000, pigCount: 1, pricePerKg: 45000, slaughter: 500000 };
  assert.equal(entryData(batch).usableGrams, null);
  const measured = entryData({ ...batch, usableGrams: 75000 });
  assert.equal(measured.amount, 5000000);
  assert.equal(measured.usableGrams, 75000);
  for (const usableGrams of [-1, 0, 1.5, 100001]) assert.throws(() => entryData({ ...batch, usableGrams }));
});

test('seven-day reference is admin-only and uses total measured cost divided by total usable kg', async () => {
  const jwt = require('jsonwebtoken');
  const { vnDay, offsetDay } = require('../utils/finance');
  process.env.JWT_SECRET = randomUUID();
  const router = require('../routes/finance.routes');
  const today = vnDay(new Date());
  let calls = 0;
  globalThis.prisma.financeEntry = { aggregate: async ({ where }) => {
    calls++;
    assert.deepEqual(where, { kind: 'batch', usableGrams: { gt: 0 },
      day: { gte: new Date(offsetDay(today, -6)), lte: new Date(today) } });
    return { _sum: calls === 1 ? { amount: 5000000, usableGrams: 75000 } : { amount: null, usableGrams: null } };
  }};
  function request(role) {
    const headers = { authorization: 'Bearer ' + jwt.sign({ role }, process.env.JWT_SECRET) };
    return new Promise((resolve, reject) => {
      const res = { code: 200, status(code) { this.code = code; return this; }, set() { return this; },
        json(data) { resolve({ code: this.code, ...data }); } };
      router({ method: 'GET', url: '/cost-reference', headers }, res, reject);
    });
  }
  assert.equal((await request('staff')).code, 403);
  assert.equal(calls, 0);
  assert.equal((await request('admin')).costPerKg, 66667);
  assert.equal((await request('admin')).costPerKg, null);
});
