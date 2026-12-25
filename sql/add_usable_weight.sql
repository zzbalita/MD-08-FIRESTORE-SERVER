ALTER TABLE finance_entries ADD COLUMN IF NOT EXISTS usable_grams INTEGER
  CHECK (usable_grams IS NULL OR (kind = 'batch' AND usable_grams BETWEEN 1 AND live_grams));
