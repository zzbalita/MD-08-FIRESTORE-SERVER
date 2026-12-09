const express = require("express");
const router = express.Router();
const adminController = require("../controllers/admin.controller");
const authAdminOrStaff = require("../middlewares/authAdminOrStaff");
const {
  loginLimiter,
  otpSendLimiter,
  otpVerifyLimiter,
  signupLimiter,
  passwordChangeLimiter,
} = require("../middlewares/rateLimit");

// Public routes
router.post("/register", signupLimiter, adminController.register);
router.post("/login", loginLimiter, adminController.login);
router.post("/send-otp", otpSendLimiter, adminController.sendAdminOtp);
router.post("/reset-password", otpVerifyLimiter, adminController.resetAdminPassword);

// Protected route (controller handles both admin and staff accounts)
router.post("/change-password", authAdminOrStaff, passwordChangeLimiter, adminController.changePassword);

module.exports = router;
