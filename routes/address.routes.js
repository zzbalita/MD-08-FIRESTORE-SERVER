const express = require("express");
const router = express.Router();
const addressController = require("../controllers/address.controller");
const authMiddleware = require("../middlewares/authMiddleware");
const { prisma } = require("../config/prisma");
const { serializeAddress, isUuid } = require("../utils/serialize");

// Áp dụng middleware xác thực cho tất cả route bên dưới
router.use(authMiddleware);

// Thêm địa chỉ mới (gắn tự động userId từ token)
router.post("/", addressController.addAddress);

// Lấy tất cả địa chỉ của user (dựa vào token)
router.get("/", addressController.getAddressesByUser);

// Lấy địa chỉ mặc định (trước /:id)
router.get("/default", async (req, res) => {
  try {
    const userId = req.user.userId;
    if (!isUuid(userId)) {
      return res.status(200).json(null);
    }

    const defaultAddress = await prisma.address.findFirst({
      where: {
        userId,
        isDefault: true,
      },
    });

    if (!defaultAddress) {
      return res.status(200).json(null);
    }

    res.json(serializeAddress(defaultAddress));
  } catch (error) {
    console.error("Lỗi:", error);
    res.status(500).json({ message: "Lỗi server" });
  }
});

// Cập nhật địa chỉ mặc định (trước /:id)
router.put("/:id/set-default", async (req, res) => {
  try {
    const userId = req.user.userId;
    const addressId = req.params.id;

    if (!isUuid(userId) || !isUuid(addressId)) {
      return res.status(404).json({ message: "Không tìm thấy địa chỉ" });
    }

    const updated = await prisma.$transaction(async (tx) => {
      await tx.address.updateMany({
        where: { userId },
        data: { isDefault: false },
      });

      const address = await tx.address.findFirst({
        where: { id: addressId, userId },
      });
      if (!address) return null;

      return tx.address.update({
        where: { id: addressId },
        data: { isDefault: true },
      });
    });

    if (!updated) {
      return res.status(404).json({ message: "Không tìm thấy địa chỉ" });
    }

    res.json(serializeAddress(updated));
  } catch (error) {
    console.error("Lỗi:", error);
    res.status(500).json({ message: "Lỗi cập nhật địa chỉ mặc định" });
  }
});

// Cập nhật địa chỉ
router.put("/:id", addressController.updateAddress);

// Xóa địa chỉ
router.delete("/:id", addressController.deleteAddress);

// Lấy địa chỉ theo id
router.get("/:id", addressController.getAddressById);

module.exports = router;
