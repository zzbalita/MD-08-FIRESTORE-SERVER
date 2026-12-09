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
