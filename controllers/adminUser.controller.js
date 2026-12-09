// controllers/adminUser.controller.js
const { prisma } = require('../config/prisma');
const { serializeUser, isUuid } = require('../utils/serialize');

// Lấy danh sách người dùng (phân trang, tìm kiếm, lọc)
exports.getAllUsers = async (req, res) => {
  try {
    const { keyword, is_account_locked } = req.query;

    const where = {
      role: 1,
    };

    if (keyword) {
      where.OR = [
        { fullName: { contains: keyword, mode: 'insensitive' } },
        { phoneNumber: { contains: keyword, mode: 'insensitive' } },
      ];
    }

    if (is_account_locked === 'true' || is_account_locked === 'false') {
      where.isAccountLocked = is_account_locked === 'true';
    }

    const users = await prisma.user.findMany({
      where,
      orderBy: { createdAt: 'desc' },
    });

    res.json({ users: users.map((u) => serializeUser(u)) });
  } catch (error) {
    console.error('Lỗi getAllUsers:', error);
    res.status(500).json({ message: 'Lỗi server khi lấy danh sách người dùng' });
  }
};

// Lấy chi tiết một người dùng
exports.getUserById = async (req, res) => {
  try {
    const userId = req.params.id;

    console.log('Lấy thông tin người dùng ID:', userId);

    if (!isUuid(userId)) {
      return res.status(400).json({ message: 'ID không hợp lệ' });
    }

    const user = await prisma.user.findUnique({ where: { id: userId } });

    if (!user) {
      return res.status(404).json({ message: 'Không tìm thấy người dùng' });
    }

    if (user.role !== 1) {
      return res.status(403).json({ message: 'Không phải tài khoản khách hàng' });
    }

    res.status(200).json({ user: serializeUser(user) });
  } catch (error) {
    console.error('Lỗi khi lấy thông tin người dùng:', error);
    res.status(500).json({ message: 'Lỗi server' });
  }
};

// Cập nhật trạng thái khóa tài khoản (dùng field is_account_locked)
exports.updateUserStatus = async (req, res) => {
  try {
    const { is_account_locked } = req.body;

    if (typeof is_account_locked !== 'boolean') {
      return res.status(400).json({ message: 'Giá trị không hợp lệ. is_account_locked phải là boolean' });
    }

    if (!isUuid(req.params.id)) {
      return res.status(400).json({ message: 'ID không hợp lệ' });
    }

    const user = await prisma.user.update({
      where: { id: req.params.id },
      data: { isAccountLocked: is_account_locked },
    }).catch((err) => {
      if (err.code === 'P2025') return null;
      throw err;
    });

    if (!user) return res.status(404).json({ message: 'Không tìm thấy người dùng' });

    const message = is_account_locked ? 'Khóa tài khoản thành công' : 'Mở khóa tài khoản thành công';
    res.json({ message, user: serializeUser(user) });
  } catch (err) {
    res.status(500).json({ message: 'Lỗi cập nhật trạng thái khóa tài khoản', error: err.message });
  }
};

// Xóa tài khoản
exports.deleteUser = async (req, res) => {
  try {
    if (!isUuid(req.params.id)) {
      return res.status(400).json({ message: 'ID không hợp lệ' });
    }

    const deleted = await prisma.user.delete({
      where: { id: req.params.id },
    }).catch((err) => {
      if (err.code === 'P2025') return null;
      throw err;
    });

    if (!deleted) return res.status(404).json({ message: 'Không tìm thấy người dùng' });

    res.json({ message: 'Xóa người dùng thành công' });
  } catch (err) {
    res.status(500).json({ message: 'Lỗi xóa người dùng', error: err.message });
  }
};

// Admin cập nhật thông tin người dùng
exports.adminUpdateUser = async (req, res) => {
  try {
    const { userId } = req.params;
    const { full_name, phone_number, date_of_birth, gender, avatar_url, status } = req.body;

    if (!isUuid(userId)) {
      return res.status(400).json({ message: 'ID không hợp lệ' });
    }

    if (phone_number) {
      const existingPhone = await prisma.user.findUnique({
        where: { phoneNumber: phone_number },
      });
      if (existingPhone && existingPhone.id !== userId) {
        return res.status(400).json({ message: 'Số điện thoại đã được sử dụng bởi người khác.' });
      }
    }

    const data = {};
    if (full_name !== undefined) data.fullName = full_name;
    if (phone_number !== undefined) data.phoneNumber = phone_number;
    if (date_of_birth !== undefined) {
      data.dateOfBirth = date_of_birth ? new Date(date_of_birth) : null;
    }
    if (gender !== undefined) data.gender = gender === null || gender === '' ? 0 : Number(gender);
    if (avatar_url !== undefined) data.avatarUrl = avatar_url;
    if (status !== undefined) data.status = Number(status);

    const updated = await prisma.user.update({
      where: { id: userId },
      data,
    }).catch((err) => {
      if (err.code === 'P2025') return null;
      throw err;
    });

    if (!updated) {
      return res.status(404).json({ message: 'Không tìm thấy người dùng.' });
    }

    res.json({
      message: 'Cập nhật người dùng thành công',
      user: serializeUser(updated)
    });
  } catch (err) {
    console.error('Lỗi khi admin cập nhật người dùng:', err);
    res.status(500).json({ message: 'Không thể cập nhật người dùng' });
  }
};
