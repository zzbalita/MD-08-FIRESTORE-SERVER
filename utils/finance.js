const zone = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' });
const vnDay = date => zone.format(date);
const kinds = ['batch', 'tax', 'labor', 'operating', 'closing'];

function validDay(day) {
  return typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day) &&
    Number.isFinite(Date.parse(day)) && new Date(day).toISOString().slice(0, 10) === day;
}

function entryData(input) {
  const { kind, day, note = '' } = input;
  if (!kinds.includes(kind)) throw new Error('Loại ghi nhận không hợp lệ.');
  if (!validDay(day) || day > vnDay(new Date())) throw new Error('Chọn ngày hợp lệ, không sau hôm nay.');
  if (typeof note !== 'string' || note.trim().length > 250 ||
      (!note.trim() && kind !== 'batch' && kind !== 'closing')) {
    throw new Error('Nhập nội dung từ 1 đến 250 ký tự.');
  }
  function integer(key, min = 0, max = 1e12) {
    const n = input[key] ?? 0;
    if (!Number.isSafeInteger(n) || n < min || n > max) {
      throw new Error('Kiểm tra số lượng heo, số tiền và khối lượng.');
    }
    return n;
  }
  const data = { kind, day: new Date(day), note: note.trim(), amount: 0,
    pigCount: 0, liveGrams: 0, pricePerKg: 0, slaughter: 0, transport: 0 };
  if (kind === 'batch') {
    data.pigCount = integer('pigCount', 1, 10000);
    data.liveGrams = integer('liveGrams', 1, 10000000);
    data.usableGrams = input.usableGrams == null ? null : integer('usableGrams', 1, data.liveGrams);
    data.pricePerKg = integer('pricePerKg', 1, 10000000);
    data.slaughter = integer('slaughter');
    data.transport = integer('transport');
    data.amount = Math.round(data.liveGrams * data.pricePerKg / 1000) + data.slaughter + data.transport;
    if (!data.amount) throw new Error('Tổng chi phí phải lớn hơn 0.');
  } else {
    data.amount = integer('amount', 1);
  }
  return data;
}

function offsetDay(day, n) {
  const d = new Date(day);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function periodKey(day, period) {
  if (period === 'month') return day.slice(0, 7);
  if (period !== 'week') return day;
  return offsetDay(day, -((new Date(day).getUTCDay() + 6) % 7));
}

function totals() {
  return { revenue: 0, orders: 0, tax: 0, labor: 0, operating: 0, purchased: 0,
    pigCount: 0, liveGrams: 0, opening: 0, closing: 0 };
}

function calculateFinance(entries, orders, { from = '', to = '', period = 'day' } = {}) {
  const end = to && to < vnDay(new Date()) ? to : vnDay(new Date());
  const days = new Map();
  function dayRow(day) {
    if (!days.has(day)) days.set(day, totals());
    return days.get(day);
  }
  for (const entry of entries) {
    const row = dayRow(entry.day);
    if (entry.kind === 'batch') {
      row.purchased += entry.amount;
      row.pigCount += entry.pigCount;
      row.liveGrams += entry.liveGrams;
    } else if (entry.kind === 'closing') {
      row.closing = entry.amount;
      dayRow(offsetDay(entry.day, 1)).opening = entry.amount;
    } else {
      row[entry.kind] += entry.amount;
    }
  }
  for (const order of orders) {
    const row = dayRow(vnDay(order.deliveredAt || order.updatedAt));
    row.orders++;
    row.revenue += Number(order.totalAmount);
  }
  const summary = totals();
  const periods = new Map();
  const issues = [];
  const additive = ['revenue', 'orders', 'purchased', 'pigCount', 'liveGrams', 'labor', 'tax', 'operating'];
  for (const day of [...days.keys()].sort()) {
    if (day < from || day > end) continue;
    const row = days.get(day);
    const key = periodKey(day, period);
    if (!periods.size) summary.opening = row.opening;
    if (!periods.has(key)) periods.set(key, { ...totals(), key, opening: row.opening });
    const bucket = periods.get(key);
    for (const field of additive) {
      summary[field] += row[field];
      bucket[field] += row[field];
    }
    // Only the first opening and final closing belong in a period's cost.
    summary.closing = bucket.closing = row.closing;
    const available = row.opening + row.purchased;
    if (row.closing > available || (row.orders && !available)) {
      bucket.incomplete = summary.incomplete = true;
      issues.push({ day, reason: row.closing > available ? 'closing' : 'purchase' });
    }
  }
  function finish(row) {
    const expenses = row.tax + row.labor + row.operating;
    const balance = row.revenue - row.purchased - expenses;
    const cost = row.opening + row.purchased - row.closing;
    return { ...row, expenses, balance, cost: row.incomplete ? null : cost,
      profit: row.incomplete ? null : row.revenue - cost - expenses };
  }
  return { summary: finish(summary), periods: [...periods.values()].map(finish).reverse(), issues };
}

module.exports = { calculateFinance, entryData, validDay, offsetDay, vnDay };
