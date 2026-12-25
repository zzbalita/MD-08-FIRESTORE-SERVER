const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');

const reader = randomUUID(), id = randomUUID();
let account, query, saved, visible;
globalThis.prisma = {
  user: { findUnique: async () => account },
  admin: { findUnique: async () => ({ id: reader }) },
  staff: { findUnique: async () => ({ status: 'active' }) },
  order: {
    count: async () => 1,
    findMany: async args => { query = args; return [{ id, status: 'confirmed', reads: [] }]; },
    findFirst: async args => { query = args; return visible; },
  },
  orderRead: {
    createMany: async args => { saved = args.data[0]; },
    deleteMany: async args => { saved = args.where; },
  },
  notification: {
    count: async () => 1,
    findMany: async args => { query = args; return []; },
    updateMany: async args => { saved = args; return { count: 1 }; },
  },
};
const inbox = require('../controllers/orderInbox.controller');
async function call(action, role, read, isGuest = false) {
  const req = { user: { userId: reader, role, isGuest }, query: {}, params: { id }, body: { read } };
  const res = {
    status(code) { this.code = code; return this; }, sendStatus(code) { this.code = code; },
    set() { return this; }, json(body) { this.body = body; },
  };
  await action(req, res, error => { if (error) throw error; });
  return res;
}
test('guests, locked and passwordless accounts cannot list or change history', async () => {
  for (const action of [inbox.list, inbox.setRead, inbox.requireCustomerPassword]) {
    account = { passwordSet: true };
    assert.equal((await call(action, 1, true, true)).code, 403);
    account = { passwordSet: false };
    assert.equal((await call(action, 1, true)).code, 403);
    account = { passwordSet: true, isAccountLocked: true };
    assert.equal((await call(action, 1, true)).code, 403);
  }
});
test('customer list and both changes are scoped to the authenticated owner', async () => {
  account = { passwordSet: true };
  await call(inbox.list, 1);
  assert.deepEqual(query.where, { userId: reader, type: 'order', orderId: { not: null } });
  for (const read of [true, false]) {
    await call(inbox.setRead, 1, read);
    assert.deepEqual(saved, { where: { ...query.where, id }, data: { read } });
  }
});
test('staff see only available and own orders and cannot change hidden receipts', async () => {
  const { body } = await call(inbox.list, 'staff');
  assert.equal(body.items[0].read, false);
  assert.deepEqual(query.where.AND[0].OR, [{ handledById: null }, { handledById: reader }]);
  assert.deepEqual(query.select.reads.where, { readerId: reader });
  visible = null;
  assert.equal((await call(inbox.setRead, 'staff', true)).code, 404);
  assert.equal(query.where.AND[0].OR[1].handledById, reader);
});
test('admin read receipts are per reader and reversible', async () => {
  visible = { id };
  for (const read of [true, false]) {
    saved = null;
    await call(inbox.setRead, 'admin', read);
    assert.deepEqual(saved, { readerId: reader, orderId: id });
  }
});
