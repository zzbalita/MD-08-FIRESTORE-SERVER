const { packagePrice } = require('../utils/packagePrice');
// controllers/statistics.controller.js — Prisma
const { prisma } = require('../config/prisma');
const {
  numberish,
  productStatusLabel,
  toProductStatus,
} = require('../utils/serialize');

function productStock(product) {
  if (product.variations && product.variations.length > 0) {
    return product.variations.reduce((sum, v) => sum + (Number(v.quantity) || 0), 0);
  }
  return Number(product.quantity) || 0;
}

function stockValue(product) {
  if (!product.variations?.length) return productStock(product) * numberish(product.price);
  return product.variations.reduce((sum, v) =>
    sum + v.quantity * packagePrice(product.price, v.packageName), 0);
}

function productImageUrl(product) {
  if (product.images && product.images.length > 0) {
    const first = product.images[0];
    return typeof first === 'string' ? first : first.url;
  }
  return product.image || null;
}

exports.getProductStatistics = async (req, res) => {
  try {
    const {
      sortBy = 'sold',
      order = 'desc',
      status,
      from,
      to,
      limit = 10,
      lowStockThreshold = 15,
    } = req.query;

    const activeWhere = { isDeleted: false };

    const totalProducts = await prisma.product.count({ where: activeWhere });

    const activeProducts = await prisma.product.findMany({
      where: activeWhere,
      include: { variations: true, images: { orderBy: { sortOrder: 'asc' }, take: 1 } },
    });

    let totalStock = 0;
    const threshold = parseInt(lowStockThreshold) || 15;
    let lowStockCount = 0;

    for (const product of activeProducts) {
      const qty = productStock(product);
      totalStock += qty;
      if (qty > 0 && qty < threshold) lowStockCount += 1;
    }

    const outOfStockCount = await prisma.product.count({
      where: { ...activeWhere, status: 'out_of_stock' },
    });

    const orderWhere = { status: 'delivered', ...deliveryDates(from, to) };

    const deliveredOrders = await prisma.order.findMany({
      where: orderWhere,
      include: { items: true },
    });

    const salesMap = new Map();
    for (const ord of deliveredOrders) {
      for (const item of ord.items) {
        const pid = item.productId;
        if (!pid) continue;
        const prev = salesMap.get(pid) || { totalSold: 0, totalRevenue: 0 };
        prev.totalSold += item.quantity || 0;
        prev.totalRevenue += (item.quantity || 0) * numberish(item.price);
        salesMap.set(pid, prev);
      }
    }

    const productWhere = { isDeleted: false };
    if (status) {
      productWhere.status = toProductStatus(status);
    }

    const allProducts = status
      ? await prisma.product.findMany({
          where: productWhere,
          include: { variations: true, images: { orderBy: { sortOrder: 'asc' }, take: 1 } },
        })
      : activeProducts;

    const topProducts = allProducts.map((product) => {
      const stock = productStock(product);
      const sales = salesMap.get(product.id) || { totalSold: 0, totalRevenue: 0 };
      return {
        _id: product.id,
        id: product.id,
        name: product.name,
        image: productImageUrl(product),
        category: product.categoryName,
        status: productStatusLabel(product.status),
        stock,
        totalSold: sales.totalSold,
        totalRevenue: sales.totalRevenue,
      };
    });

    const sortOrder = order === 'asc' ? 1 : -1;
    topProducts.sort((a, b) => {
      let aVal;
      let bVal;
      switch (sortBy) {
        case 'sold':
          aVal = a.totalSold;
          bVal = b.totalSold;
          break;
        case 'revenue':
          aVal = a.totalRevenue;
          bVal = b.totalRevenue;
          break;
        case 'stock':
          aVal = a.stock;
          bVal = b.stock;
          break;
        case 'name':
          aVal = (a.name || '').toLowerCase();
          bVal = (b.name || '').toLowerCase();
          break;
        default:
          aVal = a.totalSold;
          bVal = b.totalSold;
      }
      if (aVal < bVal) return -1 * sortOrder;
      if (aVal > bVal) return 1 * sortOrder;
      return 0;
    });

    const limitedProducts = topProducts.slice(0, parseInt(limit));

    res.json({
      summary: {
        totalProducts,
        totalStock,
        lowStockCount,
        outOfStockCount,
      },
      topProducts: limitedProducts,
    });
  } catch (err) {
    console.error('Lỗi khi thống kê sản phẩm:', err);
    res.status(500).json({ message: 'Không thể thống kê sản phẩm.' });
  }
};

// Shop operates in Vietnam (UTC+7). Day boundaries and buckets must use this
// timezone, not the server's (Fly.io runs in UTC).
const VN_TZ = 'Asia/Ho_Chi_Minh';
const VN_OFFSET = '+07:00';
const vnDateFormatter = new Intl.DateTimeFormat('en-CA', { timeZone: VN_TZ, year: 'numeric', month: '2-digit', day: '2-digit' });

const isYmd = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
const vnDayStart = (ymd) => new Date(`${ymd}T00:00:00${VN_OFFSET}`);
const vnDayKey = (date) => vnDateFormatter.format(new Date(date)); // YYYY-MM-DD in VN time
const vnToday = () => vnDayKey(new Date());

function enumerateDays(fromYmd, toYmd, maxDays = 366) {
  const out = [];
  const cur = new Date(`${fromYmd}T00:00:00Z`);
  const end = new Date(`${toYmd}T00:00:00Z`);
  while (cur <= end && out.length < maxDays) {
    out.push(cur.toISOString().slice(0, 10));
    cur.setUTCDate(cur.getUTCDate() + 1);
  }
  return out;
}

function dayRange(from, to) {
  const range = {};
  if (isYmd(from)) range.gte = vnDayStart(from);
  if (isYmd(to)) range.lt = new Date(vnDayStart(to).getTime() + 86400000);
  return range;
}

// Delivery is terminal. Legacy orders use their last update as an estimate.
function deliveryDates(from, to) {
  const range = dayRange(from, to);
  return Object.keys(range).length ? {
    OR: [{ deliveredAt: range }, { deliveredAt: null, updatedAt: range }],
  } : {};
}

exports.getStaffRevenue = async (req, res) => {
  const { from, to } = req.query;
  const invalid = [from, to].some(day => day !== undefined && day !== '' &&
    (!isYmd(day) || !Number.isFinite(+vnDayStart(day)) || vnDayKey(vnDayStart(day)) !== day));
  if (invalid || (from && to && from > to)) {
    return res.status(400).json({ message: 'Khoảng ngày không hợp lệ.' });
  }

  try {
    const range = dayRange(from, to);
    const byStaff = {
      by: ['handledById'],
      _count: { _all: true },
      _max: { handledByCode: true, handledByName: true },
    };
    const assigned = { handledByRole: 'staff', handledById: { not: null } };
    const [staff, handled, delivered] = await Promise.all([
      prisma.staff.findMany({
        where: { status: 'active' },
        select: { id: true, name: true, staffCode: true },
      }),
      prisma.order.groupBy({
        ...byStaff,
        where: { ...assigned, createdAt: range },
      }),
      prisma.order.groupBy({
        ...byStaff,
        where: { ...assigned, status: 'delivered', ...deliveryDates(from, to) },
        _sum: { totalAmount: true },
      }),
    ]);

    // Preserve historical orders even if the account is disabled or removed.
    const rows = new Map();
    function addRow(id, name, code) {
      const row = { id, name, code, handled: 0, delivered: 0, revenue: 0 };
      rows.set(id, row);
      return row;
    }
    for (const person of staff) addRow(person.id, person.name, person.staffCode);
    function rowFor({ handledById: id, _max }) {
      return rows.get(id) || addRow(id, _max.handledByName, _max.handledByCode);
    }
    for (const group of handled) rowFor(group).handled = group._count._all;
    for (const group of delivered) {
      const row = rowFor(group);
      row.delivered = group._count._all;
      row.revenue = numberish(group._sum.totalAmount) || 0;
    }
    res.json({ staff: [...rows.values()].sort((a, b) =>
      b.revenue - a.revenue || b.handled - a.handled ||
      (a.name || '').localeCompare(b.name || '', 'vi') || a.id.localeCompare(b.id)
    ) });
  } catch (err) {
    console.error('Lỗi thống kê doanh thu theo nhân viên:', err);
    res.status(500).json({ message: 'Không thể tải doanh thu theo nhân viên.' });
  }
};

exports.getOrderStatistics = async (req, res) => {
  try {
    const { from, to, limit = 5, groupBy = 'day' } = req.query;

    const dateFilter = { createdAt: dayRange(from, to) };
    const deliveredFilter = { status: 'delivered', ...deliveryDates(from, to) };

    const [totalOrders, pendingOrders, confirmedOrders, deliveredOrders] = await Promise.all([
      prisma.order.count({ where: dateFilter }),
      prisma.order.count({ where: { ...dateFilter, status: 'pending' } }),
      prisma.order.count({ where: { ...dateFilter, status: 'confirmed' } }),
      prisma.order.count({ where: deliveredFilter }),
    ]);

    const trendOrders = await prisma.order.findMany({
      where: deliveredFilter,
      select: { deliveredAt: true, updatedAt: true, totalAmount: true },
    });
    const totalRevenue = trendOrders.reduce((n, order) => n + numberish(order.totalAmount), 0);
    const today = vnToday();
    const todaySales = await prisma.order.aggregate({
      where: { status: 'delivered', ...deliveryDates(today, today) },
      _sum: { totalAmount: true },
    });
    const todayRevenue = numberish(todaySales._sum.totalAmount) || 0;

    // Top customers via groupBy
    const customerGroups = await prisma.order.groupBy({
      by: ['userId'],
      where: deliveredFilter,
      _sum: { totalAmount: true },
      _count: { id: true },
      orderBy: { _sum: { totalAmount: 'desc' } },
      take: parseInt(limit),
    });

    const userIds = customerGroups.map((g) => g.userId);
    const users = await prisma.user.findMany({
      where: { id: { in: userIds } },
      select: { id: true, fullName: true, phoneNumber: true },
    });
    const userMap = new Map(users.map((u) => [u.id, u]));

    const topCustomers = customerGroups.map((g) => {
      const user = userMap.get(g.userId);
      return {
        _id: g.userId,
        id: g.userId,
        totalSpent: numberish(g._sum.totalAmount) || 0,
        totalOrders: g._count.id,
        name: user?.fullName || null,
        phone_number: user?.phoneNumber || null,
      };
    });

    let targetYear = Number(vnToday().slice(0, 4));
    if (isYmd(from)) targetYear = Number(from.slice(0, 4));
    else if (isYmd(to)) targetYear = Number(to.slice(0, 4));

    const bucketKey = (date) => {
      const ymd = vnDayKey(date);
      return groupBy === 'month' ? ymd.slice(0, 7) : ymd;
    };

    const buckets = new Map();
    for (const order of trendOrders) {
      const key = bucketKey(order.deliveredAt || order.updatedAt);
      const prev = buckets.get(key) || { orders: 0, revenue: 0 };
      prev.orders += 1;
      prev.revenue += numberish(order.totalAmount) || 0;
      buckets.set(key, prev);
    }

    let trend = [];
    if (groupBy === 'month') {
      for (let month = 1; month <= 12; month++) {
        const monthStr = `${targetYear}-${String(month).padStart(2, '0')}`;
        const monthData = buckets.get(monthStr);
        if (monthData) {
          trend.push({
            date: monthStr,
            orders: monthData.orders,
            revenue: monthData.revenue,
          });
        } else {
          trend.push({ date: monthStr, orders: 0, revenue: 0 });
        }
      }
    } else {
      // With a full date range, show every day (zero-filled) so gaps are visible.
      // When no range is given, cap the daily chart to the last 30 days so old
      // far-past orders don't stretch the chart into a flat line.
      let rangeFrom = isYmd(from) ? from : null;
      let rangeTo = isYmd(to) ? to : null;
      if (!rangeFrom && !rangeTo) {
        rangeTo = vnToday();
        const d = new Date(`${rangeTo}T00:00:00Z`);
        d.setUTCDate(d.getUTCDate() - 29);
        rangeFrom = d.toISOString().slice(0, 10);
      }
      const keys = rangeFrom && rangeTo
        ? enumerateDays(rangeFrom, rangeTo)
        : [...buckets.keys()].sort();
      trend = keys.map((key) => {
        const item = buckets.get(key) || { orders: 0, revenue: 0 };
        return {
          date: key,
          orders: item.orders,
          revenue: item.revenue,
        };
      });
    }

    res.json({
      summary: {
        totalOrders,
        pendingOrders,
        confirmedOrders,
        deliveredOrders,
        totalRevenue,
        todayRevenue,
      },
      topCustomers,
      trend,
    });
  } catch (err) {
    console.error('Lỗi thống kê đơn hàng:', err);
    res.status(500).json({ message: 'Không thể thống kê đơn hàng.' });
  }
};

exports.getInventoryStatistics = async (req, res) => {
  try {
    const { category, origin } = req.query;
    let { minStock, maxStock, minPrice, maxPrice } = req.query;

    minStock = parseInt(minStock);
    maxStock = parseInt(maxStock);
    minPrice = parseInt(minPrice);
    maxPrice = parseInt(maxPrice);

    const matchActive = { isDeleted: false };
    if (category) matchActive.categoryName = category;
    if (origin) matchActive.originName = origin;

    const allProducts = await prisma.product.findMany({
      where: matchActive,
      include: { variations: true, images: { orderBy: { sortOrder: 'asc' }, take: 1 } },
    });

    let totalStock = 0;
    let totalValueSell = 0;

    allProducts.forEach((product) => {
      const totalQty = productStock(product);
      totalStock += totalQty;
      totalValueSell += stockValue(product);
    });

    const overview = {
      totalStock,
      totalValueSell,
    };

    let products = [];
    if (category) {
      products = allProducts
        .map((product) => {
          const stock = productStock(product);
          const price = numberish(product.price) || 0;
          return {
            _id: product.id,
            id: product.id,
            name: product.name,
            price,
            origin: product.originName,
            image: productImageUrl(product),
            totalStock: stock,
            inventoryValueSell: stockValue(product),
          };
        })
        .filter((p) => {
          if (!isNaN(minStock) && p.totalStock < minStock) return false;
          if (!isNaN(maxStock) && p.totalStock > maxStock) return false;
          if (!isNaN(minPrice) && p.price < minPrice) return false;
          if (!isNaN(maxPrice) && p.price > maxPrice) return false;
          return true;
        })
        .sort((a, b) => b.inventoryValueSell - a.inventoryValueSell);
    }

    let stockByCategory = [];
    if (!category) {
      const activeCategories = await prisma.category.findMany({
        where: { status: 'visible' },
      });
      const activeCategoryNames = new Set(activeCategories.map((c) => c.name));

      const byCat = new Map();
      for (const product of allProducts) {
        const catName = product.categoryName;
        if (!catName || !activeCategoryNames.has(catName)) continue;
        const qty = productStock(product);
        const prev = byCat.get(catName) || {
          category: catName,
          totalStock: 0,
          totalValueSell: 0,
        };
        prev.totalStock += qty;
        prev.totalValueSell += stockValue(product);
        byCat.set(catName, prev);
      }
      stockByCategory = [...byCat.values()].sort((a, b) =>
        (a.category || '').localeCompare(b.category || '')
      );
    }

    res.json({ overview, products, stockByCategory });
  } catch (err) {
    console.error('Lỗi khi thống kê tồn kho:', err);
    res.status(500).json({ message: 'Lỗi server khi thống kê tồn kho' });
  }
};

exports.getInventoryProductList = async (req, res) => {
  try {
    const allProducts = await prisma.product.findMany({
      where: { isDeleted: false },
      include: { variations: true, images: { orderBy: { sortOrder: 'asc' }, take: 1 } },
    });

    const products = allProducts
      .map((product) => ({
        _id: product.id,
        id: product.id,
        name: product.name,
        category: product.categoryName,
        origin: product.originName,
        price: numberish(product.price),
        image: productImageUrl(product),
        status: productStatusLabel(product.status),
        totalStock: productStock(product),
      }))
      .sort((a, b) => (a.name || '').localeCompare(b.name || ''));

    res.json({ products });
  } catch (err) {
    console.error('Lỗi khi lấy danh sách sản phẩm tồn kho:', err);
    res.status(500).json({ message: 'Lỗi server khi lấy danh sách sản phẩm tồn kho' });
  }
};

exports.getLowStockProducts = async (req, res) => {
  try {
    const { lowStockThreshold = 15 } = req.query;
    const threshold = parseInt(lowStockThreshold);

    const allProducts = await prisma.product.findMany({
      where: { isDeleted: false },
      include: {
        variations: true,
        images: { orderBy: { sortOrder: 'asc' }, take: 1 },
        category: true,
      },
    });

    const lowStockProducts = allProducts
      .map((product) => {
        const totalQty = productStock(product);
        return {
          _id: product.id,
          id: product.id,
          name: product.name,
          category: product.category?.name || product.categoryName,
          origin: product.originName,
          price: numberish(product.price),
          status: productStatusLabel(product.status),
          image: productImageUrl(product),
          totalStock: totalQty,
          variations: (product.variations || []).map((v) => ({
            package: v.packageName,
            quantity: v.quantity,
            _id: v.id,
            id: v.id,
          })),
        };
      })
      .filter((p) => p.totalStock > 0 && p.totalStock < threshold)
      .sort((a, b) => a.totalStock - b.totalStock);

    res.json({ products: lowStockProducts });
  } catch (err) {
    console.error('Lỗi khi lấy danh sách sản phẩm sắp hết hàng:', err);
    res.status(500).json({ message: 'Lỗi server khi lấy danh sách sản phẩm sắp hết hàng' });
  }
};

exports.getOutOfStockProducts = async (req, res) => {
  try {
    const allProducts = await prisma.product.findMany({
      where: { isDeleted: false },
      include: {
        variations: true,
        images: { orderBy: { sortOrder: 'asc' }, take: 1 },
        category: true,
      },
    });

    const outOfStockProducts = allProducts
      .map((product) => {
        const totalQty = productStock(product);
        return {
          _id: product.id,
          id: product.id,
          name: product.name,
          category: product.category?.name || product.categoryName,
          origin: product.originName,
          price: numberish(product.price),
          status: productStatusLabel(product.status),
          image: productImageUrl(product),
          totalStock: totalQty,
          variations: (product.variations || []).map((v) => ({
            package: v.packageName,
            quantity: v.quantity,
            _id: v.id,
            id: v.id,
          })),
          _statusEnum: product.status,
        };
      })
      .filter((p) => p.totalStock <= 0 || p._statusEnum === 'out_of_stock')
      .map(({ _statusEnum, ...rest }) => rest)
      .sort((a, b) => (a.name || '').localeCompare(b.name || ''));

    res.json({ products: outOfStockProducts });
  } catch (err) {
    console.error('Lỗi khi lấy danh sách sản phẩm hết hàng:', err);
    res.status(500).json({ message: 'Lỗi server khi lấy danh sách sản phẩm hết hàng' });
  }
};
