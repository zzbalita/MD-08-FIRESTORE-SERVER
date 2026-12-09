const express = require("express");
const router = express.Router();
const adminController = require("../controllers/admin.controller");
const authAdmin = require("../middlewares/authAdmin");
const authAdminOrStaff = require("../middlewares/authAdminOrStaff");
const {
  loginLimiter,
  otpSendLimiter,
  otpVerifyLimiter,
  signupLimiter,
  passwordChangeLimiter,
} = require("../middlewares/rateLimit");

// Public routes (admin accounts are created directly in DB)
router.post("/login", loginLimiter, adminController.login);
router.post("/send-otp", otpSendLimiter, adminController.sendAdminOtp);
router.post("/reset-password", otpVerifyLimiter, adminController.resetAdminPassword);

// Admin-only: create staff account from admin dashboard
router.post("/register", authAdmin, signupLimiter, adminController.register);

// Protected route (controller handles both admin and staff accounts)
router.post("/change-password", authAdminOrStaff, passwordChangeLimiter, adminController.changePassword);

module.exports = router;
