const jwt = require('jsonwebtoken');

// Middleware cho phép cả admin và staff truy cập
module.exports = (req, res, next) => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return res.status(401).json({ message: "Không có token hoặc sai định dạng" });
  }

  const token = authHeader.split(" ")[1];

  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET);

    // Allow both admin and staff
    if (decoded.role !== "admin" && decoded.role !== "staff") {
      return res.status(403).json({ message: "Không có quyền truy cập (yêu cầu admin hoặc staff)" });
    }

    req.user = { id: decoded.userId, userId: decoded.userId, role: decoded.role };
    next();
  } catch (err) {
    return res.status(403).json({ message: "Token không hợp lệ" });
  }
};

