const jwt = require('jsonwebtoken');

/** Builds req.user from a verified token. Guest tokens come from phone-only login (no password, no OTP). */
function toRequestUser(decoded) {
  const isGuest = decoded.scope === 'guest';
  return {
    id: decoded.userId,
    userId: decoded.userId,
    role: decoded.role,
    isGuest,
    // Guests only see orders placed after this moment (token issue time).
    guestSince: isGuest ? new Date((decoded.iat || 0) * 1000) : null,
    // True when this guest login created the account, so there is no earlier data to protect.
    freshAccount: isGuest && decoded.fresh === true,
  };
}

function requireAuth({ allowGuest }) {
  return (req, res, next) => {
    const authHeader = req.headers.authorization;

    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return res.status(401).json({ message: "Vui lòng đăng nhập để tiếp tục." });
    }

    let decoded;
    try {
      decoded = jwt.verify(authHeader.split(" ")[1], process.env.JWT_SECRET);
    } catch (err) {
      return res.status(403).json({ message: "Token không hợp lệ hoặc đã hết hạn. Vui lòng đăng nhập lại." });
    }

    req.user = toRequestUser(decoded);
    if (req.user.isGuest && !allowGuest) {
      return res.status(403).json({
        code: "GUEST_NOT_ALLOWED",
        message: "Vui lòng đăng nhập bằng mật khẩu để dùng chức năng này.",
      });
    }
    next();
  };
}

/**
 * Required authentication: rejects requests without a valid Bearer token, and rejects guest tokens.
 * Use `.allowGuest` on routes a phone-only guest may call; use optionalAuth for routes that also serve anonymous users.
 */
module.exports = requireAuth({ allowGuest: false });
module.exports.allowGuest = requireAuth({ allowGuest: true });
module.exports.toRequestUser = toRequestUser;
