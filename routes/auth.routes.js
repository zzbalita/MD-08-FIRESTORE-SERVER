const express = require("express");
const router = express.Router();
const authController = require("../controllers/auth.controller");
const {
  loginLimiter,
  otpSendLimiter,
  otpVerifyLimiter,
  signupLimiter,
} = require("../middlewares/rateLimit");

router.post("/register", otpSendLimiter, authController.register);
router.post("/verify-otp", otpVerifyLimiter, authController.verifyOtp);
router.post("/login", loginLimiter, authController.login);
router.post("/guest", signupLimiter, authController.guestLogin);
router.post("/qr-login", loginLimiter, authController.qrLogin);

// ⭐ DÒNG CẦN SỬA ĐỂ KHỚP VỚI CONTROLLER (requestPasswordOtp) ⭐
router.post("/forgot-password/request-otp", otpSendLimiter, authController.requestPasswordOtp);

// Dòng này có thể đã đúng
router.post("/forgot-password/reset", otpVerifyLimiter, authController.resetPassword);

module.exports = router;
