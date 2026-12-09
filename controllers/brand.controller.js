// Legacy Brand routes — unmounted. Kept so accidental requires don't crash.
// Origins replaced brands in the Prisma schema.

exports.getAll = async (_req, res) => {
  res.status(410).json({
    success: false,
    message: "Brand API đã ngừng hỗ trợ. Dùng /api/origins.",
  });
};

exports.create = async (_req, res) => {
  res.status(410).json({
    success: false,
    message: "Brand API đã ngừng hỗ trợ. Dùng /api/origins.",
  });
};

exports.update = async (_req, res) => {
  res.status(410).json({
    success: false,
    message: "Brand API đã ngừng hỗ trợ. Dùng /api/origins.",
  });
};

exports.remove = async (_req, res) => {
  res.status(410).json({
    success: false,
    message: "Brand API đã ngừng hỗ trợ. Dùng /api/origins.",
  });
};
