const slugify = require("slugify");
const { prisma } = require("../config/prisma");
const {
  serializeLookup,
  toVisibility,
  isUuid,
} = require("../utils/serialize");

exports.getAll = async (req, res) => {
  try {
    const fields = await prisma.descriptionField.findMany({
      orderBy: { createdAt: "desc" },
    });
    res.json(fields.map(serializeLookup));
  } catch (err) {
    res.status(500).json({ message: "Lỗi khi lấy danh sách mục mô tả" });
  }
};

exports.create = async (req, res) => {
  try {
    const { name } = req.body;
    if (!name) {
      return res
        .status(400)
        .json({ message: "Tên mục mô tả không được để trống" });
    }

    const slug = slugify(name, { lower: true, locale: "vi" });
    const field = await prisma.descriptionField.create({
      data: { name: String(name).trim(), slug },
    });
    res.status(201).json(serializeLookup(field));
  } catch (err) {
    res.status(400).json({ message: "Không thể tạo mục mô tả" });
  }
};

exports.update = async (req, res) => {
  try {
    if (!isUuid(req.params.id)) {
      return res.status(404).json({ message: "Không tìm thấy mục mô tả" });
    }

    const { name, status } = req.body;
    const data = {};
    if (name !== undefined) {
      data.name = String(name).trim();
      data.slug = slugify(name, { lower: true, locale: "vi" });
    }
    if (status !== undefined) {
      data.status = toVisibility(status);
    }

    const updated = await prisma.descriptionField.update({
      where: { id: req.params.id },
      data,
    });
    res.json(serializeLookup(updated));
  } catch (err) {
    if (err.code === "P2025") {
      return res.status(404).json({ message: "Không tìm thấy mục mô tả" });
    }
    res.status(400).json({ message: "Không thể cập nhật mục mô tả" });
  }
};

exports.delete = async (req, res) => {
  try {
    if (!isUuid(req.params.id)) {
      return res
        .status(404)
        .json({ message: "Không tìm thấy mục mô tả để xoá" });
    }

    await prisma.descriptionField.delete({ where: { id: req.params.id } });
    res.json({ message: "Đã xoá mục mô tả" });
  } catch (err) {
    if (err.code === "P2025") {
      return res
        .status(404)
        .json({ message: "Không tìm thấy mục mô tả để xoá" });
    }
    res.status(400).json({ message: "Không thể xoá mục mô tả" });
  }
};
