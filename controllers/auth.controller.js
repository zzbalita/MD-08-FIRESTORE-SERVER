const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const { prisma } = require("../config/prisma");

// No SMS provider yet: OTP codes are only shown (response + log) when this is on.
const EXPOSE_OTP =
  process.env.DEV_EXPOSE_OTP === "true" ||
  (process.env.DEV_EXPOSE_OTP !== "false" && process.env.NODE_ENV !== "production");

const VALID_PHONE = /^0[35789]\d{8}$/;
function normalizePhone(value) {
  return (value || "").replace(/\s/g, "").trim();
}

function isValidPhone(phone) {
  return VALID_PHONE.test(phone);
}

async function hashPassword(password) {
  return bcrypt.hash(password, 10);
}

async function upsertOtp(phoneNumber, code, expiresAt) {
  const existing = await prisma.otpCode.findFirst({ where: { phoneNumber } });
  if (existing) {
    return prisma.otpCode.update({
      where: { id: existing.id },
      data: { code, expiresAt },
    });
  }
  return prisma.otpCode.create({
    data: { phoneNumber, code, expiresAt },
  });
}

function userPayload(user) {
  return {
    id: user.id,
    _id: user.id,
    full_name: user.fullName,
    phone_number: user.phoneNumber,
    role: user.role,
    password_set: Boolean(user.passwordSet),
  };
}

function issueAuth(user) {
  const token = jwt.sign(
    { userId: user.id, role: user.role },
    process.env.JWT_SECRET,
    { expiresIn: "7d" }
  );
  return {
    success: true,
    message: "Đăng nhập thành công",
    token,
    user: userPayload(user),
    needs_password: !user.passwordSet,
  };
}

/**
 * Phone-only login (no password, no OTP) cannot prove who owns the number, so it gets a
 * limited "guest" token: cart + placing orders + orders placed since this login.
 * `fresh` marks an account created by this very login; only then may it set a first password.
 */
function issueGuestAuth(user, fresh) {
  const token = jwt.sign(
    { userId: user.id, role: user.role, scope: "guest", fresh },
    process.env.JWT_SECRET,
    { expiresIn: "1d" }
  );
  return {
    success: true,
    message: "Đăng nhập khách thành công",
    token,
    user: userPayload(user),
    guest: true,
    needs_password: fresh && !user.passwordSet,
  };
}

const CLAIM_BLOCKED_MESSAGE =
  "Số điện thoại này đã từng mua hàng không mật khẩu. Bỏ trống mật khẩu để tiếp tục, hoặc liên hệ cửa hàng để đặt mật khẩu.";

// 1. Đăng ký & tạo OTP (không gửi SMS)
exports.register = async (req, res) => {
  try {
    const { full_name, phone, password } = req.body;
    const phone_number = normalizePhone(phone);

    if (!isValidPhone(phone_number)) {
      return res.status(400).json({ message: "Số điện thoại không hợp lệ." });
    }

    const existingUser = await prisma.user.findUnique({
      where: { phoneNumber: phone_number },
    });
    if (existingUser) {
      return res.status(400).json({ message: "Số điện thoại đã được đăng ký" });
    }

    const otp = crypto.randomInt(100000, 999999).toString();

    await upsertOtp(
      phone_number,
      otp,
      new Date(Date.now() + 10 * 60 * 1000)
    );

    if (EXPOSE_OTP) console.log(`OTP cho ${phone_number} là: ${otp}`);

    res.json({
      message: "Đã tạo OTP (không gửi SMS). Kiểm tra console để lấy mã",
      phone_number,
      ...(EXPOSE_OTP ? { otp } : {}),
    });
  } catch (err) {
    console.error("Lỗi register:", err);
    res.status(500).json({ message: "Lỗi server" });
  }
};

// 2. Xác minh OTP & tạo tài khoản
exports.verifyOtp = async (req, res) => {
  try {
    const { phone, otp, full_name, password } = req.body;
    const phone_number = normalizePhone(phone);

    if (!isValidPhone(phone_number)) {
      return res.status(400).json({ success: false, message: "Số điện thoại không hợp lệ." });
    }

    const otpDoc = await prisma.otpCode.findFirst({
      where: { phoneNumber: phone_number },
    });
    if (!otpDoc) {
      return res.status(400).json({ success: false, message: "OTP không tồn tại" });
    }

    if (otpDoc.code.trim() !== String(otp ?? "").trim()) {
      return res.status(400).json({ success: false, message: "OTP không đúng" });
    }

    if (otpDoc.expiresAt < new Date()) {
      return res.status(400).json({ success: false, message: "OTP đã hết hạn" });
    }

    const existingUser = await prisma.user.findUnique({
      where: { phoneNumber: phone_number },
    });
    if (existingUser) {
      return res.status(400).json({ success: false, message: "Tài khoản đã tồn tại, vui lòng đăng nhập" });
    }

    const hashedPassword = await hashPassword(password);

    const newUser = await prisma.user.create({
      data: {
        fullName: full_name,
        phoneNumber: phone_number,
        password: hashedPassword,
        passwordSet: true,
      },
    });

    await prisma.otpCode.deleteMany({ where: { phoneNumber: phone_number } });

    const auth = issueAuth(newUser);
    res.json({
      ...auth,
      message: "Đăng ký và xác minh thành công",
    });
  } catch (err) {
    console.error("Lỗi verifyOtp:", err);
    res.status(500).json({ success: false, message: "Lỗi server" });
  }
};

// 3. Đăng nhập
exports.login = async (req, res) => {
  try {
    const { phone, password } = req.body;
    const phone_number = normalizePhone(phone);

    const user = await prisma.user.findUnique({
      where: { phoneNumber: phone_number },
    });
    if (!user) {
      return res.status(400).json({ success: false, message: "Số điện thoại hoặc mật khẩu không đúng" });
    }

    if (user.isAccountLocked === true) {
      return res.status(403).json({ success: false, message: "Tài khoản của bạn đã bị khóa. Vui lòng liên hệ admin để được hỗ trợ." });
    }

    if (!user.passwordSet) {
      return res.status(400).json({
        success: false,
        message: "Tài khoản chưa đặt mật khẩu. Quét QR và đăng nhập bằng số điện thoại, rồi đặt mật khẩu.",
      });
    }

    const isMatch = await bcrypt.compare(password, user.password);
    if (!isMatch) {
      return res.status(400).json({ success: false, message: "Số điện thoại hoặc mật khẩu không đúng" });
    }

    res.json(issueAuth(user));
  } catch (err) {
    console.error("Lỗi login:", err);
    res.status(500).json({ success: false, message: "Lỗi server" });
  }
};

/** Creates a passwordless account; `fresh` is false if another request created it first. */
async function createPasswordlessUser(phone_number, name) {
  const hashedPassword = await hashPassword(crypto.randomBytes(16).toString("hex"));
  try {
    const user = await prisma.user.create({
      data: {
        fullName: name || "Khách",
        password: hashedPassword,
        phoneNumber: phone_number,
        passwordSet: false,
        role: 1,
      },
    });
    return { user, fresh: true };
  } catch (createErr) {
    const user = await prisma.user.findUnique({ where: { phoneNumber: phone_number } });
    if (!user) throw createErr;
    return { user, fresh: false };
  }
}

// 3b. Đăng nhập khách bằng số điện thoại (không mật khẩu, không OTP)
exports.guestLogin = async (req, res) => {
  try {
    const phone_number = normalizePhone(req.body.phone);
    const name = (req.body.name || "").trim();

    if (!isValidPhone(phone_number)) {
      return res.status(400).json({ success: false, message: "Vui lòng nhập số điện thoại hợp lệ." });
    }

    let user = await prisma.user.findUnique({
      where: { phoneNumber: phone_number },
    });
    let fresh = false;
    if (!user) {
      ({ user, fresh } = await createPasswordlessUser(phone_number, name));
    }

    if (user.passwordSet) {
      return res.status(401).json({
        success: false,
        needs_password: true,
        message: "Số điện thoại này đã có mật khẩu. Vui lòng đăng nhập bằng mật khẩu.",
      });
    }
    if (user.isAccountLocked === true) {
      return res.status(403).json({
        success: false,
        message: "Tài khoản của bạn đã bị khóa. Vui lòng liên hệ admin.",
      });
    }

    res.json(issueGuestAuth(user, fresh));
  } catch (err) {
    console.error("Lỗi guestLogin:", err);
    res.status(500).json({ success: false, message: "Lỗi server" });
  }
};

/**
 * QR login: phone required, password optional.
 * - New phone + password → new full account.
 * - Phone with a password → password must match → full login.
 * - Phone without password (new or existing passwordless account) → guest token (see issueGuestAuth).
 * - Password typed for an existing passwordless account → refused: that would let anyone who
 *   knows the number claim the account and its order history.
 */
exports.qrLogin = async (req, res) => {
  try {
    const phone_number = normalizePhone(req.body.phone);
    const password = (req.body.password || "").trim();
    const name = (req.body.name || "").trim();

    if (!isValidPhone(phone_number)) {
      return res.status(400).json({
        success: false,
        message: "Vui lòng nhập số điện thoại hợp lệ.",
      });
    }
    if (password && password.length < 6) {
      return res.status(400).json({
        success: false,
        message: "Mật khẩu phải có ít nhất 6 ký tự.",
      });
    }

    let user = await prisma.user.findUnique({
      where: { phoneNumber: phone_number },
    });

    if (!user && password) {
      try {
        user = await prisma.user.create({
          data: {
            fullName: name || "Khách",
            password: await hashPassword(password),
            phoneNumber: phone_number,
            passwordSet: true,
            role: 1,
          },
        });
        return res.json(issueAuth(user));
      } catch (createErr) {
        user = await prisma.user.findUnique({ where: { phoneNumber: phone_number } });
        if (!user) throw createErr;
      }
    }

    let fresh = false;
    if (!user) {
      ({ user, fresh } = await createPasswordlessUser(phone_number, name));
    }

    if (user.isAccountLocked === true) {
      return res.status(403).json({
        success: false,
        message: "Tài khoản của bạn đã bị khóa. Vui lòng liên hệ admin.",
      });
    }

    if (user.passwordSet) {
      if (!password) {
        return res.status(401).json({
          success: false,
          needs_password: true,
          message: "Số điện thoại này đã có mật khẩu. Vui lòng nhập mật khẩu.",
        });
      }
      const isMatch = await bcrypt.compare(password, user.password);
      if (!isMatch) {
        return res.status(400).json({
          success: false,
          message: "Mật khẩu không đúng.",
        });
      }
      return res.json(issueAuth(user));
    }

    if (password) {
      return res.status(409).json({
        success: false,
        code: "PASSWORDLESS_ACCOUNT_EXISTS",
        message: CLAIM_BLOCKED_MESSAGE,
      });
    }

    res.json(issueGuestAuth(user, fresh));
  } catch (err) {
    console.error("Lỗi qrLogin:", err);
    res.status(500).json({ success: false, message: "Lỗi server" });
  }
};

exports.requestPasswordOtp = async (req, res) => {
  try {
    const phone_number = normalizePhone(req.body.phone);

    const user = await prisma.user.findUnique({
      where: { phoneNumber: phone_number },
    });
    if (!user) {
      return res.status(404).json({
        success: false,
        message: "Số điện thoại không tồn tại hoặc lỗi gửi OTP.",
      });
    }

    const otp = crypto.randomInt(100000, 999999).toString();

    await upsertOtp(
      phone_number,
      otp,
      new Date(Date.now() + 10 * 60 * 1000)
    );

    if (EXPOSE_OTP) console.log(`[QUÊN MẬT KHẨU] OTP cho ${phone_number} là: ${otp}`);
    res.json({
      success: true,
      message: "Đã gửi mã OTP (Xem console server để lấy mã).",
    });
  } catch (error) {
    console.error("Lỗi yêu cầu OTP đặt lại mật khẩu:", error);
    res.status(500).json({ success: false, message: "Lỗi server: Không thể gửi mã OTP" });
  }
};

exports.resetPassword = async (req, res) => {
  try {
    const phone_number = normalizePhone(req.body.phone);
    const otp = typeof req.body.otp === "string" ? req.body.otp.trim() : "";
    const { newPassword } = req.body;

    if (!phone_number || !/^\d{6}$/.test(otp)) {
      return res.status(400).json({ success: false, message: "Mã OTP không hợp lệ hoặc đã hết hạn. Vui lòng thử lại." });
    }
    if (typeof newPassword !== "string" || newPassword.length < 6) {
      return res.status(400).json({ success: false, message: "Mật khẩu mới phải có ít nhất 6 ký tự." });
    }

    const otpDoc = await prisma.otpCode.findFirst({
      where: { phoneNumber: phone_number },
    });

    if (!otpDoc || otpDoc.code.trim() !== otp || otpDoc.expiresAt < new Date()) {
      return res.status(400).json({
        success: false,
        message: "Mã OTP không hợp lệ hoặc đã hết hạn. Vui lòng thử lại.",
      });
    }

    const user = await prisma.user.findUnique({
      where: { phoneNumber: phone_number },
    });
    if (!user) {
      return res.status(404).json({ success: false, message: "Người dùng không tồn tại." });
    }

    const hashedPassword = await hashPassword(newPassword);
    await prisma.user.update({
      where: { id: user.id },
      data: { password: hashedPassword, passwordSet: true },
    });
    await prisma.otpCode.deleteMany({ where: { phoneNumber: phone_number } });

    res.json({ success: true, message: "Đổi mật khẩu thành công. Vui lòng đăng nhập lại." });
  } catch (error) {
    console.error("Lỗi đặt lại mật khẩu:", error);
    res.status(500).json({ success: false, message: "Lỗi server khi đặt lại mật khẩu." });
  }
};
