const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const jwt = require('jsonwebtoken');
const { calculateFinance, entryData } = require('../utils/finance');

const day = '2025-01-01';
const pig = { kind: 'batch', day, pigCount: 2, liveGrams: 240000, pricePerKg: 70000,
  slaughter: 600000, transport: 200000 };
const entry = data => ({ ...entryData(data), day: data.day });
const sale = { deliveredAt: new Date('2024-12-31T17:00:00Z'), totalAmount: 20000000 };
const closing = entry({ kind: 'closing', day, amount: 1000000 });

test('daily purchases use combined live weight once, with separate expenses', () => {
  const entries = [entry(pig), ...['tax', 'labor', 'operating'].map(kind =>
    entry({ kind, note: kind, day, amount: 100000 }))];
  const { summary } = calculateFinance(entries, [sale]);
  assert.equal(summary.purchased, 17600000);
  assert.equal(summary.pigCount, 2);
  assert.equal(summary.liveGrams, 240000);
  assert.equal(summary.expenses, 300000);
  assert.equal(summary.profit, 2100000);
  assert.equal(summary.balance, summary.profit);
});

test('closing stock crosses Vietnam midnight and is counted once across reports', () => {
  const next = '2025-01-02';
  const entries = [entry(pig), closing];
  const orders = [sale, { updatedAt: new Date('2025-01-01T17:00:00Z'), totalAmount: 1600000 }];
  const first = calculateFinance(entries, orders, { to: day });
  assert.equal(first.summary.balance, 2400000);
  assert.equal(first.summary.profit, 3400000);
  const second = calculateFinance([closing], orders, { from: next, to: next });
  assert.equal(second.summary.opening, 1000000);
  assert.equal(second.summary.profit, 600000);
  const both = calculateFinance(entries, orders, { from: day, to: next, period: 'week' });
  assert.equal(both.summary.profit, 4000000);
  assert.equal(both.periods[0].key, '2024-12-30');
  assert.equal(both.periods[0].profit, 4000000);
  assert.equal(calculateFinance(entries, orders, {period:'month'}).periods[0].profit, 4000000);
});

test('purchases with different prices add together and no sale item detail is required', () => {
  const second = entry({ ...pig, pigCount: 1, liveGrams: 100000, pricePerKg: 60000, slaughter: 0, transport: 0 });
  const { summary } = calculateFinance([entry(pig), second], [sale]);
  assert.equal(summary.pigCount, 3);
  assert.equal(summary.purchased, 23600000);
  assert.equal(summary.profit, -3600000);
});

test('missing purchase or excess closing stock withholds profit', () => {
  const missing = calculateFinance([], [sale]);
  assert.equal(missing.summary.profit, null);
  assert.equal(missing.issues[0].reason, 'purchase');
  const excess = calculateFinance([closing], [], { to: day });
  assert.equal(excess.issues[0].reason, 'closing');
  assert.equal(excess.periods[0].profit, null);
});

test('rejects invalid records and ignores supplied purchase total', () => {
  for (const bad of [{kind:'waste'}, {day:'2025-02-30'}, {liveGrams:0}, {pigCount:0},
    {pigCount:1.5}, {slaughter:-1}, {pricePerKg:2.5}, {kind:'tax', note:'A', amount:0}]) {
    assert.throws(() => entryData({ ...pig, ...bad }));
  }
  assert.equal(entryData({ ...pig, amount: 1 }).amount, 17600000);
});

test('finance endpoints deny anonymous, customer and staff read/write access', async () => {
  process.env.JWT_SECRET = randomUUID();
  globalThis.prisma = {};
  const router = require('../routes/finance.routes');
  for (const method of ['GET', 'POST', 'PUT', 'DELETE']) {
    for (const role of [null, 'staff', 'user']) {
      const headers = role ? { authorization: 'Bearer ' + jwt.sign({role, userId:randomUUID()},process.env.JWT_SECRET) } : {};
      const url = ['GET','POST'].includes(method) ? '/' : '/' + randomUUID();
      const code = await new Promise((resolve, reject) => {
        const res = { status(n) { this.code = n; return this; }, json() { resolve(this.code); } };
        router({ method, headers, url }, res, () => reject(new Error('route bypassed')));
      });
      assert.equal(code, role ? 403 : 401);
    }
  }
});
