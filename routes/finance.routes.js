const router = require('express').Router();
const verifyAdmin = require('../middlewares/authAdmin');
const { prisma } = require('../config/prisma');
const { isUuid } = require('../utils/serialize');
const { calculateFinance, entryData, validDay, offsetDay, vnDay } = require('../utils/finance');

router.use(verifyAdmin);

function formatEntry(record) {
  const entry = { ...record, day: record.day.toISOString().slice(0, 10) };
  for (const field of ['amount', 'pricePerKg', 'slaughter', 'transport']) {
    entry[field] = Number(record[field]);
  }
  return entry;
}

router.get('/cost-reference', async (req, res, next) => {
  try {
    const to = vnDay(new Date());
    const from = offsetDay(to, -6);
    const { _sum } = await prisma.financeEntry.aggregate({
      where: { kind: 'batch', day: { gte: new Date(from), lte: new Date(to) }, usableGrams: { gt: 0 } },
      _sum: { amount: true, usableGrams: true },
    });
    const costPerKg = _sum.usableGrams ? Math.round(Number(_sum.amount) * 1000 / _sum.usableGrams) : null;
    res.set('Cache-Control', 'no-store').json({ from, to, costPerKg });
  } catch (error) { next(error); }
});

router.get('/', async (req, res, next) => {
  const { from = '', to = '', period = 'day' } = req.query;
  if ((from && !validDay(from)) || (to && !validDay(to)) || (from && to && from > to) ||
      !['day', 'week', 'month'].includes(period)) {
    return res.status(400).json({ message: 'Khoảng thời gian không hợp lệ.' });
  }
  try {
    const day = {};
    const delivery = {};
    if (from) {
      day.gte = new Date(from);
      delivery.gte = new Date(from + 'T00:00:00+07:00');
    }
    if (to) {
      day.lte = new Date(to);
      delivery.lt = new Date(offsetDay(to, 1) + 'T00:00:00+07:00');
    }
    // Read just one prior closing value for opening inventory.
    const where = from ? { OR: [{ day }, { day: new Date(offsetDay(from, -1)), kind: 'closing' }] } : { day };
    const [records, orders] = await prisma.$transaction([
      prisma.financeEntry.findMany({
        where,
        orderBy: [{ day: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
      }),
      prisma.order.findMany({
        where: { status: 'delivered', ...(from || to ? { OR: [
          { deliveredAt: delivery }, { deliveredAt: null, updatedAt: delivery },
        ] } : {}) },
        select: { deliveredAt: true, updatedAt: true, totalAmount: true },
      }),
    ], { isolationLevel: 'RepeatableRead' });
    const entries = records.map(formatEntry);
    const report = calculateFinance(entries, orders, { from, to, period });
    res.set('Cache-Control', 'no-store').json({ ...report,
      entries: entries.filter(e => e.day >= from).reverse() });
  } catch (error) { next(error); }
});

async function save(req, res, next) {
  let data;
  try {
    data = entryData(req.body || {});
  } catch (error) {
    return res.status(400).json({ message: error.message });
  }
  const { id } = req.params;
  try {
    const saved = id
      ? await prisma.financeEntry.update({ where: { id, kind: data.kind }, data })
      : await prisma.financeEntry.create({ data });
    res.status(id ? 200 : 201).json(formatEntry(saved));
  } catch (error) { next(error); }
}

router.param('id', (req, res, next, id) => {
  if (!isUuid(id)) return res.status(400).json({ message: 'Mã không hợp lệ.' });
  next();
});
router.post('/', save);
router.put('/:id', save);
router.delete('/:id', async (req, res, next) => {
  try {
    await prisma.financeEntry.delete({ where: { id: req.params.id } });
    res.sendStatus(204);
  } catch (error) { next(error); }
});
router.use((err, req, res, next) => {
  if (err.code === 'P2002') return res.status(409).json({ message: 'Ngày này đã có tồn cuối ngày. Hãy sửa bản ghi hiện có.' });
  if (err.code === 'P2025') return res.status(404).json({ message: 'Không tìm thấy bản ghi.' });
  console.error('Finance request failed', err.code);
  res.status(500).json({ message: 'Không thể cập nhật hoặc tải dữ liệu tài chính.' });
});

module.exports = router;
