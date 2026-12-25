const HIDDEN_KEYS = new Set(["import_price", "importPrice"]);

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

/** Removes product cost price from every JSON response. */
module.exports = function hideCostPrice(req, res, next) {
  const json = res.json.bind(res);
  res.json = (body) => json(strip(body));
  next();
};
