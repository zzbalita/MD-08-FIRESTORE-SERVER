-- Keep historical product costs for rollback, without requiring new ones.
ALTER TABLE products ALTER COLUMN import_price SET DEFAULT 0;
CREATE TABLE IF NOT EXISTS finance_entries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  day DATE NOT NULL,
  kind VARCHAR(16) NOT NULL CHECK (kind IN ('batch','closing','tax','labor','operating')),
  note VARCHAR(250) NOT NULL,
  amount NUMERIC(15,0) NOT NULL CHECK (amount >= 0),
  live_grams INTEGER NOT NULL DEFAULT 0,
  usable_grams INTEGER CHECK (usable_grams IS NULL OR (kind = 'batch' AND usable_grams BETWEEN 1 AND live_grams)),
  pig_count INTEGER NOT NULL DEFAULT 0,
  price_per_kg NUMERIC(15,0) NOT NULL DEFAULT 0,
  slaughter NUMERIC(15,0) NOT NULL DEFAULT 0,
  transport NUMERIC(15,0) NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (live_grams >= 0 AND pig_count >= 0 AND price_per_kg >= 0 AND slaughter >= 0 AND transport >= 0),
  CHECK ((kind = 'batch' AND pig_count > 0 AND live_grams > 0 AND price_per_kg > 0 AND amount > 0)
    OR (kind <> 'batch' AND pig_count = 0 AND live_grams = 0 AND price_per_kg = 0
      AND slaughter = 0 AND transport = 0 AND (kind = 'closing' OR amount > 0)))
);
CREATE INDEX IF NOT EXISTS finance_entries_day_created_at_idx ON finance_entries (day, created_at);
CREATE UNIQUE INDEX IF NOT EXISTS finance_closing_day ON finance_entries(day) WHERE kind = 'closing';
