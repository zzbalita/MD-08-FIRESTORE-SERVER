const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');

// Inject an isolated client before loading controllers. Never write to a real store.
const prisma = { order: {}, staff: {} };
globalThis.prisma = prisma;
const notifications = require('../controllers/notification.controller');
notifications.createAndSendNotification = async () => {};
const { getAllOrders, getOrderById, updateOrderStatus } = require('../controllers/order.controller');
const { getStaffRevenue } = require('../controllers/statistics.controller');

const a = randomUUID();
const b = randomUUID();
const id = randomUUID();
const staff = userId => ({ userId, role: 'staff' });
async function call(handler, req) {
  const res = {
    code: 200,
    status(code) { this.code = code; return this; },
    json(body) { this.body = body; },
  };
  await handler({ params: { id }, query: {}, ...req }, res);
  return res;
}

test('staff can pick up unassigned orders but cannot see or update another handler’s orders', async () => {
  const orders = [{ id, handledById: a }, { id: randomUUID(), handledById: b },
    { id: randomUUID(), handledById: null }];
  prisma.order.findMany = async ({ where }) =>
    orders.filter(o => where.OR.some(filter => filter.handledById === o.handledById));
  prisma.order.findUnique = async () => orders[0];
  const list = await call(getAllOrders, { user: staff(b), query: { handledById: a } });
  assert.deepEqual(list.body.map(order => order.handledById), [b, null]);
  assert.equal((await call(getOrderById, { user: staff(b) })).code, 403);
  assert.equal((await call(updateOrderStatus, { user: staff(b), body: { status: 'delivered' } })).code, 403);
});

test('only one concurrent claim counts sales and the employee keeps credit on admin delivery', async () => {
  const order = { id, handledById: null, status: 'pending', items: [{ productId: randomUUID(), quantity: 2 }] };
  let sold = 0;
  prisma.order.findUnique = async () => ({ ...order });
  prisma.staff.findUnique = async ({ where }) => ({ id: where.id, name: 'An' });
  prisma.$transaction = async fn => fn({
    order: {
      updateMany: async ({ where, data }) => {
        if (!Object.entries(where).every(([key, value]) => order[key] === value)) return { count: 0 };
        Object.assign(order, data);
        return { count: 1 };
      },
      findUniqueOrThrow: async () => ({ ...order }),
    },
    product: { update: async ({ data }) => { sold += data.sold.increment; } },
  });
  const claims = await Promise.all([a, b].map(userId =>
    call(updateOrderStatus, { user: staff(userId), body: { status: 'confirmed' } })));
  assert.deepEqual(claims.map(r => r.code).sort(), [200, 409]);
  assert.equal(sold, 2);
  const owner = [a, b][claims.findIndex(r => r.code === 200)];
  assert.equal(order.handledById, owner);
  assert.equal(order.deliveredAt, undefined);
  const delivery = await call(updateOrderStatus, {
    user: { userId: randomUUID(), role: 'admin' }, body: { status: 'delivered' },
  });
  assert.equal(delivery.code, 200);
  assert.ok(order.deliveredAt instanceof Date);
  assert.equal(delivery.body.order.handled_by.id, owner);
  assert.equal(delivery.body.order.handled_by.role, 'staff');
  assert.equal(sold, 2);
});

test('report separates identical names by account, counts all handled orders and sums only deliveries', async () => {
  const inactive = randomUUID();
  const idle = randomUUID();
  prisma.staff.findMany = async () => [a, b, idle].map(id => ({ id, name: 'An' }));
  const group = (handledById, count, amount) => ({
    handledById, _count: { _all: count }, _sum: { totalAmount: amount },
    _max: { handledByName: 'An', handledByCode: 'NV' },
  });
  const queries = [];
  prisma.order.groupBy = async args => {
    queries.push(args);
    // The inactive employee delivered an order created before this month.
    return args.where.status === 'delivered'
      ? [group(a, 2, 400000), group(b, 1, 150000), group(inactive, 1, 80000)]
      : [group(a, 3), group(b, 1)];
  };
  const result = await call(getStaffRevenue, { query: { from: '2026-12-01', to: '2026-12-31' } });
  assert.equal(result.code, 200);
  for (const query of queries) {
    assert.deepEqual(query.by, ['handledById']);
    assert.equal(query.where.handledByRole, 'staff');
    assert.deepEqual(query.where.handledById, { not: null });
  }
  const range = { gte: new Date('2026-11-30T17:00:00Z'), lt: new Date('2026-12-31T17:00:00Z') };
  const [handled, delivered] = queries;
  assert.deepEqual(handled.where.createdAt, range);
  assert.equal(delivered.where.createdAt, undefined);
  assert.deepEqual(delivered.where.OR, [
    { deliveredAt: range }, { deliveredAt: null, updatedAt: range },
  ]);
  assert.deepEqual(result.body.staff.map(r => [r.id, r.handled, r.delivered, r.revenue]), [
    [a, 3, 2, 400000], [b, 1, 1, 150000], [inactive, 0, 1, 80000], [idle, 0, 0, 0],
  ]);
});

test('rejects invalid or reversed dates', async () => {
  for (const query of [{ from: '2026-02-30' }, { from: '2026-12-31', to: '2026-12-01' }]) {
    assert.equal((await call(getStaffRevenue, { query })).code, 400);
  }
});
