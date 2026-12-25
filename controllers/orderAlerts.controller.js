const { prisma } = require('../config/prisma');
const { isUuid } = require('../utils/serialize');

// Only return IDs for links. Customer names, phone numbers and addresses stay out of alerts.
exports.orderAlerts = async (req, res, next) => {
  const { role, userId, isGuest, guestSince } = req.user;
  if (!isUuid(userId)) return res.sendStatus(403);
  const incoming = !isGuest && (role === 'admin' || role === 'staff');
  try {
    const where = incoming ? {
      status: 'pending',
      OR: [{ paymentMethod: 'cash' }, { payments: { some: { status: 'completed' } } }],
    } : {
      userId, status: 'delivered',
      deliveredAt: { gte: new Date(Date.now() - 86400000) },
    };
    if (incoming && role === 'staff') {
      const staff = await prisma.staff.findUnique({ where: { id: userId }, select: { status: true } });
      if (staff?.status !== 'active') return res.sendStatus(403);
      where.handledById = null;
    }
    if (isGuest) where.createdAt = { gte: guestSince };
    const orders = await prisma.order.findMany({
      where, select: { id: true }, take: 50,
      orderBy: [incoming ? { createdAt: 'desc' } : { deliveredAt: 'desc' }, { id: 'desc' }],
    });
    res.set('Cache-Control', 'private, no-store').json({
      kind: incoming ? 'incoming' : 'delivered', userId, ids: orders.map(order => order.id),
    });
  } catch (error) { next(error); }
};
