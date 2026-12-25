const { packagePrice } = require('../utils/packagePrice');
const { prisma } = require("../config/prisma");
const {
  serializeCart,
  isUuid,
  pickProductId,
} = require("../utils/serialize");

const CART_INCLUDE = {
  items: {
    include: {
      product: {
        include: {
          images: { orderBy: { sortOrder: "asc" } },
          variations: true,
          descriptionValues: true,
        },
      },
    },
    orderBy: { createdAt: "asc" },
  },
};

// Carts belong to registered users only; a client-supplied guestId would let
// anyone read or edit another user's cart by UUID.
const getUserIdOrGuestId = (req) => req.user?.userId || null;

async function getOrCreateCart(userId) {
  let cart = await prisma.cart.findUnique({
    where: { userId },
    include: CART_INCLUDE,
  });
  if (!cart) {
    cart = await prisma.cart.create({
      data: { userId },
      include: CART_INCLUDE,
    });
  }
  return cart;
}

async function reloadCart(cartId) {
  return prisma.cart.findUnique({
    where: { id: cartId },
    include: CART_INCLUDE,
  });
}

// Lấy giỏ hàng của user
exports.getCart = async (req, res) => {
  try {
    const userId = getUserIdOrGuestId(req);

    if (!userId || !isUuid(userId)) {
      return res.status(200).json({ items: [] });
    }

    const cart = await getOrCreateCart(userId);
    res.status(200).json(serializeCart(cart));
  } catch (error) {
    console.error("Lỗi khi lấy giỏ hàng:", error);
    res.status(500).json({ message: "Không thể lấy giỏ hàng." });
  }
};

// Thêm sản phẩm vào giỏ hàng
exports.addToCart = async (req, res) => {
  try {
    const userId = getUserIdOrGuestId(req);
    const { image, package: packageName } = req.body;
    const quantity = Number(req.body.quantity);
    const product_id = pickProductId(req.body) || req.body.product_id;

    if (!userId || !isUuid(userId)) {
      return res.status(401).json({
        message: "Vui lòng đăng nhập để thêm sản phẩm.",
      });
    }

    if (!product_id || !packageName || !Number.isInteger(quantity) || quantity < 1 || quantity > 1000) {
      return res.status(400).json({
        message: "Thiếu thông tin sản phẩm: product_id, package, quantity.",
      });
    }

    if (!isUuid(product_id)) {
      return res.status(400).json({ message: "ID sản phẩm không hợp lệ." });
    }

    const product = await prisma.product.findUnique({
      where: { id: product_id },
      include: { variations: true },
    });
    if (!product || product.isDeleted) {
      return res.status(404).json({ message: "Không tìm thấy sản phẩm." });
    }
    const name = product.name;

    const variant = product.variations.find(
      (v) => v.packageName === packageName
    );
    if (!variant || variant.quantity < quantity) {
      return res.status(400).json({
        message: `Sản phẩm ${name} (${packageName}) không đủ hàng trong kho.`,
      });
    }

    const cart = await getOrCreateCart(userId);

    const existing = await prisma.cartItem.findUnique({
      where: {
        cartId_productId_packageName: {
          cartId: cart.id,
          productId: product_id,
          packageName,
        },
      },
    });

    if (existing) {
      const nextQty = existing.quantity + Number(quantity);
      if (variant.quantity < nextQty) {
        return res.status(400).json({
          message: `Sản phẩm ${name} (${packageName}) chỉ còn ${variant.quantity} trong kho.`,
        });
      }
      await prisma.cartItem.update({
        where: { id: existing.id },
        data: { quantity: nextQty },
      });
    } else {
      await prisma.cartItem.create({
        data: {
          cartId: cart.id,
          productId: product_id,
          name,
          image: image || product.image,
          packageName,
          quantity: Number(quantity),
          price: packagePrice(product.price, packageName),
        },
      });
    }

    const updated = await reloadCart(cart.id);
    res.status(200).json({
      message: "Đã thêm sản phẩm vào giỏ hàng.",
      cart: serializeCart(updated),
    });
  } catch (error) {
    console.error("Lỗi khi thêm vào giỏ hàng:", error);
    res.status(500).json({ message: "Không thể thêm sản phẩm vào giỏ hàng." });
  }
};

// Cập nhật số lượng sản phẩm trong giỏ
exports.updateCartItem = async (req, res) => {
  try {
    const userId = getUserIdOrGuestId(req);
    const { itemId } = req.params;
    const { quantity } = req.body;

    if (!userId || !isUuid(userId)) {
      return res.status(401).json({
        message:
          "Vui lòng đăng nhập hoặc cung cấp Guest ID để cập nhật giỏ hàng.",
      });
    }

    if (!Number.isInteger(Number(quantity)) || quantity < 1 || quantity > 1000) {
      return res.status(400).json({ message: "Số lượng phải lớn hơn 0." });
    }

    if (!isUuid(itemId)) {
      return res
        .status(404)
        .json({ message: "Không tìm thấy sản phẩm trong giỏ hàng." });
    }

    const cart = await prisma.cart.findUnique({ where: { userId } });
    if (!cart) {
      return res.status(404).json({ message: "Không tìm thấy giỏ hàng." });
    }

    const item = await prisma.cartItem.findFirst({
      where: { id: itemId, cartId: cart.id },
    });
    if (!item) {
      return res
        .status(404)
        .json({ message: "Không tìm thấy sản phẩm trong giỏ hàng." });
    }

    const product = await prisma.product.findUnique({
      where: { id: item.productId },
      include: { variations: true },
    });
    if (product) {
      const variant = product.variations.find(
        (v) => v.packageName === item.packageName
      );
      if (!variant || variant.quantity < Number(quantity)) {
        return res.status(400).json({
          message: `Sản phẩm ${item.name} không đủ hàng. Còn lại: ${variant?.quantity || 0}`,
        });
      }
    }

    await prisma.cartItem.update({
      where: { id: item.id },
      data: { quantity: Number(quantity) },
    });

    const updated = await reloadCart(cart.id);
    res.status(200).json({
      message: "Đã cập nhật số lượng sản phẩm.",
      cart: serializeCart(updated),
    });
  } catch (error) {
    console.error("Lỗi khi cập nhật giỏ hàng:", error);
    res.status(500).json({ message: "Không thể cập nhật giỏ hàng." });
  }
};

// Xóa sản phẩm khỏi giỏ hàng
exports.removeFromCart = async (req, res) => {
  try {
    const userId = getUserIdOrGuestId(req);
    const { itemId } = req.params;

    if (!userId || !isUuid(userId)) {
      return res.status(401).json({
        message: "Vui lòng đăng nhập hoặc cung cấp Guest ID để xóa sản phẩm.",
      });
    }

    if (!isUuid(itemId)) {
      return res
        .status(404)
        .json({ message: "Không tìm thấy sản phẩm trong giỏ hàng." });
    }

    const cart = await prisma.cart.findUnique({ where: { userId } });
    if (!cart) {
      return res.status(404).json({ message: "Không tìm thấy giỏ hàng." });
    }

    const item = await prisma.cartItem.findFirst({
      where: { id: itemId, cartId: cart.id },
    });
    if (!item) {
      return res
        .status(404)
        .json({ message: "Không tìm thấy sản phẩm trong giỏ hàng." });
    }

    await prisma.cartItem.delete({ where: { id: item.id } });

    const updated = await reloadCart(cart.id);
    res.status(200).json({
      message: "Đã xóa sản phẩm khỏi giỏ hàng.",
      cart: serializeCart(updated),
    });
  } catch (error) {
    console.error("Lỗi khi xóa sản phẩm khỏi giỏ hàng:", error);
    res.status(500).json({ message: "Không thể xóa sản phẩm." });
  }
};

// Xóa toàn bộ giỏ hàng
exports.clearCart = async (req, res) => {
  try {
    const userId = getUserIdOrGuestId(req);

    if (!userId || !isUuid(userId)) {
      return res.status(401).json({
        message: "Vui lòng đăng nhập hoặc cung cấp Guest ID để xóa giỏ hàng.",
      });
    }

    const cart = await prisma.cart.findUnique({ where: { userId } });
    if (!cart) {
      return res.status(404).json({ message: "Không tìm thấy giỏ hàng." });
    }

    await prisma.cartItem.deleteMany({ where: { cartId: cart.id } });

    const updated = await reloadCart(cart.id);
    res.status(200).json({
      message: "Đã xóa toàn bộ giỏ hàng.",
      cart: serializeCart(updated),
    });
  } catch (error) {
    console.error("Lỗi khi xóa giỏ hàng:", error);
    res.status(500).json({ message: "Không thể xóa giỏ hàng." });
  }
};
