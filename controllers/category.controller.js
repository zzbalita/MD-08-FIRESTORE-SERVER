const slugify = require("slugify");
const { prisma } = require("../config/prisma");
const {
  serializeLookup,
  toVisibility,
  isUuid,
} = require("../utils/serialize");

exports.getAllCategories = async (req, res) => {
  try {
    const categories = await prisma.category.findMany({
      orderBy: { createdAt: "desc" },
    });
    res.json(categories.map(serializeLookup));
  } catch (err) {
    res.status(500).json({ message: "Lỗi server" });
  }
};

exports.createCategory = async (req, res) => {
  try {
    const { name } = req.body;
    if (!name || !String(name).trim()) {
      return res.status(400).json({ message: "Không thể tạo danh mục" });
    }

    const slug = slugify(name, { lower: true, locale: "vi" });
    const category = await prisma.category.create({
      data: { name: String(name).trim(), slug },
    });
    res.status(201).json(serializeLookup(category));
  } catch (err) {
    res.status(400).json({ message: "Không thể tạo danh mục" });
  }
};

exports.updateCategory = async (req, res) => {
  try {
    const { name, status } = req.body;
    if (!isUuid(req.params.id)) {
      return res.status(400).json({ message: "Không thể cập nhật danh mục" });
    }

    const data = {};
    if (name !== undefined) {
      data.name = String(name).trim();
      data.slug = slugify(name, { lower: true, locale: "vi" });
    }
    if (status !== undefined) {
      data.status = toVisibility(status);
    }

    const updated = await prisma.category.update({
      where: { id: req.params.id },
      data,
    });
    res.json(serializeLookup(updated));
  } catch (err) {
    res.status(400).json({ message: "Không thể cập nhật danh mục" });
  }
};

exports.deleteCategory = async (req, res) => {
  try {
    if (!isUuid(req.params.id)) {
      return res.status(400).json({ message: "Không thể xoá danh mục" });
    }
    await prisma.category.delete({ where: { id: req.params.id } });
    res.json({ message: "Đã xoá danh mục" });
  } catch (err) {
    res.status(400).json({ message: "Không thể xoá danh mục" });
  }
};
