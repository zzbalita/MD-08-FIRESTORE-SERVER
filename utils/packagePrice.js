// Package labels predate weight pricing. Keep non-weight units at their listed price.
function packagePrice(pricePerKg, label) {
  const price = Number(pricePerKg);
  const match = /^([0-9]+(?:[.,][0-9]+)?)\s*(kg|g|gr|gram)$/i.exec(String(label).trim());
  if (!match) return price;
  const grams = Math.round(Number(match[1].replace(',', '.')) * (match[2].toLowerCase() === 'kg' ? 1000 : 1));
  return grams > 0 ? Math.max(1, Math.round(price * grams / 1000)) : price;
}

module.exports = { packagePrice };
