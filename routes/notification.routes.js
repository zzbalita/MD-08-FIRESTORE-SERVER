const express = require("express");
const router = express.Router();
const authMiddleware = require("../middlewares/authMiddleware");
const notificationController = require("../controllers/notification.controller");

const inbox = require("../controllers/orderInbox.controller");
router.get("/orders", authMiddleware, inbox.list);
router.put("/orders/:id", authMiddleware, inbox.setRead);
router.use(authMiddleware, inbox.requireCustomerPassword);

// Lấy danh sách
router.get("/my-notifications", notificationController.getMyNotifications);

// Đánh dấu tất cả đã đọc
router.put("/mark-all-read", notificationController.markAllRead);

// Đánh dấu 1 cái đã đọc
router.put("/:id/read", notificationController.markAsRead);

module.exports = router;