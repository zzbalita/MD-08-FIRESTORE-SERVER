-- =============================================================================
-- FireStore (MD-08) — PostgreSQL schema
-- Mirrors existing MongoDB/Mongoose models with normalized relations.
-- Engine: PostgreSQL 14+
-- =============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- -----------------------------------------------------------------------------
-- Auth / accounts
-- -----------------------------------------------------------------------------

CREATE TABLE users (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  full_name       VARCHAR(255) NOT NULL,
  password        TEXT NOT NULL,                    -- bcrypt hash
  date_of_birth   DATE,
  gender          SMALLINT NOT NULL DEFAULT 0
                    CHECK (gender BETWEEN 0 AND 3), -- 0 unset, 1 male, 2 female, 3 other
  phone_number    VARCHAR(32) NOT NULL UNIQUE,
  street          TEXT,
  ward            TEXT,
  district        TEXT,
  province        TEXT,
  avatar_url      TEXT,
  google_id       VARCHAR(255) UNIQUE,
  role            SMALLINT NOT NULL DEFAULT 1
                    CHECK (role IN (0, 1)),         -- 0 admin (legacy), 1 user
  status          SMALLINT NOT NULL DEFAULT 1
                    CHECK (status IN (0, 1)),       -- 1 active, 0 locked (chat)
  is_account_locked BOOLEAN NOT NULL DEFAULT FALSE,
  is_online       BOOLEAN NOT NULL DEFAULT FALSE,
  last_seen       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  socket_id       TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE admins (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  username    VARCHAR(100) NOT NULL UNIQUE,
  password    TEXT NOT NULL,
  name        VARCHAR(255),
  email       VARCHAR(255) NOT NULL UNIQUE,
  phone       VARCHAR(32) NOT NULL UNIQUE,
  role        VARCHAR(50) NOT NULL DEFAULT 'admin',
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE staffs (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  username    VARCHAR(100) UNIQUE,
  name        VARCHAR(255) NOT NULL,
  email       VARCHAR(255) NOT NULL UNIQUE,
  phone       VARCHAR(32) NOT NULL UNIQUE,
  password    TEXT NOT NULL,
  role        VARCHAR(50) NOT NULL DEFAULT 'staff',
  status      VARCHAR(32) NOT NULL DEFAULT 'pending', -- pending | active | disabled
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE otp_codes (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  phone_number  VARCHAR(32) NOT NULL,
  code          VARCHAR(16) NOT NULL,
  expires_at    TIMESTAMPTZ NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_otp_phone ON otp_codes (phone_number);
CREATE INDEX idx_otp_expires ON otp_codes (expires_at);

-- -----------------------------------------------------------------------------
-- Catalog lookups (category / origin / package / description fields)
-- -----------------------------------------------------------------------------

CREATE TABLE categories (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name        VARCHAR(255) NOT NULL,
  slug        VARCHAR(255) NOT NULL UNIQUE,
  status      VARCHAR(32) NOT NULL DEFAULT 'visible', -- visible | hidden
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE origins (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name        VARCHAR(255) NOT NULL,
  slug        VARCHAR(255) UNIQUE,
  status      VARCHAR(32) NOT NULL DEFAULT 'visible', -- visible | hidden
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE packages (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name        VARCHAR(255) NOT NULL UNIQUE,  -- e.g. 500g, 1kg
  status      VARCHAR(32) NOT NULL DEFAULT 'visible', -- visible | hidden
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE description_fields (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name        VARCHAR(255) NOT NULL,
  slug        VARCHAR(255) UNIQUE,
  status      VARCHAR(32) NOT NULL DEFAULT 'visible', -- visible | hidden
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- -----------------------------------------------------------------------------
-- Products (normalized images, variations, description values)
-- -----------------------------------------------------------------------------

CREATE TABLE products (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name            VARCHAR(255) NOT NULL,
  image           TEXT,                          -- primary/cover image
  category_id     UUID REFERENCES categories (id) ON DELETE SET NULL,
  origin_id       UUID REFERENCES origins (id) ON DELETE SET NULL,
  -- Denormalized name snapshots (matches current Mongo string refs)
  category_name   VARCHAR(255),
  origin_name     VARCHAR(255),
  import_price    NUMERIC(14, 2) NOT NULL DEFAULT 0,
  price           NUMERIC(14, 2) NOT NULL,
  quantity        INTEGER NOT NULL DEFAULT 0,    -- sum of variation qty
  sold            INTEGER NOT NULL DEFAULT 0,
  status          VARCHAR(32) NOT NULL DEFAULT 'on_sale', -- on_sale | out_of_stock | discontinued | deleted
  is_featured     BOOLEAN NOT NULL DEFAULT FALSE,
  is_deleted      BOOLEAN NOT NULL DEFAULT FALSE,
  deleted_at      TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_products_price ON products (price);
CREATE INDEX idx_products_sold ON products (sold DESC);
CREATE INDEX idx_products_category ON products (category_id);
CREATE INDEX idx_products_origin ON products (origin_id);
CREATE INDEX idx_products_status ON products (status) WHERE is_deleted = FALSE;

CREATE TABLE product_images (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id  UUID NOT NULL REFERENCES products (id) ON DELETE CASCADE,
  url         TEXT NOT NULL,
  sort_order  INTEGER NOT NULL DEFAULT 0,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_product_images_product ON product_images (product_id);

CREATE TABLE product_variations (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id  UUID NOT NULL REFERENCES products (id) ON DELETE CASCADE,
  package_id  UUID REFERENCES packages (id) ON DELETE SET NULL,
  package_name VARCHAR(255) NOT NULL,            -- snapshot / Mongo string
  quantity    INTEGER NOT NULL DEFAULT 0 CHECK (quantity >= 0),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (product_id, package_name)
);

CREATE INDEX idx_product_variations_product ON product_variations (product_id);

CREATE TABLE product_description_values (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id            UUID NOT NULL REFERENCES products (id) ON DELETE CASCADE,
  description_field_id  UUID REFERENCES description_fields (id) ON DELETE SET NULL,
  field_name            VARCHAR(255) NOT NULL,  -- snapshot of DescriptionField.name
  value                 TEXT NOT NULL DEFAULT '',
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_product_desc_product ON product_description_values (product_id);

-- -----------------------------------------------------------------------------
-- Addresses
-- -----------------------------------------------------------------------------

CREATE TABLE addresses (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  full_name     VARCHAR(255) NOT NULL,
  phone_number  VARCHAR(32) NOT NULL,
  province      VARCHAR(255) NOT NULL,
  district      VARCHAR(255) NOT NULL,
  ward          VARCHAR(255) NOT NULL,
  street        TEXT NOT NULL,
  is_default    BOOLEAN NOT NULL DEFAULT FALSE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_addresses_user ON addresses (user_id);

-- At most one default address per user
CREATE UNIQUE INDEX uq_addresses_user_default
  ON addresses (user_id)
  WHERE is_default = TRUE;

-- -----------------------------------------------------------------------------
-- Cart (1 per user) + cart_items
-- -----------------------------------------------------------------------------

CREATE TABLE carts (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     UUID NOT NULL UNIQUE REFERENCES users (id) ON DELETE CASCADE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE cart_items (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  cart_id     UUID NOT NULL REFERENCES carts (id) ON DELETE CASCADE,
  product_id  UUID NOT NULL REFERENCES products (id) ON DELETE CASCADE,
  name        VARCHAR(255) NOT NULL,             -- product name snapshot
  image       TEXT,
  package_name VARCHAR(255) NOT NULL,
  quantity    INTEGER NOT NULL CHECK (quantity >= 1),
  price       NUMERIC(14, 2) NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (cart_id, product_id, package_name)
);

CREATE INDEX idx_cart_items_cart ON cart_items (cart_id);

-- -----------------------------------------------------------------------------
-- Wishlist (1 per user) + wishlist_items
-- -----------------------------------------------------------------------------

CREATE TABLE wishlists (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     UUID NOT NULL UNIQUE REFERENCES users (id) ON DELETE CASCADE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE wishlist_items (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  wishlist_id UUID NOT NULL REFERENCES wishlists (id) ON DELETE CASCADE,
  product_id  UUID NOT NULL REFERENCES products (id) ON DELETE CASCADE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (wishlist_id, product_id)
);

CREATE INDEX idx_wishlist_items_wishlist ON wishlist_items (wishlist_id);

-- -----------------------------------------------------------------------------
-- Daily purchases and expenses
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

-- Orders + order_items (address + payment_info embedded as columns/JSONB)
-- -----------------------------------------------------------------------------

CREATE TABLE orders (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id           UUID NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
  -- Shipping address snapshot (from Mongo embedded address)
  ship_full_name    VARCHAR(255),
  ship_phone_number VARCHAR(32),
  ship_province     VARCHAR(255),
  ship_district     VARCHAR(255),
  ship_ward         VARCHAR(255),
  ship_street       TEXT,
  shipping_fee      NUMERIC(14, 2) NOT NULL,
  payment_method    VARCHAR(32) NOT NULL, -- cash | momo | vnpay
  total_amount      NUMERIC(14, 2) NOT NULL,
  status            VARCHAR(32) NOT NULL DEFAULT 'pending', -- pending | confirmed | delivered
  delivered_at      TIMESTAMPTZ,
  -- payment_info from Mongo
  payment_transaction_id TEXT,
  payment_pay_type  TEXT,
  payment_momo_response JSONB,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_orders_user ON orders (user_id);
CREATE INDEX idx_orders_status ON orders (status);
CREATE INDEX idx_orders_created ON orders (created_at DESC);
CREATE INDEX orders_delivered_at_idx ON orders (delivered_at);

CREATE TABLE order_items (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id      UUID NOT NULL REFERENCES orders (id) ON DELETE CASCADE,
  product_id    UUID REFERENCES products (id) ON DELETE SET NULL,
  name          VARCHAR(255) NOT NULL,           -- snapshot
  image         TEXT,
  package_name  VARCHAR(255),
  quantity      INTEGER NOT NULL CHECK (quantity >= 1),
  price         NUMERIC(14, 2) NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_order_items_order ON order_items (order_id);
CREATE INDEX idx_order_items_product ON order_items (product_id);

-- -----------------------------------------------------------------------------
-- Payments
-- -----------------------------------------------------------------------------

CREATE TABLE payments (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id         UUID NOT NULL REFERENCES orders (id) ON DELETE CASCADE,
  user_id          UUID NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
  amount           NUMERIC(14, 2) NOT NULL,
  payment_type     VARCHAR(50) NOT NULL DEFAULT 'VNPay',
  status           VARCHAR(32) NOT NULL DEFAULT 'pending', -- pending | completed | failed | cancelled
  transaction_ref  TEXT,
  response_data    JSONB,
  payment_date     TIMESTAMPTZ,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_payments_order ON payments (order_id);
CREATE INDEX idx_payments_user ON payments (user_id);
CREATE INDEX idx_payments_status ON payments (status);

-- -----------------------------------------------------------------------------
-- Comments / reviews (1 per user per product)
-- -----------------------------------------------------------------------------

CREATE TABLE comments (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id  UUID NOT NULL REFERENCES products (id) ON DELETE CASCADE,
  user_id     UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  rating      SMALLINT NOT NULL CHECK (rating BETWEEN 1 AND 5),
  content     TEXT NOT NULL DEFAULT '',
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (product_id, user_id)
);

CREATE INDEX idx_comments_product ON comments (product_id);
CREATE INDEX idx_comments_user ON comments (user_id);

-- -----------------------------------------------------------------------------
-- Notifications
-- -----------------------------------------------------------------------------

CREATE TABLE notifications (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  type          VARCHAR(32) NOT NULL DEFAULT 'system', -- order | promotion | system
  title         VARCHAR(255) NOT NULL,
  message       TEXT NOT NULL,
  order_id      UUID REFERENCES orders (id) ON DELETE SET NULL,
  image         TEXT,
  product_name  VARCHAR(255),
  read          BOOLEAN NOT NULL DEFAULT FALSE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_notifications_user ON notifications (user_id);
CREATE INDEX idx_notifications_user_unread ON notifications (user_id) WHERE read = FALSE;

-- -----------------------------------------------------------------------------
-- Vouchers (model exists; currently unused in routes)
-- -----------------------------------------------------------------------------

CREATE TABLE vouchers (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code             VARCHAR(64) NOT NULL UNIQUE,
  discount         NUMERIC(14, 2) NOT NULL,
  expiration_date  TIMESTAMPTZ NOT NULL,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- -----------------------------------------------------------------------------
-- Chat support (current system: chat_rooms + chat_messages)
-- Mixed Mongo IDs (guest strings) → TEXT columns + optional UUID FKs
-- -----------------------------------------------------------------------------

CREATE TABLE chat_rooms (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id         VARCHAR(255) NOT NULL UNIQUE,  -- e.g. userId_bot
  room_type       VARCHAR(32) NOT NULL DEFAULT 'bot', -- bot | admin
  user_id         UUID REFERENCES users (id) ON DELETE SET NULL,
  user_ref        TEXT NOT NULL,                 -- ObjectId/guest string snapshot
  target_id       TEXT NOT NULL,                 -- 'bot' or admin id string
  admin_id        UUID REFERENCES admins (id) ON DELETE SET NULL,
  status          VARCHAR(32) NOT NULL DEFAULT 'active', -- active | inactive | closed
  socket_room     VARCHAR(255) NOT NULL,
  last_activity   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  message_count   INTEGER NOT NULL DEFAULT 0,
  last_message_text         TEXT,
  last_message_sender_id    TEXT,
  last_message_sender_type  TEXT,
  last_message_at           TIMESTAMPTZ,
  metadata        JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_chat_rooms_user ON chat_rooms (user_id);
CREATE INDEX idx_chat_rooms_user_ref ON chat_rooms (user_ref);
CREATE INDEX idx_chat_rooms_type ON chat_rooms (room_type);
CREATE INDEX idx_chat_rooms_status ON chat_rooms (status);
CREATE INDEX idx_chat_rooms_activity ON chat_rooms (last_activity DESC);

CREATE TABLE chat_room_participants (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  chat_room_id  UUID NOT NULL REFERENCES chat_rooms (id) ON DELETE CASCADE,
  user_ref      TEXT NOT NULL,                   -- Mixed id as string
  user_type     VARCHAR(32) NOT NULL DEFAULT 'user', -- user | admin | guest
  socket_id     TEXT,
  joined_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_chat_participants_room ON chat_room_participants (chat_room_id);

CREATE TABLE chat_messages (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id         VARCHAR(255) NOT NULL,         -- matches chat_rooms.room_id
  chat_room_id    UUID REFERENCES chat_rooms (id) ON DELETE CASCADE,
  message         VARCHAR(2000) NOT NULL,
  sender_ref      TEXT NOT NULL,                 -- Mixed sender id
  sender_user_id  UUID REFERENCES users (id) ON DELETE SET NULL,
  sender_admin_id UUID REFERENCES admins (id) ON DELETE SET NULL,
  sender_type     VARCHAR(32) NOT NULL, -- user | admin | bot
  message_type    VARCHAR(32) NOT NULL DEFAULT 'text', -- text | image | file | system | suggestion
  bot_metadata    JSONB NOT NULL DEFAULT '{}'::jsonb,
  metadata        JSONB NOT NULL DEFAULT '{}'::jsonb,
  is_read         BOOLEAN NOT NULL DEFAULT FALSE,
  is_delivered    BOOLEAN NOT NULL DEFAULT FALSE,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_chat_messages_room ON chat_messages (room_id, created_at DESC);
CREATE INDEX idx_chat_messages_chat_room ON chat_messages (chat_room_id, created_at DESC);
CREATE INDEX idx_chat_messages_sender ON chat_messages (sender_ref, created_at DESC);
CREATE INDEX idx_chat_messages_unread ON chat_messages (room_id) WHERE is_read = FALSE;

-- Suggested products on bot messages (from bot_metadata.suggested_products)
CREATE TABLE chat_message_suggested_products (
  message_id  UUID NOT NULL REFERENCES chat_messages (id) ON DELETE CASCADE,
  product_id  UUID NOT NULL REFERENCES products (id) ON DELETE CASCADE,
  PRIMARY KEY (message_id, product_id)
);

-- -----------------------------------------------------------------------------
-- Presence / user_status
-- -----------------------------------------------------------------------------

CREATE TABLE user_statuses (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_ref      TEXT NOT NULL UNIQUE,            -- Mixed id as string
  user_id       UUID REFERENCES users (id) ON DELETE CASCADE,
  admin_id      UUID REFERENCES admins (id) ON DELETE CASCADE,
  user_type     VARCHAR(32) NOT NULL DEFAULT 'user', -- user | admin | bot
  is_online     BOOLEAN NOT NULL DEFAULT FALSE,
  last_activity TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_seen     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  socket_ids    TEXT[] NOT NULL DEFAULT '{}',
  active_rooms  TEXT[] NOT NULL DEFAULT '{}',
  device_info   TEXT,
  ip_address    VARCHAR(64),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_user_statuses_online ON user_statuses (is_online);
CREATE INDEX idx_user_statuses_activity ON user_statuses (last_activity DESC);
CREATE INDEX idx_user_statuses_type_online ON user_statuses (user_type, is_online);

-- -----------------------------------------------------------------------------
-- updated_at trigger helper
-- -----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION set_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_users_updated_at
  BEFORE UPDATE ON users FOR EACH ROW EXECUTE PROCEDURE set_updated_at();
CREATE TRIGGER trg_otp_updated_at
  BEFORE UPDATE ON otp_codes FOR EACH ROW EXECUTE PROCEDURE set_updated_at();
CREATE TRIGGER trg_categories_updated_at
  BEFORE UPDATE ON categories FOR EACH ROW EXECUTE PROCEDURE set_updated_at();
CREATE TRIGGER trg_origins_updated_at
  BEFORE UPDATE ON origins FOR EACH ROW EXECUTE PROCEDURE set_updated_at();
CREATE TRIGGER trg_packages_updated_at
  BEFORE UPDATE ON packages FOR EACH ROW EXECUTE PROCEDURE set_updated_at();
CREATE TRIGGER trg_description_fields_updated_at
  BEFORE UPDATE ON description_fields FOR EACH ROW EXECUTE PROCEDURE set_updated_at();
CREATE TRIGGER trg_products_updated_at
  BEFORE UPDATE ON products FOR EACH ROW EXECUTE PROCEDURE set_updated_at();
CREATE TRIGGER trg_product_variations_updated_at
  BEFORE UPDATE ON product_variations FOR EACH ROW EXECUTE PROCEDURE set_updated_at();
CREATE TRIGGER trg_product_desc_updated_at
  BEFORE UPDATE ON product_description_values FOR EACH ROW EXECUTE PROCEDURE set_updated_at();
CREATE TRIGGER trg_addresses_updated_at
  BEFORE UPDATE ON addresses FOR EACH ROW EXECUTE PROCEDURE set_updated_at();
CREATE TRIGGER trg_carts_updated_at
  BEFORE UPDATE ON carts FOR EACH ROW EXECUTE PROCEDURE set_updated_at();
CREATE TRIGGER trg_cart_items_updated_at
  BEFORE UPDATE ON cart_items FOR EACH ROW EXECUTE PROCEDURE set_updated_at();
CREATE TRIGGER trg_wishlists_updated_at
  BEFORE UPDATE ON wishlists FOR EACH ROW EXECUTE PROCEDURE set_updated_at();
CREATE TRIGGER trg_orders_updated_at
  BEFORE UPDATE ON orders FOR EACH ROW EXECUTE PROCEDURE set_updated_at();
CREATE TRIGGER trg_payments_updated_at
  BEFORE UPDATE ON payments FOR EACH ROW EXECUTE PROCEDURE set_updated_at();
CREATE TRIGGER trg_comments_updated_at
  BEFORE UPDATE ON comments FOR EACH ROW EXECUTE PROCEDURE set_updated_at();
CREATE TRIGGER trg_notifications_updated_at
  BEFORE UPDATE ON notifications FOR EACH ROW EXECUTE PROCEDURE set_updated_at();
CREATE TRIGGER trg_chat_rooms_updated_at
  BEFORE UPDATE ON chat_rooms FOR EACH ROW EXECUTE PROCEDURE set_updated_at();
CREATE TRIGGER trg_chat_messages_updated_at
  BEFORE UPDATE ON chat_messages FOR EACH ROW EXECUTE PROCEDURE set_updated_at();
CREATE TRIGGER trg_user_statuses_updated_at
  BEFORE UPDATE ON user_statuses FOR EACH ROW EXECUTE PROCEDURE set_updated_at();

-- Keep products.quantity in sync with sum of variations
CREATE OR REPLACE FUNCTION sync_product_quantity()
RETURNS TRIGGER AS $$
DECLARE
  pid UUID;
  total INTEGER;
BEGIN
  pid := COALESCE(NEW.product_id, OLD.product_id);
  SELECT COALESCE(SUM(quantity), 0) INTO total
  FROM product_variations WHERE product_id = pid;

  UPDATE products
  SET quantity = total,
      status = CASE
        WHEN status = 'discontinued' OR status = 'deleted' THEN status
        WHEN total <= 0 THEN 'out_of_stock'
        ELSE 'on_sale'
      END,
      updated_at = NOW()
  WHERE id = pid;

  RETURN COALESCE(NEW, OLD);
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_variations_sync_qty
  AFTER INSERT OR UPDATE OR DELETE ON product_variations
  FOR EACH ROW EXECUTE PROCEDURE sync_product_quantity();
-- One read receipt per admin/staff account and incoming order.
CREATE TABLE IF NOT EXISTS order_reads (
  order_id UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  reader_id UUID NOT NULL,
  PRIMARY KEY (order_id, reader_id)
);
