const slugify = require("slugify");
const { prisma } = require("../config/prisma");
const {
  serializeLookup,
  toVisibility,
  isUuid,
} = require("../utils/serialize");

exports.getAllOrigins = async (req, res) => {
  try {
    const origins = await prisma.origin.findMany({
      orderBy: { createdAt: "desc" },
    });
    res.json(origins.map(serializeLookup));
  } catch (err) {
    res.status(500).json({ message: "Lỗi server" });
  }
};

exports.createOrigin = async (req, res) => {
  try {
    const { name } = req.body;
    if (!name || !String(name).trim()) {
      return res.status(400).json({ message: "Không thể tạo nguồn heo" });
    }

    const slug = slugify(name, { lower: true, locale: "vi" });
    const origin = await prisma.origin.create({
      data: { name: String(name).trim(), slug },
    });
    res.status(201).json(serializeLookup(origin));
  } catch (err) {
    res.status(400).json({ message: "Không thể tạo nguồn heo" });
  }
};

exports.updateOrigin = async (req, res) => {
  try {
    const { name, status } = req.body;
    if (!isUuid(req.params.id)) {
      return res.status(400).json({ message: "Không thể cập nhật nguồn gốc" });
    }

    const data = {};
    if (name !== undefined) {
      data.name = String(name).trim();
      data.slug = slugify(name, { lower: true, locale: "vi" });
    }
    if (status !== undefined) {
      data.status = toVisibility(status);
    }

    const updated = await prisma.origin.update({
      where: { id: req.params.id },
      data,
    });
    res.json(serializeLookup(updated));
  } catch (err) {
    res.status(400).json({ message: "Không thể cập nhật nguồn gốc" });
  }
};

exports.deleteOrigin = async (req, res) => {
  try {
    if (!isUuid(req.params.id)) {
      return res.status(400).json({ message: "Không thể xoá nguồn gốc" });
    }
    await prisma.origin.delete({ where: { id: req.params.id } });
    res.json({ message: "Đã xoá nguồn gốc" });
  } catch (err) {
    res.status(400).json({ message: "Không thể xoá nguồn gốc" });
  }
};
