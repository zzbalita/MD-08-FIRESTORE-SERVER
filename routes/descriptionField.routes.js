const express = require("express");
const router = express.Router();
const controller = require("../controllers/descriptionField.controller");
const authAdmin = require("../middlewares/authAdmin");

// Lấy tất cả các mục mô tả
router.get("/", controller.getAll);

// Tạo mới mục mô tả
router.post("/", authAdmin, controller.create);

// Cập nhật mục mô tả
router.put("/:id", authAdmin, controller.update);

// Xoá mục mô tả
router.delete("/:id", authAdmin, controller.delete);

module.exports = router;
