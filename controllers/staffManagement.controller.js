const bcrypt = require("bcryptjs");
const { prisma } = require("../config/prisma");
const { serializeStaff, isUuid } = require("../utils/serialize");

// Lấy danh sách nhân viên từ Staff
exports.listStaff = async (req, res) => {
  console.log("=== listStaff called ===");
  try {
    const { status, staffCode, q } = req.query;
    const where = {};

    if (status) {
      where.status = status;
    }
    const queryId = (staffCode || q || "").trim();
    if (queryId) {
      if (isUuid(queryId)) {
        where.id = queryId;
      } else {
        where.staffCode = { contains: queryId, mode: "insensitive" };
      }
    }

    console.log("Query:", where);
    const staff = await prisma.staff.findMany({
      where,
      orderBy: { createdAt: "desc" },
    });

    console.log("Found staff count:", staff.length);
    return res.json({ staff: staff.map(serializeStaff) });
  } catch (error) {
    console.error("listStaff error:", error);
    return res.status(500).json({ message: "Lỗi khi lấy danh sách nhân viên" });
  }
};

// Lấy chi tiết nhân viên
exports.getStaffById = async (req, res) => {
  console.log("=== getStaffById called ===", req.params.id);
  try {
    if (!isUuid(req.params.id)) {
      return res.status(400).json({ message: "ID không hợp lệ" });
    }

    const staff = await prisma.staff.findUnique({
      where: { id: req.params.id },
    });

    if (!staff) {
      return res.status(404).json({ message: "Không tìm thấy nhân viên" });
    }

    return res.json({ staff: serializeStaff(staff) });
  } catch (error) {
    console.error("getStaffById error:", error);
    return res.status(500).json({ message: "Lỗi khi lấy thông tin nhân viên" });
  }
};

// Cập nhật thông tin nhân viên (Admin only)
exports.updateStaff = async (req, res) => {
  try {
    const { id } = req.params;
    if (!isUuid(id)) {
      return res.status(400).json({ message: "ID không hợp lệ" });
    }

    const existing = await prisma.staff.findUnique({ where: { id } });
    if (!existing) {
      return res.status(404).json({ message: "Không tìm thấy nhân viên" });
    }

    const { name, phone, email, username, password } = req.body;
    const data = {};

    if (name !== undefined) {
      const trimmed = String(name).trim();
      if (!trimmed) return res.status(400).json({ message: "Họ tên không được để trống" });
      data.name = trimmed;
    }

    if (phone !== undefined) {
      const normalizedPhone = String(phone).trim();
      if (!normalizedPhone) return res.status(400).json({ message: "Số điện thoại không được để trống" });
      if (normalizedPhone !== existing.phone) {
        const [dupAdmin, dupStaff] = await Promise.all([
          prisma.admin.findUnique({ where: { phone: normalizedPhone } }),
          prisma.staff.findUnique({ where: { phone: normalizedPhone } }),
        ]);
        if (dupAdmin || (dupStaff && dupStaff.id !== id)) {
          return res.status(400).json({ message: "Số điện thoại đã được sử dụng" });
        }
      }
      data.phone = normalizedPhone;
    }

    if (email !== undefined) {
      const normalizedEmail = String(email).trim().toLowerCase();
      if (!normalizedEmail) return res.status(400).json({ message: "Email không được để trống" });
      if (normalizedEmail !== existing.email) {
        const [dupAdmin, dupStaff] = await Promise.all([
          prisma.admin.findUnique({ where: { email: normalizedEmail } }),
          prisma.staff.findUnique({ where: { email: normalizedEmail } }),
        ]);
        if (dupAdmin || (dupStaff && dupStaff.id !== id)) {
          return res.status(400).json({ message: "Email đã được sử dụng" });
        }
      }
      data.email = normalizedEmail;
    }

    if (username !== undefined) {
      const normalizedUsername = String(username).trim();
      if (normalizedUsername && normalizedUsername !== existing.username) {
        const [dupAdmin, dupStaff] = await Promise.all([
          prisma.admin.findUnique({ where: { username: normalizedUsername } }),
          prisma.staff.findUnique({ where: { username: normalizedUsername } }),
        ]);
        if (dupAdmin || (dupStaff && dupStaff.id !== id)) {
          return res.status(400).json({ message: "Tên đăng nhập đã tồn tại" });
        }
      }
      data.username = normalizedUsername || null;
    }

    if (password !== undefined && String(password).length > 0) {
      if (String(password).length < 6) {
        return res.status(400).json({ message: "Mật khẩu mới phải có ít nhất 6 ký tự" });
      }
      data.password = await bcrypt.hash(String(password), 10);
    }

    const updated = await prisma.staff.update({
      where: { id },
      data,
    });

    return res.json({
      message: "Cập nhật thông tin nhân viên thành công",
      staff: serializeStaff(updated),
    });
  } catch (error) {
    console.error("updateStaff error:", error);
    return res.status(500).json({ message: "Lỗi khi cập nhật thông tin nhân viên" });
  }
};

// Cập nhật trạng thái (duyệt / vô hiệu)
exports.updateStaffStatus = async (req, res) => {
  console.log("=== updateStaffStatus called ===", req.params.id, req.body);
  try {
    const { status } = req.body;
    const allowedStatuses = ["pending", "active", "disabled"];
    if (!allowedStatuses.includes(status)) {
      return res.status(400).json({ message: "Trạng thái không hợp lệ" });
    }

    if (!isUuid(req.params.id)) {
      return res.status(400).json({ message: "ID không hợp lệ" });
    }

    const staff = await prisma.staff.update({
      where: { id: req.params.id },
      data: { status },
    }).catch((err) => {
      if (err.code === "P2025") return null;
      throw err;
    });

    if (!staff) {
      return res.status(404).json({ message: "Không tìm thấy nhân viên" });
    }

    return res.json({ message: "Cập nhật trạng thái thành công", staff: serializeStaff(staff) });
  } catch (error) {
    console.error("updateStaffStatus error:", error);
    return res.status(500).json({ message: "Lỗi khi cập nhật trạng thái" });
  }
};

// Xóa tài khoản nhân viên
exports.deleteStaff = async (req, res) => {
  console.log("=== deleteStaff called ===", req.params.id);
  try {
    if (!isUuid(req.params.id)) {
      return res.status(400).json({ message: "ID không hợp lệ" });
    }

    const deleted = await prisma.staff.delete({
      where: { id: req.params.id },
    }).catch((err) => {
      if (err.code === "P2025") return null;
      throw err;
    });

    if (!deleted) {
      return res.status(404).json({ message: "Không tìm thấy nhân viên" });
    }

    return res.json({ message: "Xóa tài khoản nhân viên thành công" });
  } catch (error) {
    console.error("deleteStaff error:", error);
    return res.status(500).json({ message: "Lỗi khi xóa tài khoản nhân viên" });
  }
};
