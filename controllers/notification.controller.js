const { prisma } = require("../config/prisma");
const {
  serializeNotification,
  isUuid,
} = require("../utils/serialize");

// 1. Lấy danh sách notification cho user
exports.getMyNotifications = async (req, res) => {
  try {
    const userId = req.user.userId;
    if (!isUuid(userId)) {
      return res.json([]);
    }

    const notifications = await prisma.notification.findMany({
      where: { userId },
      orderBy: { createdAt: "desc" },
    });
    res.json(notifications.map(serializeNotification));
  } catch (err) {
    res.status(500).json({ message: "Không thể lấy thông báo." });
  }
};

// 2. Đánh dấu 1 thông báo đã đọc
exports.markAsRead = async (req, res) => {
  try {
    const { id } = req.params;
    if (!isUuid(id)) {
      return res.status(404).json({ message: "Không tìm thấy thông báo." });
    }

    const { count } = await prisma.notification.updateMany({
      where: { id, userId: req.user.userId },
      data: { read: true },
    });
    if (count === 0) {
      return res.status(404).json({ message: "Không tìm thấy thông báo." });
    }
    const updated = await prisma.notification.findUnique({ where: { id } });
    res.json(serializeNotification(updated));
  } catch (err) {
    if (err.code === "P2025") {
      return res.status(404).json({ message: "Không tìm thấy thông báo." });
    }
    res.status(500).json({ message: "Lỗi cập nhật trạng thái đọc." });
  }
};

// 3. Đánh dấu TẤT CẢ đã đọc
exports.markAllRead = async (req, res) => {
  try {
    const userId = req.user.userId;
    if (!isUuid(userId)) {
      return res.json({ message: "Đã đọc tất cả thông báo." });
    }

    await prisma.notification.updateMany({
      where: { userId, read: false },
      data: { read: true },
    });
    res.json({ message: "Đã đọc tất cả thông báo." });
  } catch (err) {
    res.status(500).json({ message: "Lỗi cập nhật tất cả." });
  }
};

// 4. Hàm tạo thông báo khi có đơn hàng
exports.createAndSendNotification = async (app, userId, data) => {
  try {
    if (!userId || !isUuid(String(userId))) {
      console.error("createAndSendNotification: userId không hợp lệ", userId);
      return null;
    }

    const newNotif = await prisma.notification.create({
      data: {
        userId: String(userId),
        type: data.type || "order",
        title: data.title,
        message: data.message,
        orderId: data.order_id ? String(data.order_id) : null,
        image: data.image || null,
        productName: data.productName || data.product_name || null,
        read: false,
      },
    });

    const serialized = serializeNotification(newNotif);
    const io = app.get("io");
    if (io) {
      io.to(String(userId)).emit("new_notification", serialized);
    }
    return serialized;
  } catch (error) {
    console.error("Lỗi createAndSendNotification:", error);
    return null;
  }
};
