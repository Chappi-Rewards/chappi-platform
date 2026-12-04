CREATE TABLE IF NOT EXISTS shopper_shopping_lists (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id bigint NOT NULL REFERENCES users(id),
  name text NOT NULL DEFAULT 'My shopping list',
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'ordered', 'archived')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS shopper_shopping_list_items (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  list_id bigint NOT NULL REFERENCES shopper_shopping_lists(id) ON DELETE CASCADE,
  product_id bigint NOT NULL REFERENCES master_products(id),
  quantity integer NOT NULL CHECK (quantity > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (list_id, product_id)
);
