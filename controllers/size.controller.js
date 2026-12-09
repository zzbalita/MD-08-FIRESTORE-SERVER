// Legacy Size routes — unmounted. Kept so accidental requires don't crash.
// Packages replaced sizes in the Prisma schema.

exports.getAll = async (_req, res) => {
  res.status(410).json({
    success: false,
    message: "Size API đã ngừng hỗ trợ. Dùng /api/packages.",
  });
};

exports.create = async (_req, res) => {
  res.status(410).json({
    success: false,
    message: "Size API đã ngừng hỗ trợ. Dùng /api/packages.",
  });
};

exports.update = async (_req, res) => {
  res.status(410).json({
    success: false,
    message: "Size API đã ngừng hỗ trợ. Dùng /api/packages.",
  });
};

exports.remove = async (_req, res) => {
  res.status(410).json({
    success: false,
    message: "Size API đã ngừng hỗ trợ. Dùng /api/packages.",
  });
};
