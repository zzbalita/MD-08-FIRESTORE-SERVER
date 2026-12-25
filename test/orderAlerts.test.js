const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const userId = randomUUID();
let query;
let status = 'active';
globalThis.prisma = {
  staff: { findUnique: async () => ({ status }) },
  order: { findMany: async args => { query = args; return [{ id: 'order' }]; } },
};
const { orderAlerts } = require('../controllers/orderAlerts.controller');
async function read(user) {
  query = null;
  let result;
  await orderAlerts({ user: { userId, ...user } }, {
    sendStatus(code) { result = code; },
    set() { return this; },
    json(data) { result = data; },
  }, err => { throw err; });
  return result;
}

test('new orders exclude unpaid online checkouts and only expose IDs', async () => {
  assert.equal((await read({ role: 'admin' })).kind, 'incoming');
  assert.equal(query.where.status, 'pending');
  assert.deepEqual(query.where.OR, [
    { paymentMethod: 'cash' }, { payments: { some: { status: 'completed' } } },
  ]);
  assert.deepEqual(query.select, { id: true });
});

test('only active staff receive unassigned orders', async () => {
  await read({ role: 'staff' });
  assert.equal(query.where.handledById, null);
  status = 'disabled';
  assert.equal(await read({ role: 'staff' }), 403);
  assert.equal(query, null);
});

test('delivery alerts are private and guests only see orders since login', async () => {
  const guestSince = new Date();
  for (const isGuest of [false, true]) {
    const data = await read({ role: 'user', isGuest, guestSince });
    assert.equal(data.kind, 'delivered');
    assert.equal(query.where.userId, userId);
    assert.equal(query.where.status, 'delivered');
    assert.ok(query.where.deliveredAt.gte instanceof Date);
    assert.equal(query.where.createdAt?.gte, isGuest ? guestSince : undefined);
  }
});
