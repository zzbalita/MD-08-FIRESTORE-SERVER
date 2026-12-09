const { prisma } = require("../config/prisma");

class StockError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

async function syncProductTotals(tx, productId) {
  const remaining = await tx.productVariation.aggregate({
    where: { productId },
    _sum: { quantity: true },
  });
  const totalQty = remaining._sum.quantity || 0;

  const product = await tx.product.findUnique({
    where: { id: productId },
    select: { status: true },
  });
  if (!product) return;

  const status =
    product.status === "discontinued"
      ? "discontinued"
      : totalQty <= 0
        ? "out_of_stock"
        : "on_sale";

  await tx.product.update({
    where: { id: productId },
    data: { quantity: totalQty, status },
  });
}

/**
 * Atomically decrements variation stock if and only if quantity >= qty.
 * Prevents overselling when multiple users add/buy the last items simultaneously.
 */
async function reserveStock(tx, productId, packageName, qty, label) {
  if (!productId || !packageName || qty <= 0) return;

  const updated = await tx.productVariation.updateMany({
    where: {
      productId,
      packageName,
      quantity: { gte: qty },
    },
    data: {
      quantity: { decrement: qty },
    },
  });

  if (updated.count === 0) {
    throw new StockError(
      400,
      `Sản phẩm ${label || ""} (${packageName}) không đủ hàng trong kho.`
    );
  }

  await syncProductTotals(tx, productId);
}

/**
 * Restores previously reserved stock back to the variation and product totals.
 */
async function releaseStock(tx, productId, packageName, qty) {
  if (!productId || !packageName || qty <= 0) return;

  const updated = await tx.productVariation.updateMany({
    where: { productId, packageName },
    data: { quantity: { increment: qty } },
  });

  if (updated.count > 0) {
    await syncProductTotals(tx, productId);
  }
}

/**
 * Releases stock held in abandoned carts older than ttlMinutes.
 */
async function releaseExpiredCartItems(ttlMinutes = 15) {
  const cutoff = new Date(Date.now() - ttlMinutes * 60 * 1000);
  const expired = await prisma.cartItem.findMany({
    where: { updatedAt: { lt: cutoff } },
    take: 100,
  });
  if (expired.length === 0) return 0;

  let released = 0;
  for (const item of expired) {
    await prisma.$transaction(async (tx) => {
      const deleted = await tx.cartItem.deleteMany({
        where: { id: item.id, updatedAt: { lt: cutoff } },
      });
      if (deleted.count > 0) {
        await releaseStock(tx, item.productId, item.packageName, item.quantity);
        released += 1;
      }
    });
  }
  return released;
}

module.exports = {
  StockError,
  syncProductTotals,
  reserveStock,
  releaseStock,
  releaseExpiredCartItems,
};
