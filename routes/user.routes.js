const express = require('express');
const router = express.Router();
const userController = require('../controllers/user.controller');
const authMiddleware = require('../middlewares/authMiddleware');
const adminOnly = require('../middlewares/adminOnly');
const { passwordChangeLimiter } = require('../middlewares/rateLimit');

// Lấy thông tin cá nhân
router.get('/me', authMiddleware, userController.getMe);

// Cập nhật thông tin cá nhân
router.put('/update-profile', authMiddleware, userController.updateProfile);

//đổi mk
router.put('/change-password', authMiddleware, passwordChangeLimiter, userController.changePassword);

// Đặt mật khẩu lần đầu (tài khoản QR/guest chưa có mật khẩu)
router.post('/set-password', authMiddleware.allowGuest, passwordChangeLimiter, userController.setPassword);

// Cập nhật trạng thái online/offline
router.post('/online-status', authMiddleware, userController.updateOnlineStatus);

// Lấy trạng thái online của người dùng (chỉ admin)
router.get('/online-status', authMiddleware, adminOnly, userController.getOnlineStatus);

module.exports = router;
