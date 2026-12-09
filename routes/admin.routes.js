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

// Admin-only: create staff account and reset passwords from admin dashboard
router.post("/register", authAdmin, signupLimiter, adminController.register);
router.post("/send-otp", authAdmin, otpSendLimiter, adminController.sendAdminOtp);
router.post("/reset-password", authAdmin, otpVerifyLimiter, adminController.resetAdminPassword);

// Protected route (controller handles both admin and staff accounts)
router.post("/change-password", authAdminOrStaff, passwordChangeLimiter, adminController.changePassword);

module.exports = router;
