const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const { prisma } = require("../config/prisma");
const sendMail = require("../utils/sendMail");

async function hashPassword(password) {
  return bcrypt.hash(password, 10);
}

async function upsertOtpByKey(key, code, expiresAt) {
  const existing = await prisma.otpCode.findFirst({
    where: { phoneNumber: key },
  });
  if (existing) {
    return prisma.otpCode.update({
      where: { id: existing.id },
      data: { code, expiresAt },
    });
  }
  return prisma.otpCode.create({
    data: { phoneNumber: key, code, expiresAt },
  });
}

// ĐĂNG KÝ - Tất cả đăng ký mới đều vào Staff collection
exports.register = async (req, res) => {
  const { username, password, name, email, phone } = req.body;
  const normalizedPhone = (phone || "").trim();
  const normalizedEmail = (email || "").trim().toLowerCase();
  const normalizedName = (name || "").trim();
  const normalizedUsername = (username || normalizedPhone || "").trim();

  if (!normalizedPhone || !password || !normalizedEmail || !normalizedName) {
    return res.status(400).json({ message: "Thiếu thông tin bắt buộc" });
  }

  try {
    const existingAdminPhone = await prisma.admin.findUnique({
      where: { phone: normalizedPhone },
    });
    const existingStaffPhone = await prisma.staff.findUnique({
      where: { phone: normalizedPhone },
    });
    if (existingAdminPhone || existingStaffPhone) {
      return res.status(400).json({ message: "Số điện thoại đã được sử dụng" });
    }

    const existingAdminEmail = await prisma.admin.findUnique({
      where: { email: normalizedEmail },
    });
    const existingStaffEmail = await prisma.staff.findUnique({
      where: { email: normalizedEmail },
    });
    if (existingAdminEmail || existingStaffEmail) {
      return res.status(400).json({ message: "Email đã được sử dụng" });
    }

    if (normalizedUsername) {
      const existingAdminUsername = await prisma.admin.findUnique({
        where: { username: normalizedUsername },
      });
      const existingStaffUsername = await prisma.staff.findUnique({
        where: { username: normalizedUsername },
      });
      if (existingAdminUsername || existingStaffUsername) {
        return res.status(400).json({ message: "Username đã tồn tại" });
      }
    }

    const hashedPassword = await hashPassword(password);

    // Generate unique sequential staff code (e.g. NV001, NV002, ...)
    const existingCodes = await prisma.staff.findMany({
      where: { staffCode: { not: null } },
      select: { staffCode: true },
    });
    let maxNum = 0;
    for (const row of existingCodes) {
      const m = /^NV(\d+)$/i.exec(row.staffCode || "");
      if (m) maxNum = Math.max(maxNum, parseInt(m[1], 10));
    }
    const staffCode = `NV${String(maxNum + 1).padStart(3, "0")}`;

    console.log("=== REGISTER DEBUG ===");
    console.log("Saving to table: staffs");

    const newStaff = await prisma.staff.create({
      data: {
        staffCode,
        username: normalizedUsername || null,
        password: hashedPassword,
        name: normalizedName,
        email: normalizedEmail,
        phone: normalizedPhone,
        role: "staff",
        status: "active",
      },
    });

    res.status(201).json({
      message: `Tạo tài khoản nhân viên thành công (${newStaff.staffCode}).`,
      staff: {
        id: newStaff.id,
        staffCode: newStaff.staffCode,
        name: newStaff.name,
        phone: newStaff.phone,
        email: newStaff.email,
        status: newStaff.status,
      },
    });
  } catch (error) {
    console.error("Register error:", error);
    res.status(500).json({ message: "Lỗi server" });
  }
};

// ĐĂNG NHẬP - Check both Admin and Staff
exports.login = async (req, res) => {
  const { password } = req.body;
  const phone = (req.body.phone || "").trim();

  try {
    let account = await prisma.admin.findUnique({ where: { phone } });
    let isAdminAccount = true;

    if (!account) {
      account = await prisma.staff.findUnique({ where: { phone } });
      isAdminAccount = false;
    }

    if (!account) {
      return res.status(400).json({ message: "Tài khoản không tồn tại" });
    }

    const isMatch = await bcrypt.compare(password, account.password);
    if (!isMatch) {
      return res.status(400).json({ message: "Sai mật khẩu" });
    }

    if (!isAdminAccount) {
      const status = account.status || "pending";
      if (status === "pending") {
        return res.status(403).json({ message: "Tài khoản đang chờ admin phê duyệt" });
      }
      if (status === "disabled") {
        return res.status(403).json({ message: "Tài khoản đã bị vô hiệu hóa" });
      }
    }

    const token = jwt.sign(
      { userId: account.id, role: account.role },
      process.env.JWT_SECRET,
      { expiresIn: "1d" }
    );

    res.json({
      token,
      admin: {
        username: account.username,
        name: account.name,
        phone: account.phone,
        email: account.email,
        role: account.role,
        status: account.status || "active",
      },
    });
  } catch (error) {
    console.error("Login error:", error);
    res.status(500).json({ message: "Lỗi server" });
  }
};

// ĐỔI MẬT KHẨU
exports.changePassword = async (req, res) => {
  const { oldPassword, newPassword } = req.body;
  const userId = req.user.userId;
  const userRole = req.user.role;

  try {
    let account;
    if (userRole === "admin") {
      account = await prisma.admin.findUnique({ where: { id: userId } });
    } else {
      account = await prisma.staff.findUnique({ where: { id: userId } });
    }

    if (!account) {
      return res.status(404).json({ message: "Không tìm thấy tài khoản" });
    }

    const isMatch = await bcrypt.compare(oldPassword, account.password);
    if (!isMatch) {
      return res.status(400).json({ message: "Mật khẩu cũ không đúng" });
    }

    const hashedPassword = await hashPassword(newPassword);

    if (userRole === "admin") {
      await prisma.admin.update({
        where: { id: userId },
        data: { password: hashedPassword },
      });
    } else {
      await prisma.staff.update({
        where: { id: userId },
        data: { password: hashedPassword },
      });
    }

    res.json({ message: "Đổi mật khẩu thành công" });
  } catch (error) {
    console.error("Lỗi đổi mật khẩu:", error);
    res.status(500).json({ message: "Lỗi server" });
  }
};

const generateOTP = () => crypto.randomInt(100000, 1000000).toString();

exports.sendAdminOtp = async (req, res) => {
  const normEmail = String(req.body.email || "").trim().toLowerCase();
  if (!normEmail) return res.status(400).json({ message: "Email là bắt buộc" });

  let account = await prisma.admin.findUnique({ where: { email: normEmail } });
  if (!account) {
    account = await prisma.staff.findUnique({ where: { email: normEmail } });
  }
  if (!account) {
    return res.status(404).json({ message: "Email không tồn tại trong hệ thống" });
  }

  const code = generateOTP();
  const expiresAt = new Date(Date.now() + 5 * 60 * 1000);

  try {
    // OtpCode chỉ có phoneNumber — dùng email làm khóa lookup (cắt tối đa 32 ký tự theo schema)
    const otpKey = normEmail.slice(0, 32);
    await upsertOtpByKey(otpKey, code, expiresAt);

    const html = `
      <h2>Mã xác thực đặt lại mật khẩu:</h2>
      <h3>${code}</h3>
      <p>Mã có hiệu lực trong 5 phút. Không chia sẻ với bất kỳ ai.</p>
    `;

    await sendMail(normEmail, "Mã OTP xác minh đặt lại mật khẩu", html);
    return res.json({ message: "✅ Mã OTP đã được gửi qua email" });
  } catch (error) {
    console.error("sendAdminOtp error:", error);
    return res.status(500).json({ message: "Lỗi khi gửi OTP" });
  }
};

// === XÁC NHẬN OTP & ĐẶT LẠI MẬT KHẨU ===
exports.resetAdminPassword = async (req, res) => {
  const normEmail = String(req.body.email || "").trim().toLowerCase();
  const code = String(req.body.code || "").trim();
  const newPassword = req.body.newPassword;

  if (!normEmail || !code || !newPassword) {
    return res.status(400).json({ message: "Thiếu thông tin cần thiết" });
  }

  try {
    const otpKey = normEmail.slice(0, 32);
    const otpRecord = await prisma.otpCode.findFirst({
      where: { phoneNumber: otpKey },
    });
    if (!otpRecord || otpRecord.code !== code) {
      return res.status(400).json({ message: "OTP không hợp lệ" });
    }
    if (otpRecord.expiresAt < new Date()) {
      return res.status(400).json({ message: "OTP đã hết hạn" });
    }

    let target = await prisma.admin.findUnique({ where: { email: normEmail } });
    let targetType = "admin";
    if (!target) {
      target = await prisma.staff.findUnique({ where: { email: normEmail } });
      targetType = "staff";
    }
    if (!target) {
      return res.status(404).json({ message: "Không tìm thấy tài khoản" });
    }

    const hashed = await hashPassword(newPassword);
    if (targetType === "admin") {
      await prisma.admin.update({
        where: { id: target.id },
        data: { password: hashed },
      });
    } else {
      await prisma.staff.update({
        where: { id: target.id },
        data: { password: hashed },
      });
    }

    await prisma.otpCode.deleteMany({ where: { phoneNumber: otpKey } });

    return res.json({ message: "✅ Đặt lại mật khẩu thành công" });
  } catch (error) {
    console.error("resetAdminPassword error:", error);
    return res.status(500).json({ message: "Lỗi hệ thống" });
  }
};
