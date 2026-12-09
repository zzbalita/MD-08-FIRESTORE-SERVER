// middleware/adminOnly.js
module.exports = (req, res, next) => {
  // Support both number (0) and string ("admin") roles
  const isAdmin = req.user?.role === 0 || req.user?.role === "admin";

  if (!isAdmin) {
    return res.status(403).json({ message: 'Chỉ admin mới được truy cập' });
  }

  next();
};
