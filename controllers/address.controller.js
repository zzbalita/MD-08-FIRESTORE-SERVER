const { prisma } = require("../config/prisma");
const { serializeAddress, isUuid } = require("../utils/serialize");

// Thêm địa chỉ mới
exports.addAddress = async (req, res) => {
  try {
    const {
      full_name,
      phone_number,
      province,
      district,
      ward,
      street,
      is_default,
    } = req.body;

    const user_id = req.user?.userId;
    if (!user_id || !isUuid(user_id)) {
      return res.status(401).json({ message: "Không xác định được người dùng" });
    }

    const savedAddress = await prisma.$transaction(async (tx) => {
      if (is_default) {
        await tx.address.updateMany({
          where: { userId: user_id },
          data: { isDefault: false },
        });
      }

      return tx.address.create({
        data: {
          userId: user_id,
          fullName: full_name,
          phoneNumber: phone_number,
          province,
          district,
          ward,
          street,
          isDefault: !!is_default,
        },
      });
    });

    res.status(201).json(serializeAddress(savedAddress));
  } catch (err) {
    console.error("Lỗi khi thêm địa chỉ:", err);
    res
      .status(500)
      .json({ message: "Thêm địa chỉ thất bại", error: err.message });
  }
};

// Lấy địa chỉ theo ID
exports.getAddressById = async (req, res) => {
  try {
    const { id } = req.params;
    const userId = req.user.userId;

    if (!isUuid(id) || !isUuid(userId)) {
      return res.status(404).json({ message: "Không tìm thấy địa chỉ" });
    }

    const address = await prisma.address.findFirst({
      where: { id, userId },
    });
    if (!address) {
      return res.status(404).json({ message: "Không tìm thấy địa chỉ" });
    }

    res.json(serializeAddress(address));
  } catch (err) {
    console.error("Lỗi khi lấy địa chỉ theo ID:", err);
    res
      .status(500)
      .json({ message: "Lỗi khi lấy địa chỉ", error: err.message });
  }
};

// Lấy danh sách địa chỉ của user
exports.getAddressesByUser = async (req, res) => {
  try {
    const rawUserId = req.user.userId;

    if (!isUuid(rawUserId)) {
      return res.status(400).json({ message: "ID người dùng không hợp lệ" });
    }

    const addresses = await prisma.address.findMany({
      where: { userId: rawUserId },
      orderBy: [{ isDefault: "desc" }, { createdAt: "desc" }],
    });
    res.json(addresses.map(serializeAddress));
  } catch (err) {
    console.error("Lỗi lấy địa chỉ:", err);
    res
      .status(500)
      .json({ message: "Lỗi khi lấy danh sách địa chỉ", error: err.message });
  }
};

// Cập nhật địa chỉ
exports.updateAddress = async (req, res) => {
  try {
    const { id } = req.params;
    const {
      full_name,
      phone_number,
      province,
      district,
      ward,
      street,
      is_default,
    } = req.body;

    const userId = req.user.userId;

    if (!isUuid(id) || !isUuid(userId)) {
      return res.status(404).json({ message: "Không tìm thấy địa chỉ" });
    }

    const existing = await prisma.address.findFirst({
      where: { id, userId },
    });
    if (!existing) {
      return res.status(404).json({ message: "Không tìm thấy địa chỉ" });
    }

    const address = await prisma.$transaction(async (tx) => {
      if (is_default) {
        await tx.address.updateMany({
          where: { userId },
          data: { isDefault: false },
        });
      }

      return tx.address.update({
        where: { id },
        data: {
          fullName: full_name,
          phoneNumber: phone_number,
          province,
          district,
          ward,
          street,
          isDefault: !!is_default,
        },
      });
    });

    res.json(serializeAddress(address));
  } catch (err) {
    console.error("Lỗi khi cập nhật địa chỉ:", err);
    res
      .status(500)
      .json({ message: "Lỗi khi cập nhật địa chỉ", error: err.message });
  }
};

// Xóa địa chỉ
exports.deleteAddress = async (req, res) => {
  try {
    const { id } = req.params;
    const userId = req.user.userId;

    if (!isUuid(id) || !isUuid(userId)) {
      return res.status(404).json({ message: "Không tìm thấy địa chỉ" });
    }

    const address = await prisma.address.findFirst({
      where: { id, userId },
    });
    if (!address) {
      return res.status(404).json({ message: "Không tìm thấy địa chỉ" });
    }

    await prisma.address.delete({ where: { id } });
    res.json({ message: "Đã xóa địa chỉ thành công" });
  } catch (err) {
    console.error("Lỗi khi xóa địa chỉ:", err);
    res
      .status(500)
      .json({ message: "Lỗi khi xóa địa chỉ", error: err.message });
  }
};
