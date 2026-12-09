const { rateLimit, ipKeyGenerator } = require("express-rate-limit");

const MINUTE = 60 * 1000;

function accountKey(req) {
  const raw = req.body?.phone || req.body?.email || "";
  return String(raw).trim().toLowerCase().replace(/\s+/g, "");
}

function limiter({ windowMs, limit, message, keyGenerator }) {
  return rateLimit({
    windowMs,
    limit,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    keyGenerator,
    handler: (req, res, _next, options) => {
      res.status(options.statusCode).json({ message });
    },
  });
}

const byIp = (req) => ipKeyGenerator(req.ip);
// Counts attempts per target account regardless of IP, so an attacker
// rotating IPs still cannot brute-force one phone number or email.
const byAccount = (req) => `acct:${accountKey(req) || ipKeyGenerator(req.ip)}`;
const byUser = (req) => `user:${req.user?.userId || ipKeyGenerator(req.ip)}`;

const TOO_MANY_LOGINS = "Bạn đã thử đăng nhập quá nhiều lần. Vui lòng thử lại sau 15 phút.";
const TOO_MANY_OTP = "Bạn đã yêu cầu mã OTP quá nhiều lần. Vui lòng thử lại sau.";
const TOO_MANY_CODES = "Bạn đã nhập mã quá nhiều lần. Vui lòng thử lại sau 15 phút.";
const TOO_MANY = "Bạn thao tác quá nhanh. Vui lòng thử lại sau ít phút.";

module.exports = {
  // Every /api request: generous ceiling against scraping and floods.
  apiLimiter: limiter({ windowMs: MINUTE, limit: 300, message: TOO_MANY, keyGenerator: byIp }),

  // Password / QR login (customer and admin).
  loginLimiter: [
    limiter({ windowMs: 15 * MINUTE, limit: 30, message: TOO_MANY_LOGINS, keyGenerator: byIp }),
    limiter({ windowMs: 15 * MINUTE, limit: 10, message: TOO_MANY_LOGINS, keyGenerator: byAccount }),
  ],

  // Anything that sends an SMS/email code (costs money, can be abused for spam).
  otpSendLimiter: [
    limiter({ windowMs: 60 * MINUTE, limit: 10, message: TOO_MANY_OTP, keyGenerator: byIp }),
    limiter({ windowMs: 60 * MINUTE, limit: 5, message: TOO_MANY_OTP, keyGenerator: byAccount }),
  ],

  // Submitting an OTP code (6 digits can be guessed without a limit).
  otpVerifyLimiter: [
    limiter({ windowMs: 15 * MINUTE, limit: 20, message: TOO_MANY_CODES, keyGenerator: byIp }),
    limiter({ windowMs: 15 * MINUTE, limit: 5, message: TOO_MANY_CODES, keyGenerator: byAccount }),
  ],

  // Creating accounts (guest accounts, staff sign-up requests).
  signupLimiter: limiter({ windowMs: 60 * MINUTE, limit: 10, message: TOO_MANY, keyGenerator: byIp }),

  // Changing/setting a password while logged in (old-password guessing).
  passwordChangeLimiter: limiter({ windowMs: 15 * MINUTE, limit: 10, message: TOO_MANY, keyGenerator: byUser }),

  // Image uploads (Cloudinary storage and bandwidth).
  uploadLimiter: limiter({ windowMs: 10 * MINUTE, limit: 60, message: TOO_MANY, keyGenerator: byIp }),

  // Messages that may trigger the paid AI chatbot.
  chatMessageLimiter: limiter({ windowMs: MINUTE, limit: 20, message: TOO_MANY, keyGenerator: byUser }),
};
