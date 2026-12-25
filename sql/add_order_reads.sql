-- One read receipt per admin/staff account and incoming order.
CREATE TABLE IF NOT EXISTS order_reads (
  order_id UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  reader_id UUID NOT NULL,
  PRIMARY KEY (order_id, reader_id)
);
