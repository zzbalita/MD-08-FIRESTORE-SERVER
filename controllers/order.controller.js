const { randomUUID } = require("crypto");
const { prisma } = require("../config/prisma");
const vnpayService = require("../services/vnpay.service");
const { createAndSendNotification } = require("./notification.controller");
const {
  ORDER_STATUSES,
  STATUS_LABELS,
  isValidOrderStatus,
  canTransition,
} = require("../config/orderStatuses");
const {
  serializeOrder,
  isUuid,
  numberish,
  pickProductId,
} = require("../utils/serialize");
const { priceOrderItems, PricingError } = require("../utils/orderPricing");
const {
  StockError,
  reserveStock,
  releaseStock,
} = require("../utils/stockReservation");

const ORDER_INCLUDE = {
  items: {
    include: {
      product: {
        select: { id: true, name: true, image: true, price: true },
      },
    },
  },
  user: true,
};

function enrichOrderItems(serialized, order) {
  const items = (serialized.items || []).map((item, i) => {
    const prod = order.items?.[i]?.product;
    return {
      ...item,
      productName: prod ? prod.name : item.name || "Sản phẩm đã xóa",
      imageUrl: prod?.image || item.image || "",
      unitPrice: item.price || numberish(prod?.price) || 0,
    };
  });
  return { ...serialized, items };
}

async function clearUserCart(tx, userId) {
  const cart = await tx.cart.findUnique({ where: { userId } });
  if (cart) {
    await tx.cartItem.deleteMany({ where: { cartId: cart.id } });
  }
}

/** Accept Mongo-era snake_case and camelCase address payloads */
function normalizeShippingAddress(address) {
  if (!address || typeof address !== "object") return null;
  const street =
    address.street ||
    address.address ||
    address.full_address ||
    address.fullAddress ||
    null;
  return {
    fullName: address.fullName || address.full_name || null,
    phone: address.phone || address.phone_number || address.phoneNumber || null,
    province: address.province || "",
    district: address.district || "",
    ward: address.ward || "",
    street,
  };
}

async function decrementStockForOrder(tx, orderItems) {
  for (const item of orderItems) {
    if (!item.productId || !item.packageName) continue;

    const variation = await tx.productVariation.findUnique({
      where: {
        productId_packageName: {
          productId: item.productId,
          packageName: item.packageName,
        },
      },
    });

    if (!variation || variation.quantity < item.quantity) {
      const product = item.productId
        ? await tx.product.findUnique({ where: { id: item.productId } })
        : null;
      const err = new Error(
        `Sản phẩm ${product?.name || item.name || ""} không đủ tồn kho để xác nhận!`
      );
      err.status = 400;
      throw err;
    }

    await tx.productVariation.update({
      where: { id: variation.id },
      data: { quantity: { decrement: item.quantity } },
    });

    const remaining = await tx.productVariation.aggregate({
      where: { productId: item.productId },
      _sum: { quantity: true },
    });
    const totalQty = remaining._sum.quantity || 0;

    const product = await tx.product.findUnique({
      where: { id: item.productId },
    });
    if (!product) continue;

    const status =
      product.status === "discontinued"
        ? "discontinued"
        : totalQty <= 0
          ? "out_of_stock"
          : "on_sale";

    await tx.product.update({
      where: { id: item.productId },
      data: {
        quantity: totalQty,
        sold: { increment: item.quantity },
        status,
      },
    });
  }
}

// ==========================================
// 1. TẠO ĐƠN HÀNG THANH TOÁN TIỀN MẶT (COD)
// ==========================================
exports.createCashOrder = async (req, res) => {
  try {
    const {
      items,
      shippingAddress,
      address: addressBody,
    } = req.body;
    const address = shippingAddress || addressBody;

    const user_id = req.user?.userId;
    if (!user_id || !isUuid(user_id)) {
      return res.status(401).json({ message: "Người dùng chưa được xác thực." });
    }

    let priced;
    try {
      priced = await priceOrderItems(items);
    } catch (e) {
      if (e instanceof PricingError) return res.status(e.status).json({ message: e.message });
      throw e;
    }
    const { orderItems: normalizedItems, shippingFee: shipping_fee, total: total_amount } = priced;

    const shipping = normalizeShippingAddress(address);
    if (
      !shipping ||
      !shipping.fullName ||
      !shipping.phone ||
      !shipping.street
    ) {
      return res
        .status(400)
        .json({ message: "Địa chỉ giao hàng không đầy đủ." });
    }

    // Online methods must go through their own payment flow (e.g. /vnpay-order).
    const method = "cash";

    let savedOrder;
    try {
      savedOrder = await prisma.$transaction(async (tx) => {
        // Atomically deduct stock at checkout (WHERE quantity >= qty)
        // so concurrent buyers can never oversell the last items.
        for (const oi of normalizedItems) {
          await reserveStock(tx, oi.productId, oi.packageName, oi.quantity, oi.name);
        }

        const order = await tx.order.create({
          data: {
            userId: user_id,
            shipFullName: shipping.fullName,
            shipPhoneNumber: shipping.phone,
            shipProvince: shipping.province,
            shipDistrict: shipping.district,
            shipWard: shipping.ward,
            shipStreet: shipping.street,
            shippingFee: shipping_fee,
            paymentMethod: method,
            totalAmount: total_amount,
            status: "pending",
            items: {
              create: normalizedItems,
            },
          },
          include: ORDER_INCLUDE,
        });

        await clearUserCart(tx, user_id);
        return order;
      });
    } catch (stockErr) {
      if (stockErr instanceof StockError) {
        return res.status(stockErr.status).json({ message: stockErr.message });
      }
      throw stockErr;
    }

    console.log("✅ Đã lưu đơn hàng thành công:", savedOrder.id);

    const firstProduct = await prisma.product.findUnique({
      where: { id: normalizedItems[0].productId },
    });
    const productImage = firstProduct ? firstProduct.image : "";

    await createAndSendNotification(req.app, user_id, {
      type: "order",
      title: "Đặt hàng thành công",
      message: `Đơn hàng #${savedOrder.id.slice(-6)} đang chờ xác nhận.`,
      order_id: savedOrder.id,
      image: productImage,
      productName: firstProduct?.name,
    });

    res.status(201).json(serializeOrder(savedOrder));
  } catch (error) {
    console.error("Lỗi createCashOrder:", error);
    res.status(500).json({ message: "Tạo đơn hàng thất bại." });
  }
};

// ==========================================
// 2. LẤY DANH SÁCH ĐƠN HÀNG CỦA USER (CÓ LỌC)
// ==========================================
exports.getMyOrders = async (req, res) => {
  try {
    const userId = req.user.userId;
    if (!isUuid(userId)) {
      return res.status(200).json([]);
    }

    const statusFilter = req.query.status;
    const where = { userId };
    if (req.user.isGuest) where.createdAt = { gte: req.user.guestSince };
    if (statusFilter && ORDER_STATUSES.includes(statusFilter)) {
      where.status = statusFilter;
      console.log(`🔍 Lọc trạng thái: ${statusFilter}`);
    }

    const orders = await prisma.order.findMany({
      where,
      include: ORDER_INCLUDE,
      orderBy: { createdAt: "desc" },
    });

    const formattedOrders = orders.map((order) =>
      enrichOrderItems(serializeOrder(order), order)
    );

    res.status(200).json(formattedOrders);
  } catch (error) {
    console.error("Lỗi getMyOrders:", error);
    res.status(500).json({ message: "Lỗi Server." });
  }
};

// ==========================================
// 3. CHI TIẾT ĐƠN HÀNG
// ==========================================
exports.getOrderById = async (req, res) => {
  try {
    const { id } = req.params;
    if (!isUuid(id)) {
      return res.status(404).json({ message: "Không tìm thấy." });
    }

    const order = await prisma.order.findUnique({
      where: { id },
      include: ORDER_INCLUDE,
    });

    if (!order) return res.status(404).json({ message: "Không tìm thấy." });

    const isAdmin = req.user.role === "admin";
    const isStaff = req.user.role === "staff";
    if (!isAdmin && !isStaff && order.userId !== req.user.userId) {
      return res.status(403).json({ message: "Không có quyền." });
    }
    if (isStaff && order.handledById && order.handledById !== req.user.userId) {
      return res.status(403).json({ message: "Không có quyền xem đơn hàng của nhân viên khác." });
    }
    if (req.user.isGuest && order.createdAt < req.user.guestSince) {
      return res.status(404).json({ message: "Không tìm thấy." });
    }

    res
      .status(200)
      .json(enrichOrderItems(serializeOrder(order), order));
  } catch (error) {
    res.status(500).json({ message: "Lỗi lấy chi tiết." });
  }
};

// ==========================================
// 4. CẬP NHẬT TRẠNG THÁI (ADMIN)
// ==========================================
exports.updateOrderStatus = async (req, res) => {
  try {
    const { id } = req.params;
    const { status: newStatus } = req.body;

    if (!isUuid(id)) {
      return res.status(404).json({ message: "Không thấy đơn." });
    }

    const order = await prisma.order.findUnique({
      where: { id },
      include: {
        items: {
          include: {
            product: { select: { id: true, name: true, image: true } },
          },
        },
      },
    });
    if (!order) return res.status(404).json({ message: "Không thấy đơn." });

    if (
      req.user?.role === "staff" &&
      order.handledById &&
      order.handledById !== req.user.userId
    ) {
      return res.status(403).json({ message: "Đơn hàng này đã được xử lý bởi người khác." });
    }

    const currentStatus = order.status;

    if (!isValidOrderStatus(newStatus)) {
      return res.status(400).json({ message: "Trạng thái không hợp lệ." });
    }
    if (!canTransition(currentStatus, newStatus)) {
      return res.status(400).json({
        message: `Không thể chuyển từ "${STATUS_LABELS[currentStatus] || currentStatus}" sang "${STATUS_LABELS[newStatus]}".`,
      });
    }

    // The first handler keeps credit even if an admin completes delivery.
    let handlerData = {};
    if (!order.handledById) {
      if (!isUuid(req.user?.userId)) {
        return res.status(403).json({ message: "Không xác định được người xử lý." });
      }
      if (req.user.role === "staff") {
        const staff = await prisma.staff.findUnique({
          where: { id: req.user.userId },
          select: { id: true, staffCode: true, name: true, username: true },
        });
        handlerData = {
          handledById: req.user.userId,
          handledByCode: staff?.staffCode || null,
          handledByName: staff?.name || staff?.username || "Nhân viên",
          handledByRole: "staff",
        };
      } else {
        const admin = await prisma.admin.findUnique({
          where: { id: req.user.userId },
          select: { id: true, name: true, username: true },
        });
        handlerData = {
          handledById: req.user.userId,
          handledByCode: "ADMIN",
          handledByName: admin?.name || admin?.username || "Admin",
          handledByRole: "admin",
        };
      }
    }

    let updatedOrder;
    try {
      updatedOrder = await prisma.$transaction(async (tx) => {
        // Only one concurrent request can claim this state and increment sold.
        const changed = await tx.order.updateMany({
          where: { id, status: currentStatus, handledById: order.handledById },
          data: {
            status: newStatus,
            ...handlerData,
            ...(newStatus === "delivered" ? { deliveredAt: new Date() } : {}),
          },
        });
        if (!changed.count) return null;

        // Stock is already reserved/deducted at add-to-cart / order creation time;
        // on confirmation we only increment sold count.
        if (currentStatus === "pending" && newStatus === "confirmed") {
          for (const item of order.items) {
            if (!item.productId) continue;
            await tx.product.update({
              where: { id: item.productId },
              data: { sold: { increment: item.quantity } },
            });
          }
        }

        return tx.order.findUniqueOrThrow({
          where: { id },
          include: ORDER_INCLUDE,
        });
      });
    } catch (stockErr) {
      if (stockErr.status === 400) {
        return res.status(400).json({ message: stockErr.message });
      }
      throw stockErr;
    }

    if (!updatedOrder) {
      return res.status(409).json({ message: "Đơn hàng đã được xử lý. Vui lòng tải lại danh sách." });
    }

    const productImage = order.items[0]?.product?.image || order.items[0]?.image || null;

    await createAndSendNotification(req.app, order.userId, {
      type: "order",
      title: "Cập nhật đơn hàng",
      message: `Đơn hàng #${order.id.slice(-6)} đã chuyển sang: ${STATUS_LABELS[newStatus] || newStatus}`,
      order_id: order.id,
      image: productImage,
    });

    res.status(200).json({
      message: "Thành công",
      order: serializeOrder(updatedOrder),
    });
  } catch (error) {
    console.error("Lỗi updateOrderStatus:", error);
    res.status(500).json({ message: "Lỗi." });
  }
};

// ==========================================
// 5. HỦY ĐƠN HÀNG
// ==========================================
exports.cancelOrder = async (req, res) => {
  return res.status(400).json({ message: "Không hỗ trợ hủy đơn hàng." });
};

// ==========================================
// 6. CÁC HÀM CÒN LẠI (ADMIN & VNPAY)
// ==========================================
exports.getAllOrders = async (req, res) => {
  try {
    const { status, sort, handledById, handledByCode } = req.query;
    const where = {};
    if (status) where.status = status;

    if (req.user?.role === "staff") {
      // Staff only see unassigned orders (to pick up) and orders they handled themselves
      where.OR = [
        { handledById: null },
        { handledById: req.user.userId },
      ];
    } else {
      if (handledById && isUuid(handledById)) where.handledById = handledById;
      if (handledByCode) where.handledByCode = { equals: String(handledByCode).trim(), mode: "insensitive" };
    }

    const orders = await prisma.order.findMany({
      where,
      include: ORDER_INCLUDE,
      orderBy: { createdAt: sort === "asc" ? "asc" : "desc" },
    });
    res.status(200).json(orders.map(serializeOrder));
  } catch (err) {
    res.status(500).json({ message: "Lỗi." });
  }
};

exports.createVNPayOrder = async (req, res) => {
  try {
    const { items, shippingAddress } = req.body;
    const user_id = req.user?.userId;

    if (!user_id || !isUuid(user_id)) {
      return res
        .status(401)
        .json({ success: false, message: "Người dùng chưa được xác thực." });
    }

    const tempTransactionId = randomUUID();
    const paymentData = {
      order_id: tempTransactionId,
      ipAddr: req.ip,
      user_id: user_id,
      order_details: {
        items,
        shippingAddress,
      },
    };

    const vnpayResponse = await vnpayService.createPaymentUrl(paymentData);

    if (vnpayResponse.success) {
      res.status(201).json({
        success: true,
        paymentUrl: vnpayResponse.paymentUrl,
      });
    } else {
      res
        .status(400)
        .json({ success: false, message: vnpayResponse.message || "Lỗi tạo link thanh toán" });
    }
  } catch (err) {
    console.error("Lỗi createVNPayOrder:", err);
    res.status(500).json({ success: false, message: "Lỗi server." });
  }
};

exports.createOrder = exports.createCashOrder;
