-- Apply before deploying the API. Older orders retain their original updated_at.
ALTER TABLE orders ADD COLUMN IF NOT EXISTS delivered_at TIMESTAMPTZ;
CREATE INDEX IF NOT EXISTS orders_delivered_at_idx ON orders (delivered_at);
