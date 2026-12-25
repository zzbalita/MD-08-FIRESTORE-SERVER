const { packagePrice } = require('./packagePrice');
const { prisma } = require("../config/prisma");
const { isUuid, pickProductId } = require("./serialize");

const SHIPPING_FEE = Number(process.env.SHIPPING_FEE || 20000);
const MAX_QTY_PER_ITEM = 1000;

class PricingError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

/**
 * Builds order items from the database, ignoring any price the client sent.
 * Throws PricingError for invalid items or insufficient stock.
 */
async function priceOrderItems(items) {
  if (!Array.isArray(items) || items.length === 0) {
    throw new PricingError(400, "Danh sách sản phẩm không hợp lệ.");
  }

  const orderItems = [];
  let subtotal = 0;

  for (const item of items) {
    const productId = String(
      pickProductId(item) || item.product_id?._id || item.product_id || ""
    );
    const packageName = item.package || item.packageName;
    const quantity = Number(item.quantity);

    if (!isUuid(productId) || !packageName) {
      throw new PricingError(400, "Mỗi sản phẩm phải có đủ: product_id, package, quantity.");
    }
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > MAX_QTY_PER_ITEM) {
      throw new PricingError(400, "Số lượng sản phẩm không hợp lệ.");
    }

    const product = await prisma.product.findUnique({
      where: { id: productId },
      include: { variations: true },
    });
    if (!product || product.isDeleted || product.status === "discontinued") {
      throw new PricingError(404, "Sản phẩm không còn bán.");
    }

    const variant = product.variations.find((v) => v.packageName === packageName);
    if (!variant || variant.quantity < quantity) {
      throw new PricingError(
        400,
        `Sản phẩm ${product.name} (${packageName}) không đủ hàng. Còn: ${variant?.quantity || 0}`
      );
    }

    const price = packagePrice(product.price, variant.packageName);
    subtotal += price * quantity;
    orderItems.push({
      productId: product.id,
      name: product.name,
      image: product.image,
      packageName,
      quantity,
      price,
    });
  }

  return { orderItems, subtotal, shippingFee: SHIPPING_FEE, total: subtotal + SHIPPING_FEE };
}

module.exports = { priceOrderItems, PricingError, SHIPPING_FEE };
