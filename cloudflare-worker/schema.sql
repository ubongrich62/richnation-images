-- RichNation Mall — Cloudflare D1 schema
--
-- Replaces Firebase Realtime Database as the system of record. Firebase is kept
-- for Authentication only (email/password + Google) — every table below keys
-- a person by their Firebase uid (`firebase_uid`), and Workers verify a caller's
-- Firebase ID token, then look up that uid here to decide what they're allowed
-- to do. There are no Firebase custom claims to mint anymore: a role is just a
-- row existing in the matching table below.
--
-- Every column used in a WHERE/ORDER BY has an index, per the project's own
-- cost rule: no full-table scans from a Worker.

PRAGMA foreign_keys = ON;

-- ───────────────────────── People ─────────────────────────

CREATE TABLE customers (
  id              TEXT PRIMARY KEY,                 -- same as firebase_uid, kept as its own column for readability
  firebase_uid    TEXT NOT NULL UNIQUE,
  email           TEXT NOT NULL UNIQUE,
  name            TEXT,
  phone           TEXT,
  wallet_balance  INTEGER NOT NULL DEFAULT 0,        -- kobo (lowest currency unit) — only wallet-worker writes this
  points          INTEGER NOT NULL DEFAULT 0,        -- RichPoints — only wallet-worker writes this
  referral_code   TEXT UNIQUE,
  referred_by     TEXT REFERENCES customers(id),
  lifetime_spend  INTEGER NOT NULL DEFAULT 0,
  account_status  TEXT NOT NULL DEFAULT 'active',    -- active | suspended
  created_at      TEXT NOT NULL DEFAULT (datetime('now')),
  last_login_at   TEXT,
  wholesale_status    TEXT,                          -- added live: pending | approved | revoked, set via /customer/profile
  wholesale_business  TEXT,
  wholesale_reason    TEXT
);
CREATE INDEX idx_customers_referred_by ON customers(referred_by);
CREATE INDEX idx_customers_status ON customers(account_status);

CREATE TABLE customer_addresses (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  customer_id  TEXT NOT NULL REFERENCES customers(id),
  label        TEXT,
  line1        TEXT, city TEXT, state TEXT, country TEXT,
  lat REAL, lng REAL,
  is_default   INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_cust_addr_customer ON customer_addresses(customer_id);

CREATE TABLE customer_push_tokens (
  token        TEXT PRIMARY KEY,
  customer_id  TEXT NOT NULL REFERENCES customers(id),
  created_at   TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_cust_push_customer ON customer_push_tokens(customer_id);

CREATE TABLE vendors (
  id                  TEXT PRIMARY KEY,
  firebase_uid        TEXT NOT NULL UNIQUE,
  email               TEXT NOT NULL UNIQUE,
  store_name          TEXT NOT NULL,
  owner_name          TEXT,
  phone               TEXT,
  logo_url            TEXT,
  about               TEXT,
  delivery_method     TEXT NOT NULL DEFAULT 'richnation', -- self | richnation
  commission_rate     REAL,                                -- overrides the default from settings, if set
  bank_name           TEXT, bank_acct_no TEXT, bank_acct_name TEXT, bank_verified INTEGER NOT NULL DEFAULT 0,
  status              TEXT NOT NULL DEFAULT 'pending',     -- pending | active | suspended
  rejection_reason    TEXT,
  id_doc_url          TEXT, business_reg_url TEXT,
  created_at          TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_vendors_status ON vendors(status);

CREATE TABLE vendor_payouts (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  vendor_id   TEXT NOT NULL REFERENCES vendors(id),
  amount      INTEGER NOT NULL,
  period      TEXT,
  status      TEXT NOT NULL DEFAULT 'pending',
  paid_at     TEXT,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_vendor_payouts_vendor ON vendor_payouts(vendor_id);

CREATE TABLE staff (
  id                 TEXT PRIMARY KEY,
  firebase_uid       TEXT NOT NULL UNIQUE,
  email              TEXT NOT NULL UNIQUE,
  name               TEXT,
  phone              TEXT,
  role               TEXT NOT NULL,     -- ceo | general_manager | warehouse_manager | product_manager | accountant |
                                         -- hr_manager | logistics_manager | dispatch_rider | customer_service |
                                         -- marketer | social_media_manager | content_creator | graphic_designer
  access_level       TEXT NOT NULL,     -- exec | product_manager | accountant | hr | logistics | support | marketing
  status             TEXT NOT NULL DEFAULT 'pending_review', -- pending_review | active | suspended
  salary             INTEGER NOT NULL DEFAULT 0,
  salary_status      TEXT NOT NULL DEFAULT 'pending',
  points             INTEGER NOT NULL DEFAULT 0,
  strikes            INTEGER NOT NULL DEFAULT 0,
  dob TEXT, gender TEXT, address TEXT, state TEXT, lga TEXT,
  created_at         TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_staff_status ON staff(status);
CREATE INDEX idx_staff_role ON staff(role);

CREATE TABLE staff_tasks (
  id INTEGER PRIMARY KEY AUTOINCREMENT, staff_id TEXT NOT NULL REFERENCES staff(id),
  title TEXT, note TEXT, link TEXT, file_url TEXT,
  status TEXT NOT NULL DEFAULT 'open', created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_staff_tasks_staff ON staff_tasks(staff_id);

CREATE TABLE staff_submissions (
  id INTEGER PRIMARY KEY AUTOINCREMENT, staff_id TEXT NOT NULL REFERENCES staff(id),
  title TEXT, description TEXT, link TEXT, file_url TEXT,
  status TEXT NOT NULL DEFAULT 'pending', review_note TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_staff_submissions_staff ON staff_submissions(staff_id);
CREATE INDEX idx_staff_submissions_status ON staff_submissions(status);

CREATE TABLE staff_reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT, staff_id TEXT NOT NULL REFERENCES staff(id),
  body TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_staff_reports_staff ON staff_reports(staff_id);

CREATE TABLE staff_complaints (
  id INTEGER PRIMARY KEY AUTOINCREMENT, staff_id TEXT NOT NULL REFERENCES staff(id),
  body TEXT, status TEXT NOT NULL DEFAULT 'open', created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_staff_complaints_staff ON staff_complaints(staff_id);

CREATE TABLE staff_leave_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT, staff_id TEXT NOT NULL REFERENCES staff(id),
  start_date TEXT, end_date TEXT, reason TEXT,
  status TEXT NOT NULL DEFAULT 'pending', created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_staff_leave_staff ON staff_leave_requests(staff_id);

CREATE TABLE staff_salary_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT, staff_id TEXT NOT NULL REFERENCES staff(id),
  amount INTEGER NOT NULL, period TEXT, paid_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_staff_salary_staff ON staff_salary_history(staff_id);

CREATE TABLE staff_withdrawals (
  id INTEGER PRIMARY KEY AUTOINCREMENT, staff_id TEXT NOT NULL REFERENCES staff(id),
  amount INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'pending',
  requested_at TEXT NOT NULL DEFAULT (datetime('now')), processed_at TEXT
);
CREATE INDEX idx_staff_withdrawals_staff ON staff_withdrawals(staff_id);

CREATE TABLE riders (
  id                 TEXT PRIMARY KEY,
  firebase_uid       TEXT NOT NULL UNIQUE,
  email              TEXT NOT NULL UNIQUE,
  name               TEXT, phone TEXT, vehicle_type TEXT,
  status             TEXT NOT NULL DEFAULT 'pending_review', -- pending_review | active | suspended
  online             INTEGER NOT NULL DEFAULT 0,
  total_paid         INTEGER NOT NULL DEFAULT 0,
  points             INTEGER NOT NULL DEFAULT 0,
  strikes            INTEGER NOT NULL DEFAULT 0,
  bank_name TEXT, bank_acct_no TEXT, bank_acct_name TEXT, bank_verified INTEGER NOT NULL DEFAULT 0,
  created_at         TEXT NOT NULL DEFAULT (datetime('now')),
  rating_sum         INTEGER NOT NULL DEFAULT 0,      -- added live: aggregate post-delivery rating, avg = rating_sum/rating_count
  rating_count       INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_riders_status ON riders(status);
CREATE INDEX idx_riders_online ON riders(online);

-- Deliberately its own tiny table (see the architecture doc's cost note on the
-- old system reading the WHOLE rider collection — bank details and all — just
-- to plot a dot on a map). A tracking view reads only this.
CREATE TABLE rider_locations (
  rider_id    TEXT PRIMARY KEY REFERENCES riders(id),
  lat REAL, lng REAL, heading REAL,
  updated_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_rider_loc_updated ON rider_locations(updated_at);

CREATE TABLE rider_push_tokens (
  token TEXT PRIMARY KEY, rider_id TEXT NOT NULL REFERENCES riders(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_rider_push_rider ON rider_push_tokens(rider_id);

CREATE TABLE rider_complaints (
  id INTEGER PRIMARY KEY AUTOINCREMENT, rider_id TEXT NOT NULL REFERENCES riders(id),
  body TEXT, status TEXT NOT NULL DEFAULT 'open', created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_rider_complaints_rider ON rider_complaints(rider_id);

CREATE TABLE rider_leave_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT, rider_id TEXT NOT NULL REFERENCES riders(id),
  start_date TEXT, end_date TEXT, reason TEXT,
  status TEXT NOT NULL DEFAULT 'pending', created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_rider_leave_rider ON rider_leave_requests(rider_id);

CREATE TABLE rider_activity_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT, rider_id TEXT NOT NULL REFERENCES riders(id),
  action TEXT, order_id TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_rider_activity_rider ON rider_activity_log(rider_id);

CREATE TABLE logistics_vehicles (
  id INTEGER PRIMARY KEY AUTOINCREMENT, type TEXT,
  status TEXT NOT NULL DEFAULT 'idle', -- active | maintenance | idle
  assigned_rider_id TEXT REFERENCES riders(id),
  registered_at TEXT NOT NULL DEFAULT (datetime('now')),
  name TEXT -- added live: display name / plate number, e.g. "Bike 04"
);
CREATE INDEX idx_vehicles_rider ON logistics_vehicles(assigned_rider_id);

CREATE TABLE investors (
  id                 TEXT PRIMARY KEY,
  firebase_uid       TEXT NOT NULL UNIQUE,
  email              TEXT NOT NULL UNIQUE,
  name               TEXT, phone TEXT,
  investment_amount  INTEGER NOT NULL DEFAULT 0,  -- only wallet-worker writes this (via a verified top-up)
  tier               TEXT,
  plan_type          TEXT NOT NULL DEFAULT 'profit_share', -- profit_share | equity | fixed_return
  equity_percent     REAL,
  wallet_balance     INTEGER NOT NULL DEFAULT 0,
  status             TEXT NOT NULL DEFAULT 'pending_review',
  created_at         TEXT NOT NULL DEFAULT (datetime('now')),
  dob                TEXT,                          -- added live via ALTER TABLE, from the application form
  gender             TEXT,
  address            TEXT,
  state              TEXT,
  lga                TEXT,
  country            TEXT,
  note               TEXT,                          -- free-text note collected at application time
  bio                TEXT,                          -- admin-editable, not collected on the application form
  bank_name          TEXT, bank_acct_no TEXT, bank_acct_name TEXT, bank_verified INTEGER NOT NULL DEFAULT 0  -- added live, same convention as riders/vendors
);
CREATE INDEX idx_investors_status ON investors(status);

CREATE TABLE investor_switch_requests (
  id                 INTEGER PRIMARY KEY AUTOINCREMENT, investor_id TEXT NOT NULL REFERENCES investors(id),
  from_option        TEXT NOT NULL, to_option TEXT NOT NULL,
  current_amount     INTEGER NOT NULL,              -- kobo, snapshot of investment_amount at request time
  new_amount         INTEGER NOT NULL,               -- kobo
  top_up_payment_ref TEXT,                           -- Paystack ref for the top-up, if new_amount > current_amount
  payment_confirmed  INTEGER NOT NULL DEFAULT 0,     -- set true once the wallet worker re-verifies top_up_payment_ref with Paystack
  status             TEXT NOT NULL DEFAULT 'pending', -- pending | approved | denied
  created_at         TEXT NOT NULL DEFAULT (datetime('now')),
  resolved_at        TEXT
);
CREATE INDEX idx_investor_switch_requests_investor ON investor_switch_requests(investor_id);

CREATE TABLE investor_updates (
  id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT, body TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE investor_payouts (
  id INTEGER PRIMARY KEY AUTOINCREMENT, investor_id TEXT NOT NULL REFERENCES investors(id),
  amount INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'pending',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_investor_payouts_investor ON investor_payouts(investor_id);

CREATE TABLE investor_withdrawals (
  id INTEGER PRIMARY KEY AUTOINCREMENT, investor_id TEXT NOT NULL REFERENCES investors(id),
  amount INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'pending',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_investor_withdrawals_investor ON investor_withdrawals(investor_id);

-- ───────────────────────── Catalog ─────────────────────────

CREATE TABLE categories (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  image_url   TEXT,
  sort_order  INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_categories_sort ON categories(sort_order);

CREATE TABLE products (
  id                TEXT PRIMARY KEY,
  vendor_id         TEXT NOT NULL REFERENCES vendors(id),
  category_id       TEXT REFERENCES categories(id),
  name              TEXT NOT NULL,
  description       TEXT,
  sku               TEXT,
  price             INTEGER NOT NULL,            -- kobo
  sale_price        INTEGER,
  wholesale_tiers   TEXT,                        -- JSON: [{minQty, price}, ...]
  stock             INTEGER NOT NULL DEFAULT 0,
  low_stock_at      INTEGER NOT NULL DEFAULT 5,
  sold_count        INTEGER NOT NULL DEFAULT 0,
  video_url         TEXT,
  variants          TEXT,                        -- JSON: colours/sizes with their own stock + photo
  pickup_available  INTEGER NOT NULL DEFAULT 0,
  free_shipping     INTEGER NOT NULL DEFAULT 0,
  custom_badge      TEXT,
  preorder_note     TEXT,
  flash_sale        INTEGER NOT NULL DEFAULT 0,
  visible           INTEGER NOT NULL DEFAULT 0,   -- forced false until approved, same rule as before
  approval_status   TEXT NOT NULL DEFAULT 'pending',
  rejection_reason  TEXT,
  created_at        TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at        TEXT NOT NULL DEFAULT (datetime('now')),
  featured          INTEGER NOT NULL DEFAULT 0,   -- added live via ALTER TABLE, admin merchandising flags
  is_new            INTEGER NOT NULL DEFAULT 0,
  pod_eligible      INTEGER NOT NULL DEFAULT 0,   -- gates Pay on Delivery for this item, see podEligibleForCart in index.html
  sizes             TEXT,                         -- JSON: [{name, stock}, ...]
  dimensions        TEXT,                         -- JSON: {length, width, height, weight}
  specs             TEXT                          -- JSON: {key: value, ...}
);
CREATE INDEX idx_products_vendor ON products(vendor_id);
CREATE INDEX idx_products_category ON products(category_id);
CREATE INDEX idx_products_visible ON products(visible, approval_status);
CREATE INDEX idx_products_flash_sale ON products(flash_sale) WHERE flash_sale = 1;

CREATE TABLE product_images (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id  TEXT NOT NULL REFERENCES products(id),
  url         TEXT NOT NULL,
  sort_order  INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_product_images_product ON product_images(product_id);

-- One row per colour option a product is offered in (e.g. "White", "Black"),
-- each with its own photo the storefront swaps the main image to when the
-- customer taps that swatch. Optional — a product with no rows here just
-- shows no colour grid at all.
CREATE TABLE product_colors (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id  TEXT NOT NULL REFERENCES products(id),
  name        TEXT NOT NULL,
  image_url   TEXT,
  sort_order  INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_product_colors_product ON product_colors(product_id);

CREATE TABLE reviews (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id        TEXT NOT NULL REFERENCES products(id),
  customer_id       TEXT NOT NULL REFERENCES customers(id),
  rating            INTEGER NOT NULL,
  comment           TEXT,
  vendor_reply      TEXT,
  vendor_reply_at   TEXT,
  created_at        TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_reviews_product ON reviews(product_id);
CREATE INDEX idx_reviews_customer ON reviews(customer_id);

CREATE TABLE bundles (
  id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, product_ids TEXT, -- JSON array
  price INTEGER, active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE coupons (
  code TEXT PRIMARY KEY, discount_type TEXT, discount_value INTEGER,
  max_uses INTEGER, used_count INTEGER NOT NULL DEFAULT 0,
  expires_at TEXT, active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE seasonal_promos (
  id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, banner_url TEXT,
  starts_at TEXT, ends_at TEXT, active INTEGER NOT NULL DEFAULT 1
);

-- ───────────────────────── Orders ─────────────────────────

CREATE TABLE orders (
  id                  TEXT PRIMARY KEY,              -- tracking number
  customer_id         TEXT NOT NULL REFERENCES customers(id),
  subtotal            INTEGER NOT NULL,
  discount            INTEGER NOT NULL DEFAULT 0,
  total               INTEGER NOT NULL,
  pay_method          TEXT NOT NULL,                 -- card | bank | ussd | wallet | pod | free
  payment_status      TEXT NOT NULL DEFAULT 'pending', -- pending | confirmed | failed
  paystack_reference  TEXT,
  pod_balance         INTEGER NOT NULL DEFAULT 0,
  pod_balance_collected INTEGER NOT NULL DEFAULT 0,
  delivery_stage      TEXT NOT NULL DEFAULT 'placed', -- placed | assigned | picked_up | in_transit | arrived | delivered | cancelled
  rider_id            TEXT REFERENCES riders(id),
  delivery_address    TEXT,  -- JSON snapshot at order time
  delivery_lat REAL, delivery_lng REAL,
  points_redeemed       INTEGER NOT NULL DEFAULT 0,
  cancelled_reason    TEXT,
  hold_expires_at     TEXT,  -- set for card/bank/ussd/pod orders only; stock is held (not yet taken) until payment confirms or this passes
  created_at          TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at          TEXT NOT NULL DEFAULT (datetime('now')),
  rider_rated         INTEGER NOT NULL DEFAULT 0  -- added live: set once the customer rates this delivery, blocks a second rating
);
CREATE INDEX idx_orders_customer ON orders(customer_id);
CREATE INDEX idx_orders_rider ON orders(rider_id);
CREATE INDEX idx_orders_stage ON orders(delivery_stage);
CREATE INDEX idx_orders_created ON orders(created_at);

CREATE TABLE order_items (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id      TEXT NOT NULL REFERENCES orders(id),
  product_id    TEXT NOT NULL REFERENCES products(id),
  vendor_id     TEXT NOT NULL REFERENCES vendors(id),  -- denormalized so a vendor's order view never scans every order
  name_snapshot TEXT NOT NULL,
  price_snapshot INTEGER NOT NULL,
  quantity      INTEGER NOT NULL,
  variant       TEXT   -- JSON
);
CREATE INDEX idx_order_items_order ON order_items(order_id);
CREATE INDEX idx_order_items_vendor ON order_items(vendor_id);

CREATE TABLE order_timeline (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id    TEXT NOT NULL REFERENCES orders(id),
  stage       TEXT NOT NULL,
  note        TEXT,
  created_by  TEXT,  -- uid of whoever caused the change
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_order_timeline_order ON order_timeline(order_id);

CREATE TABLE delivery_fees (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  region TEXT NOT NULL,     -- a Nigerian state, or an international country name
  region_type TEXT NOT NULL, -- state | international
  fee INTEGER NOT NULL
);
CREATE UNIQUE INDEX idx_delivery_fees_region ON delivery_fees(region, region_type);

-- ───────────────────────── Money (wallet-worker is the only writer) ─────────────────────────

-- One unified ledger across every account type, instead of five separate
-- Firebase collections — same source-of-truth rule, simpler to audit.
CREATE TABLE wallet_transactions (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  account_type    TEXT NOT NULL,   -- customer | vendor | staff | rider | investor
  account_id      TEXT NOT NULL,
  txn_type        TEXT NOT NULL,   -- earn | spend | refund | topup | adjust | payout
  amount          INTEGER NOT NULL,    -- positive or negative, in kobo
  balance_after   INTEGER NOT NULL,
  reason          TEXT,
  reference       TEXT,            -- Paystack reference, where relevant
  created_at      TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_wallet_txn_account ON wallet_transactions(account_type, account_id);
CREATE INDEX idx_wallet_txn_reference ON wallet_transactions(reference);

CREATE TABLE wallet_issues (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  customer_id   TEXT NOT NULL REFERENCES customers(id),
  description   TEXT,
  -- pending | approved_awaiting_bank | processing | paid | declined | declined_mismatch | resolved
  -- (the old 'open'/'approved'/'declined' comment never matched admin.html's
  -- own action-button logic, which has always branched on 'pending' - every
  -- issue used to get created with status 'open' and so never showed any
  -- admin action button at all, until this was fixed alongside the
  -- refund-to-bank rebuild below.)
  status        TEXT NOT NULL DEFAULT 'pending',
  admin_reply   TEXT,
  created_at    TEXT NOT NULL DEFAULT (datetime('now')),
  amount                 INTEGER,  -- added live: kobo, only set for refund/wrong_topup types
  type                   TEXT,     -- added live: refund | wrong_topup | general
  bank_name              TEXT,     -- added live: customer-submitted bank details for a refund payout
  bank_acct_no           TEXT,
  bank_acct_name         TEXT,
  name_mismatch_attempts INTEGER NOT NULL DEFAULT 0  -- added live: 2 tries then stays declined_mismatch
);
CREATE INDEX idx_wallet_issues_customer ON wallet_issues(customer_id);
CREATE INDEX idx_wallet_issues_status ON wallet_issues(status);

-- Idempotency guards so a webhook or a retried request is never applied twice.
CREATE TABLE processed_payments (
  reference TEXT PRIMARY KEY, created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE processed_topups (
  reference TEXT PRIMARY KEY, created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- ───────────────────────── Chat & notifications (unified) ─────────────────────────

-- thread_id examples: 'support:<customerId or guestId>', 'order:<orderId>',
-- 'vendor:<vendorId>:<customerId>', 'vendor-admin:<vendorId>', 'rider-admin:<riderId>',
-- 'investor-founder:<investorId>', 'staff-general', 'staff-role:<role>', 'staff-dm:<idA>:<idB>'
CREATE TABLE chat_messages (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  thread_id   TEXT NOT NULL,
  sender_id   TEXT,
  sender_type TEXT,    -- customer | admin | vendor | staff | rider | investor | bot
  is_bot      INTEGER NOT NULL DEFAULT 0,
  body        TEXT NOT NULL,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_chat_thread_created ON chat_messages(thread_id, created_at);

-- recipient_type + recipient_id covers every portal's own notification feed
-- (recipient_id is NULL + recipient_type='admin' for a broadcast admin alert).
CREATE TABLE notifications (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  recipient_type TEXT NOT NULL,
  recipient_id   TEXT,
  title          TEXT,
  body           TEXT,
  data           TEXT,    -- JSON (e.g. {orderId, action})
  read           INTEGER NOT NULL DEFAULT 0,
  created_at     TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_notifications_recipient ON notifications(recipient_type, recipient_id, read);

CREATE TABLE admin_push_tokens (
  token TEXT PRIMARY KEY, created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- ───────────────────────── Admin / ops ─────────────────────────

CREATE TABLE admins (
  id            TEXT PRIMARY KEY,
  firebase_uid  TEXT NOT NULL UNIQUE,
  email         TEXT NOT NULL UNIQUE,
  name          TEXT,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE settings (
  key         TEXT PRIMARY KEY,
  value       TEXT NOT NULL   -- JSON-encoded; e.g. 'paystackPublicKey', 'podEligibleStates', 'commissionRateDefault'
);

CREATE TABLE activity_log (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_type  TEXT, actor_id TEXT, action TEXT, details TEXT, -- details JSON
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_activity_log_created ON activity_log(created_at);

CREATE TABLE announcements (
  id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT, body TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE announcement_reads (
  announcement_id INTEGER NOT NULL REFERENCES announcements(id),
  staff_id TEXT NOT NULL REFERENCES staff(id),
  read_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (announcement_id, staff_id)
);

CREATE TABLE newsletter_subscribers (
  email TEXT PRIMARY KEY, subscribed_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE deleted_products_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT, product_id TEXT, product_name TEXT,
  deleted_by TEXT, reason TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Daily aggregates, written incrementally by Workers as events happen —
-- never computed by scanning the whole orders/customers table on page load,
-- unlike the old investor.html "Live Mall Stats" view.
CREATE TABLE analytics_daily (
  date                TEXT PRIMARY KEY,   -- 'YYYY-MM-DD'
  revenue             INTEGER NOT NULL DEFAULT 0,
  order_count         INTEGER NOT NULL DEFAULT 0,
  visitor_count       INTEGER NOT NULL DEFAULT 0,
  unique_visitor_count INTEGER NOT NULL DEFAULT 0
);
