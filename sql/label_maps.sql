-- =============================================================================
-- Label maps: Mongo Vietnamese strings ↔ SQL status codes
-- Use when migrating data or in the API layer.
-- =============================================================================

-- visibility status
--   'Hiển thị' → 'visible'
--   'Ẩn'       → 'hidden'

-- product status
--   'Đang bán'  → 'on_sale'
--   'Hết hàng'  → 'out_of_stock'
--   'Ngừng bán' → 'discontinued'
--   'Đã xóa'    → 'deleted'

CREATE OR REPLACE FUNCTION map_visibility_status(mongo_value TEXT)
RETURNS TEXT AS $$
  SELECT CASE lower(trim(mongo_value))
    WHEN 'ẩn' THEN 'hidden'
    WHEN 'hidden' THEN 'hidden'
    ELSE 'visible'
  END;
$$ LANGUAGE sql IMMUTABLE;

CREATE OR REPLACE FUNCTION map_product_status(mongo_value TEXT)
RETURNS TEXT AS $$
  SELECT CASE trim(mongo_value)
    WHEN 'Hết hàng' THEN 'out_of_stock'
    WHEN 'Ngừng bán' THEN 'discontinued'
    WHEN 'Đã xóa' THEN 'deleted'
    WHEN 'out_of_stock' THEN 'out_of_stock'
    WHEN 'discontinued' THEN 'discontinued'
    WHEN 'deleted' THEN 'deleted'
    ELSE 'on_sale'
  END;
$$ LANGUAGE sql IMMUTABLE;

CREATE OR REPLACE FUNCTION product_status_label(sql_value TEXT)
RETURNS TEXT AS $$
  SELECT CASE sql_value
    WHEN 'on_sale' THEN 'Đang bán'
    WHEN 'out_of_stock' THEN 'Hết hàng'
    WHEN 'discontinued' THEN 'Ngừng bán'
    WHEN 'deleted' THEN 'Đã xóa'
  END;
$$ LANGUAGE sql IMMUTABLE;

CREATE OR REPLACE FUNCTION visibility_status_label(sql_value TEXT)
RETURNS TEXT AS $$
  SELECT CASE sql_value
    WHEN 'visible' THEN 'Hiển thị'
    WHEN 'hidden' THEN 'Ẩn'
  END;
$$ LANGUAGE sql IMMUTABLE;
