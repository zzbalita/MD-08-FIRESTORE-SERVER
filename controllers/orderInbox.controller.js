const { prisma } = require('../config/prisma');
const { isUuid } = require('../utils/serialize');
const { STATUS_LABELS } = require('../config/orderStatuses');

async function authorized(user, customerOnly = false) {
  const { userId: id, role, isGuest } = user;
  if (isGuest || !isUuid(id)) return false;
  if (role === 'staff' || role === 'admin') {
    if (customerOnly) return false;
    if (role === 'admin') return !!await prisma.admin.findUnique({ where: { id }, select: { id: true } });
    const staff = await prisma.staff.findUnique({ where: { id }, select: { status: true } });
    return staff?.status === 'active';
  }
  const account = await prisma.user.findUnique({
    where: { id }, select: { passwordSet: true, isAccountLocked: true },
  });
  return account?.passwordSet && !account.isAccountLocked;
}

const denied = res => res.status(403).json({ message: 'Vui lòng đăng nhập bằng mật khẩu để xem thông báo.' });

exports.requireCustomerPassword = async (req, res, next) => {
  try {
    if (!await authorized(req.user, true)) return denied(res);
    next();
  } catch (error) { next(error); }
};

function scope({ role, userId }) {
  if (role === 'admin' || role === 'staff') {
    const where = { OR: [{ paymentMethod: 'cash' }, { payments: { some: { status: 'completed' } } }] };
    if (role === 'staff') where.AND = [{ OR: [{ handledById: null }, { handledById: userId }] }];
    return { incoming: true, where, unread: { reads: { none: { readerId: userId } } } };
  }
  return { incoming: false, where: { userId, type: 'order', orderId: { not: null } }, unread: { read: false } };
}

exports.list = async (req, res, next) => {
  try {
    if (!await authorized(req.user)) return denied(res);
    const { incoming, where, unread } = scope(req.user);
    const readerId = req.user.userId;
    const source = incoming ? prisma.order : prisma.notification;
    const page = Number(req.query.page || 1);
    if (!Number.isInteger(page) || page < 1 || page > 100000) return res.sendStatus(400);
    const select = incoming
      ? { id: true, createdAt: true, status: true, reads: { where: { readerId }, select: { readerId: true } } }
      : { id: true, createdAt: true, orderId: true, title: true, message: true, read: true };
    const [count, rows] = await Promise.all([
      source.count({ where: { ...where, ...unread } }),
      source.findMany({ where, select, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * 20, take: 21 }),
    ]);
    const items = rows.slice(0, 20).map(row => incoming ? {
      id: row.id, orderId: row.id, createdAt: row.createdAt, read: row.reads.length > 0,
      title: 'Đơn hàng #' + row.id.slice(-6).toUpperCase(), message: STATUS_LABELS[row.status] || row.status,
    } : row);
    res.set('Cache-Control', 'private, no-store').json({ items, unread: count, hasMore: rows.length > 20 });
  } catch (error) { next(error); }
};

exports.setRead = async (req, res, next) => {
  try {
    if (!await authorized(req.user)) return denied(res);
    const { id } = req.params;
    const read = req.body?.read;
    if (!isUuid(id) || typeof read !== 'boolean') return res.sendStatus(400);
    const { incoming, where } = scope(req.user);
    if (incoming) {
      const order = await prisma.order.findFirst({ where: { ...where, id }, select: { id: true } });
      if (!order) return res.sendStatus(404);
      const key = { orderId: id, readerId: req.user.userId };
      if (read) await prisma.orderRead.createMany({ data: [key], skipDuplicates: true });
      else await prisma.orderRead.deleteMany({ where: key });
    } else {
      const result = await prisma.notification.updateMany({ where: { ...where, id }, data: { read } });
      if (!result.count) return res.sendStatus(404);
    }
    res.json({ id, read });
  } catch (error) { next(error); }
};
