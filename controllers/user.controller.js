const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const { prisma } = require('../config/prisma');
const { serializeUser } = require('../utils/serialize');

async function hashPassword(password) {
  const salt = await bcrypt.genSalt(10);
  return bcrypt.hash(password, salt);
}

function profileFields(user) {
  if (!user) return null;
  const s = serializeUser(user);
  return {
    _id: s._id,
    id: s.id,
    full_name: s.full_name,
    phone_number: s.phone_number,
    avatar_url: s.avatar_url,
    date_of_birth: s.date_of_birth,
    gender: s.gender,
    street: s.street,
    ward: s.ward,
    district: s.district,
    province: s.province,
  };
}

// Lấy thông tin người dùng dựa vào token
exports.getMe = async (req, res) => {
  try {
    const user = await prisma.user.findUnique({
      where: { id: req.user.userId },
    });

    if (!user) return res.status(404).json({ message: 'Không tìm thấy người dùng' });

    res.json(profileFields(user));
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Lỗi máy chủ' });
  }
};

// Cập nhật thông tin cá nhân
exports.updateProfile = async (req, res) => {
  try {
    const phone_number_from_request = req.body.phone_number || req.body.phone;

    const {
      full_name,
      date_of_birth,
      gender,
      avatar_url,
      street,
      ward,
      district,
      province
    } = req.body;

    const userId = req.user.userId;

    if (phone_number_from_request) {
      const existing = await prisma.user.findUnique({
        where: { phoneNumber: phone_number_from_request },
      });
      if (existing && existing.id !== userId) {
        return res.status(400).json({ message: 'Số điện thoại đã được sử dụng bởi người khác.' });
      }
    }

    const data = {};
    if (full_name !== undefined) data.fullName = full_name;
    if (phone_number_from_request !== undefined) data.phoneNumber = phone_number_from_request;
    if (date_of_birth !== undefined) {
      data.dateOfBirth = date_of_birth ? new Date(date_of_birth) : null;
    }
    if (gender !== undefined) data.gender = gender === null || gender === '' ? 0 : Number(gender);
    if (avatar_url !== undefined) data.avatarUrl = avatar_url;
    if (street !== undefined) data.street = street;
    if (ward !== undefined) data.ward = ward;
    if (district !== undefined) data.district = district;
    if (province !== undefined) data.province = province;

    const updated = await prisma.user.update({
      where: { id: userId },
      data,
    }).catch((err) => {
      if (err.code === 'P2025') return null;
      throw err;
    });

    if (!updated) {
      return res.status(404).json({ message: 'Không tìm thấy người dùng để cập nhật' });
    }

    const token = jwt.sign(
      { userId: updated.id, role: req.user.role },
      process.env.JWT_SECRET,
      { expiresIn: '7d' }
    );

    res.json({
      message: 'Cập nhật thông tin thành công',
      user: profileFields(updated),
      token
    });
  } catch (err) {
    console.error('Lỗi khi cập nhật thông tin:', err);
    res.status(500).json({ message: 'Không thể cập nhật thông tin' });
  }
};

// Đổi mật khẩu
exports.changePassword = async (req, res) => {
  try {
    const userId = req.user.userId;
    const { oldPassword, newPassword } = req.body;

    if (!oldPassword || !newPassword) {
      return res.status(400).json({ message: 'Vui lòng nhập đầy đủ mật khẩu cũ và mới' });
    }

    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (!user) {
      return res.status(404).json({ message: 'Không tìm thấy người dùng' });
    }

    const isMatch = await bcrypt.compare(oldPassword, user.password);
    if (!isMatch) {
      return res.status(400).json({ message: 'Mật khẩu cũ không đúng' });
    }

    if (newPassword.length < 6) {
      return res.status(400).json({ message: 'Mật khẩu mới phải có ít nhất 6 ký tự' });
    }

    const hashed = await hashPassword(newPassword);

    const updated = await prisma.user.update({
      where: { id: userId },
      data: { password: hashed, passwordSet: true },
    });

    const token = jwt.sign(
      { userId: updated.id, role: updated.role },
      process.env.JWT_SECRET,
      { expiresIn: '7d' }
    );

    return res.status(200).json({
      message: 'Đổi mật khẩu thành công',
      token,
      user: {
        id: updated.id,
        _id: updated.id,
        full_name: updated.fullName,
        phone_number: updated.phoneNumber,
        role: updated.role,
        password_set: true,
        avatar_url: updated.avatarUrl
      }
    });
  } catch (error) {
    console.error('Lỗi đổi mật khẩu:', error);
    res.status(500).json({ message: 'Lỗi máy chủ' });
  }
};

/** First-time password for QR/guest accounts (no old password needed). */
exports.setPassword = async (req, res) => {
  try {
    const userId = req.user.userId;
    const newPassword = (req.body.newPassword || req.body.password || '').trim();

    if (!newPassword || newPassword.length < 6) {
      return res.status(400).json({
        success: false,
        message: 'Mật khẩu mới phải có ít nhất 6 ký tự',
      });
    }

    // A guest token only proves someone typed this phone number; it may only set the
    // first password on an account that the same login just created.
    if (req.user.isGuest && !req.user.freshAccount) {
      return res.status(403).json({
        success: false,
        code: 'GUEST_NOT_ALLOWED',
        message: 'Số điện thoại này đã có đơn hàng trước đó. Vui lòng liên hệ cửa hàng để đặt mật khẩu.',
      });
    }

    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (!user) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy người dùng' });
    }

    if (user.passwordSet) {
      return res.status(400).json({
        success: false,
        message: 'Tài khoản đã có mật khẩu. Dùng đổi mật khẩu thay vì đặt mới.',
      });
    }

    const hashed = await hashPassword(newPassword);
    const updated = await prisma.user.update({
      where: { id: userId },
      data: { password: hashed, passwordSet: true },
    });

    const token = jwt.sign(
      { userId: updated.id, role: updated.role },
      process.env.JWT_SECRET,
      { expiresIn: '7d' }
    );

    return res.status(200).json({
      success: true,
      message: 'Đã đặt mật khẩu. Tài khoản an toàn hơn.',
      token,
      user: {
        id: updated.id,
        _id: updated.id,
        full_name: updated.fullName,
        phone_number: updated.phoneNumber,
        role: updated.role,
        password_set: true,
      },
      needs_password: false,
    });
  } catch (error) {
    console.error('Lỗi setPassword:', error);
    res.status(500).json({ success: false, message: 'Lỗi máy chủ' });
  }
};

// Cập nhật trạng thái online/offline của người dùng
exports.updateOnlineStatus = async (req, res) => {
  try {
    const userId = req.user.userId;
    const { is_online } = req.body;

    if (typeof is_online !== 'boolean') {
      return res.status(400).json({
        success: false,
        message: 'Trạng thái online phải là boolean'
      });
    }

    const updatedUser = await prisma.user.update({
      where: { id: userId },
      data: {
        isOnline: is_online,
        lastSeen: new Date(),
        socketId: is_online ? req.user.socketId || null : null
      },
    }).catch((err) => {
      if (err.code === 'P2025') return null;
      throw err;
    });

    if (!updatedUser) {
      return res.status(404).json({
        success: false,
        message: 'Không tìm thấy người dùng'
      });
    }

    console.log(`👤 User ${userId} ${is_online ? 'online' : 'offline'}`);

    res.json({
      success: true,
      message: `Người dùng đã ${is_online ? 'online' : 'offline'}`,
      data: {
        _id: updatedUser.id,
        id: updatedUser.id,
        full_name: updatedUser.fullName,
        phone_number: updatedUser.phoneNumber,
        is_online: updatedUser.isOnline,
        last_seen: updatedUser.lastSeen,
      }
    });
  } catch (error) {
    console.error('Error updating online status:', error);
    res.status(500).json({
      success: false,
      message: 'Lỗi máy chủ'
    });
  }
};

// Lấy danh sách người dùng online cho admin
exports.getOnlineStatus = async (req, res) => {
  try {
    console.log('🔐 Admin accessing online status:', {
      userId: req.user?.userId,
      role: req.user?.role,
      roleType: typeof req.user?.role
    });

    const onlineUsers = await prisma.user.findMany({
      where: {
        isOnline: true,
        role: 1,
      },
      select: {
        id: true,
        fullName: true,
        phoneNumber: true,
        lastSeen: true,
      },
    });

    console.log('👥 Found online users:', onlineUsers.length);

    const userDetails = onlineUsers.map((user) => ({
      _id: user.id,
      id: user.id,
      full_name: user.fullName,
      phone_number: user.phoneNumber,
      last_seen: user.lastSeen,
    }));

    res.json({
      success: true,
      data: {
        onlineUsers: onlineUsers.map((user) => user.id),
        userDetails
      }
    });
  } catch (error) {
    console.error('Error getting online status:', error);
    res.status(500).json({
      success: false,
      message: 'Lỗi máy chủ'
    });
  }
};
