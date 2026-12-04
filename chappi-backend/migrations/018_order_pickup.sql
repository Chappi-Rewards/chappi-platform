CREATE TABLE IF NOT EXISTS orders (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  external_reference text,
  merchant_id bigint NOT NULL REFERENCES merchants(id),
  customer_user_id bigint NOT NULL REFERENCES users(id),
  channel text NOT NULL CHECK (channel IN ('pickup', 'delivery')),
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'accepted', 'packed', 'ready', 'on_the_way', 'delivered', 'cancelled', 'reversed')),
  amount_kobo bigint NOT NULL DEFAULT 0 CHECK (amount_kobo >= 0),
  payment_status text NOT NULL DEFAULT 'pending'
    CHECK (payment_status IN ('pending', 'held', 'paid', 'refunded')),
  accept_by timestamptz,
  accepted_at timestamptz,
  confirmed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (merchant_id, external_reference)
);

CREATE TABLE IF NOT EXISTS order_lines (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  order_id bigint NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  product_id bigint NOT NULL REFERENCES master_products(id),
  quantity integer NOT NULL CHECK (quantity > 0),
  unit_price_kobo bigint NOT NULL CHECK (unit_price_kobo >= 0),
  line_total_kobo bigint NOT NULL CHECK (line_total_kobo >= 0)
);
