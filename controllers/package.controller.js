const { prisma } = require("../config/prisma");
const {
  serializeLookup,
  toVisibility,
  isUuid,
} = require("../utils/serialize");

exports.getAllPackages = async (req, res) => {
  try {
    const packages = await prisma.package.findMany({
      orderBy: { createdAt: "desc" },
    });
    res.json(packages.map(serializeLookup));
  } catch (err) {
    res.status(500).json({ message: "Lỗi server" });
  }
};

exports.createPackage = async (req, res) => {
  try {
    const name = req.body?.name?.trim();
    if (!name) {
      return res.status(400).json({ message: "Tên khối lượng không hợp lệ" });
    }

    const exists = await prisma.package.findFirst({
      where: { name: { equals: name, mode: "insensitive" } },
    });
    if (exists) {
      return res.status(409).json({ message: "Khối lượng đã tồn tại" });
    }

    const pkg = await prisma.package.create({ data: { name } });
    res.status(201).json(serializeLookup(pkg));
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Không thể tạo khối lượng" });
  }
};

exports.updatePackage = async (req, res) => {
  try {
    if (!isUuid(req.params.id)) {
      return res.status(404).json({ message: "Khối lượng không tồn tại" });
    }

    const { name, status } = req.body;
    const data = {};
    if (name !== undefined) data.name = String(name).trim();
    if (status !== undefined) data.status = toVisibility(status);

    const updated = await prisma.package.update({
      where: { id: req.params.id },
      data,
    });
    res.json(serializeLookup(updated));
  } catch (err) {
    if (err.code === "P2025") {
      return res.status(404).json({ message: "Khối lượng không tồn tại" });
    }
    res.status(400).json({ message: "Không thể cập nhật khối lượng" });
  }
};

exports.deletePackage = async (req, res) => {
  try {
    if (!isUuid(req.params.id)) {
      return res.status(404).json({ message: "Khối lượng không tồn tại" });
    }

    await prisma.package.delete({ where: { id: req.params.id } });
    res.json({ message: "Đã xoá khối lượng" });
  } catch (err) {
    if (err.code === "P2025") {
      return res.status(404).json({ message: "Khối lượng không tồn tại" });
    }
    res.status(400).json({ message: "Không thể xoá khối lượng" });
  }
};
