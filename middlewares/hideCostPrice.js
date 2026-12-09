const jwt = require("jsonwebtoken");

const HIDDEN_KEYS = new Set(["import_price", "importPrice"]);

function isStaffRequest(req) {
  const header = req.headers.authorization || "";
  if (!header.startsWith("Bearer ")) return false;
  try {
    const { role } = jwt.verify(header.slice(7), process.env.JWT_SECRET);
    return role === "admin" || role === "staff";
  } catch {
    return false;
  }
}

function strip(value, depth = 0) {
  if (depth > 12 || value === null || typeof value !== "object") return value;
  // Dates, Prisma Decimals, Buffers etc. serialize themselves.
  if (typeof value.toJSON === "function") return value;
  if (Array.isArray(value)) return value.map((v) => strip(v, depth + 1));
  const out = {};
  for (const [key, v] of Object.entries(value)) {
    if (!HIDDEN_KEYS.has(key)) out[key] = strip(v, depth + 1);
  }
  return out;
}

/** Removes product cost price from every JSON response unless the caller is admin/staff. */
module.exports = function hideCostPrice(req, res, next) {
  if (isStaffRequest(req)) return next();
  const json = res.json.bind(res);
  res.json = (body) => json(strip(body));
  next();
};
