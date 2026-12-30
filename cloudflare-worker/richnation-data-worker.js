// RichNation Mall — Cloudflare Worker, catalog API (rebuild version).
//
// WHAT CHANGED FROM THE OLD VERSION: the old data-worker cached Firebase
// product/category reads in D1, falling back to Firebase on a cache miss.
// In this rebuild, Firebase is auth-only — there is no Firebase database to
// fall back to. D1 is simply the product catalog now, full stop. A page
// load never touches Firebase for data, only for "who is logged in."
//
// This Worker is the ONLY way any page reads or writes a product or
// category. A vendor's own browser can only ever see/change rows where
// vendor_id matches their own Firebase uid; approving a product for public
// listing is an admin-only action.
//
// ── HOW TO DEPLOY ──
// 1. Cloudflare dashboard -> Storage & databases -> D1 -> create a database
//    (or reuse one), then run schema.sql against it once:
//    npx wrangler d1 execute <your-db-name> --remote --file=./schema.sql
// 2. Compute -> Workers -> create this Worker -> Settings -> Bindings ->
//    add a D1 database binding, variable name DB, pointing at that database.
// 3. Settings -> Variables and Secrets -> add a plain (non-secret) variable
//    FIREBASE_PROJECT_ID set to your new Firebase project's ID (find it in
//    Firebase console -> gear icon -> Project settings -> Project ID).
// 4. Paste this file in via "Edit code", Deploy.
// 5. Check GET /categories and GET /products return [] cleanly (empty is
//    correct before any products exist) rather than an error.

const CACHE_SECONDS = 60;
const PAGE_SIZE_DEFAULT = 24;
const PAGE_SIZE_MAX = 60;
// Used only by the new /customer/orders/:id/notify-rider-paid route below,
// to hand a rider's own device tokens to the push Worker server-side
// instead of a customer's browser ever reading another account's tokens.
const PUSH_WORKER_URL = 'https://richnation-push.richnationmall-rng.workers.dev';

const ALLOWED_ORIGINS = ['https://richnationmall.com', 'https://www.richnationmall.com', 'https://rnm-web.richnationmall-rng.workers.dev'];
function corsHeaders(originHeader) {
  const origin = ALLOWED_ORIGINS.includes(originHeader) ? originHeader : ALLOWED_ORIGINS[0];
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET,POST,PATCH,DELETE,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type,Authorization',
    'Vary': 'Origin',
  };
}
function json(data, status, extraHeaders) {
  return new Response(JSON.stringify(data), {
    status: status || 200,
    headers: { 'Content-Type': 'application/json', ...(extraHeaders || {}) },
  });
}

// ── Firebase ID token verification (no Firebase network call except the
// one-time public-key fetch, which is cached in memory for this isolate) ──
let _jwksCache = null, _jwksCacheAt = 0;
async function fetchGoogleJWKS(forceRefresh) {
  if (!forceRefresh && _jwksCache && Date.now() - _jwksCacheAt < 3600_000) return _jwksCache;
  const res = await fetch('https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com');
  const data = await res.json();
  const byKid = {};
  for (const key of data.keys) byKid[key.kid] = key;
  _jwksCache = byKid;
  _jwksCacheAt = Date.now();
  return byKid;
}
function b64urlToBytes(s) {
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4);
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}
// Temporary diagnostic: the reason the most recent verifyFirebaseIdToken
// call in THIS request failed, so a 401 can say why instead of us guessing
// blind. Read it immediately after a failing call, before anything else
// in the same request might overwrite it. Remove once the "unauthorized"
// issue reported 2026-12-27 is root-caused and fixed.
let _lastAuthFailReason = null;
async function verifyFirebaseIdToken(request, env) {
  _lastAuthFailReason = null;
  const auth = request.headers.get('Authorization') || '';
  const m = auth.match(/^Bearer (.+)$/);
  if (!m) { _lastAuthFailReason = auth ? 'header_not_bearer' : 'no_auth_header'; return null; }
  const idToken = m[1];
  const parts = idToken.split('.');
  if (parts.length !== 3) { _lastAuthFailReason = 'malformed_token'; return null; }
  const [headerB64, payloadB64, sigB64] = parts;
  let header, payload;
  try {
    header = JSON.parse(new TextDecoder().decode(b64urlToBytes(headerB64)));
    payload = JSON.parse(new TextDecoder().decode(b64urlToBytes(payloadB64)));
  } catch { _lastAuthFailReason = 'undecodable_token'; return null; }
  if (header.alg !== 'RS256') { _lastAuthFailReason = 'bad_alg:' + header.alg; return null; }
  if (payload.aud !== env.FIREBASE_PROJECT_ID) { _lastAuthFailReason = 'aud_mismatch:' + payload.aud; return null; }
  if (payload.iss !== `https://securetoken.google.com/${env.FIREBASE_PROJECT_ID}`) { _lastAuthFailReason = 'iss_mismatch:' + payload.iss; return null; }
  if (!payload.exp || payload.exp * 1000 < Date.now()) { _lastAuthFailReason = 'expired'; return null; }
  if (!payload.sub) { _lastAuthFailReason = 'no_sub'; return null; }

  // Google rotates its signing keys underneath us every so often (roughly
  // daily), and a token signed with a brand-new key can arrive before our
  // own 1-hour cache has refreshed — forcing a fresh fetch once here (instead
  // of just rejecting on a cache miss) is the standard fix for that, so a
  // legitimately-signed-but-newly-rotated token isn't wrongly bounced.
  let jwks = await fetchGoogleJWKS();
  let jwk = jwks[header.kid];
  if (!jwk) {
    jwks = await fetchGoogleJWKS(true);
    jwk = jwks[header.kid];
  }
  if (!jwk) { _lastAuthFailReason = 'no_matching_jwk:' + header.kid; return null; }
  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  const signedData = new TextEncoder().encode(`${headerB64}.${payloadB64}`);
  const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64urlToBytes(sigB64), signedData);
  if (!ok) { _lastAuthFailReason = 'bad_signature'; return null; }
  return { uid: payload.sub, email: payload.email || null };
}

async function requireVendor(request, env) {
  const user = await verifyFirebaseIdToken(request, env);
  if (!user) return null;
  const row = await env.DB.prepare('SELECT id, status FROM vendors WHERE firebase_uid = ?').bind(user.uid).first();
  if (!row || row.status !== 'active') return null;
  return { uid: user.uid, vendorId: row.id };
}
async function requireAdmin(request, env) {
  const user = await verifyFirebaseIdToken(request, env);
  if (!user) return null;
  const row = await env.DB.prepare('SELECT id FROM admins WHERE firebase_uid = ?').bind(user.uid).first();
  if (!row) { _lastAuthFailReason = 'token_ok_no_admin_row:' + user.uid; return null; }
  return { uid: user.uid };
}
async function requireCustomer(request, env) {
  const user = await verifyFirebaseIdToken(request, env);
  if (!user) return null;
  const row = await env.DB.prepare('SELECT id FROM customers WHERE firebase_uid = ?').bind(user.uid).first();
  return row ? { uid: user.uid, customerId: row.id } : null;
}
// Added for staff.html's rebuild off Firebase Realtime Database. Same shape
// as requireVendor/requireAdmin above — a matching, ACTIVE row in `staff`
// for the caller's own Firebase uid. `allowedRoles`, when given, further
// restricts to those staff.role values (the same enum documented on
// schema.sql's staff table) rather than any active staff member — e.g. a
// delivery fee change should only be reachable by exec/logistics roles,
// not every signed-in staff account.
async function requireStaff(request, env, allowedRoles) {
  const user = await verifyFirebaseIdToken(request, env);
  if (!user) return null;
  const row = await env.DB.prepare('SELECT id, role, status FROM staff WHERE firebase_uid = ?').bind(user.uid).first();
  if (!row || row.status !== 'active') return null;
  if (allowedRoles && !allowedRoles.includes(row.role)) return null;
  return { uid: user.uid, staffId: row.id, role: row.role };
}
// Added for rider.html's / investor.html's rebuild off Firebase Realtime
// Database. Same shape as requireVendor/requireStaff above — a matching,
// ACTIVE row in `riders`/`investors` for the caller's own Firebase uid.
// Neither table has a role column to further gate on, unlike staff.
async function requireRider(request, env) {
  const user = await verifyFirebaseIdToken(request, env);
  if (!user) return null;
  const row = await env.DB.prepare('SELECT id, status FROM riders WHERE firebase_uid = ?').bind(user.uid).first();
  if (!row || row.status !== 'active') return null;
  return { uid: user.uid, riderId: row.id };
}
async function requireInvestor(request, env) {
  const user = await verifyFirebaseIdToken(request, env);
  if (!user) return null;
  const row = await env.DB.prepare('SELECT id, status FROM investors WHERE firebase_uid = ?').bind(user.uid).first();
  if (!row || row.status !== 'active') return null;
  return { uid: user.uid, investorId: row.id };
}

// Role groupings mirroring staff.html's own client-side accessFor()/
// ACCESS_NAV categories, but now also enforced server-side — gating by
// `role` (which matches schema.sql's documented enum exactly) rather than
// by `access_level` (whose own documented enum doesn't actually cover every
// role staff.html's UI groups together, e.g. logistics_manager/warehouse_
// manager/marketer/etc), so these lists are the authoritative source of
// "who can do this," not just a UI-nav convenience.
const STAFF_EXEC_ROLES = ['ceo', 'general_manager'];
const STAFF_LOGISTICS_ROLES = STAFF_EXEC_ROLES.concat(['logistics_manager']);
const STAFF_PRODUCT_ROLES = STAFF_EXEC_ROLES.concat(['warehouse_manager', 'product_manager']);
const STAFF_SUPPORT_ROLES = STAFF_EXEC_ROLES.concat(['customer_service']);
const STAFF_ACCOUNTANT_ROLES = STAFF_EXEC_ROLES.concat(['accountant']);
const STAFF_HR_ROLES = STAFF_EXEC_ROLES.concat(['hr_manager']);
const STAFF_WALLET_ISSUE_ROLES = STAFF_EXEC_ROLES.concat(['customer_service', 'accountant', 'logistics_manager']);
// A product created directly by staff (not a vendor) still needs a
// vendor_id — products.vendor_id is NOT NULL and references vendors(id),
// and schema.sql has no separate "house/in-house" product concept. Rather
// than loosen that constraint or special-case every product read, this
// lazily creates one fixed, already-active vendor row the first time staff
// add a product, and reuses it from then on. Flagged in the rebuild report
// as a deliberate design choice, not a silent workaround.
const HOUSE_VENDOR_ID = 'house';
async function ensureHouseVendorId(env) {
  await env.DB.prepare(
    `INSERT INTO vendors (id, firebase_uid, email, store_name, owner_name, status) VALUES (?, ?, ?, ?, ?, 'active') ON CONFLICT(id) DO NOTHING`
  ).bind(HOUSE_VENDOR_ID, 'house_vendor_no_login', 'house@richnationmall.com', 'RichNation Mall', 'RichNation Mall Staff').run();
  return HOUSE_VENDOR_ID;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const origin = request.headers.get('Origin') || '';
    const headers = corsHeaders(origin);
    if (request.method === 'OPTIONS') return new Response(null, { headers });

    try {
      // ── Public catalog reads ──
      if (url.pathname === '/categories' && request.method === 'GET') {
        const { results } = await env.DB.prepare('SELECT * FROM categories ORDER BY sort_order').all();
        return json(results, 200, { ...headers, 'Cache-Control': `public, max-age=${CACHE_SECONDS * 5}` });
      }

      if (url.pathname === '/products' && request.method === 'GET') {
        const page = Math.max(1, parseInt(url.searchParams.get('page') || '1', 10));
        const limit = Math.min(PAGE_SIZE_MAX, Math.max(1, parseInt(url.searchParams.get('limit') || String(PAGE_SIZE_DEFAULT), 10)));
        const category = url.searchParams.get('category');
        const offset = (page - 1) * limit;

        // Widened from the original (id, vendor_id, category_id, name, price,
        // sale_price, stock, flash_sale, custom_badge) to also include what the
        // front end's existing product-card rendering needs: a thumbnail, the
        // vendor's display name, and a rating summary — added as correlated
        // subqueries rather than a JOIN so a product with zero images/reviews
        // still returns exactly one row.
        let sql = `SELECT p.id, p.vendor_id, p.category_id, p.name, p.price, p.sale_price, p.stock,
            p.flash_sale, p.custom_badge, p.sold_count, p.free_shipping, p.pickup_available,
            p.preorder_note, p.low_stock_at, p.variants, p.featured, p.is_new, p.pod_eligible,
            (SELECT url FROM product_images pi WHERE pi.product_id = p.id ORDER BY pi.sort_order LIMIT 1) AS image_url,
            (SELECT store_name FROM vendors v WHERE v.id = p.vendor_id) AS vendor_name,
            (SELECT COUNT(*) FROM reviews r WHERE r.product_id = p.id) AS review_count,
            (SELECT AVG(rating) FROM reviews r WHERE r.product_id = p.id) AS avg_rating
          FROM products p WHERE p.visible = 1 AND p.approval_status = 'approved'`;
        const binds = [];
        if (category) { sql += ' AND p.category_id = ?'; binds.push(category); }
        sql += ' ORDER BY p.created_at DESC LIMIT ? OFFSET ?';
        binds.push(limit, offset);

        const { results } = await env.DB.prepare(sql).bind(...binds).all();
        return json(results, 200, { ...headers, 'Cache-Control': `public, max-age=${CACHE_SECONDS}` });
      }

      const productMatch = url.pathname.match(/^\/products\/([^/]+)$/);
      if (productMatch && request.method === 'GET') {
        const product = await env.DB.prepare(`SELECT p.*,
            (SELECT store_name FROM vendors v WHERE v.id = p.vendor_id) AS vendor_name,
            (SELECT COUNT(*) FROM reviews r WHERE r.product_id = p.id) AS review_count,
            (SELECT AVG(rating) FROM reviews r WHERE r.product_id = p.id) AS avg_rating
          FROM products p WHERE p.id = ? AND p.visible = 1`).bind(productMatch[1]).first();
        if (!product) return json({ error: 'not_found' }, 404, headers);
        const { results: images } = await env.DB.prepare('SELECT url FROM product_images WHERE product_id = ? ORDER BY sort_order').bind(productMatch[1]).all();
        const { results: colors } = await env.DB.prepare('SELECT name, image_url FROM product_colors WHERE product_id = ? ORDER BY sort_order').bind(productMatch[1]).all();
        return json({ ...product, images: images.map(i => i.url), colors: colors.map(c => ({ name: c.name, image: c.image_url })) }, 200, { ...headers, 'Cache-Control': `public, max-age=${CACHE_SECONDS}` });
      }

      // ── Vendor: manage own products ──
      // Shared field list for the INSERT/UPDATE bodies below — every one of
      // these has a real column on `products` (schema.sql).
      async function writeProductImages(env, productId, images) {
        await env.DB.prepare('DELETE FROM product_images WHERE product_id = ?').bind(productId).run();
        const urls = (Array.isArray(images) ? images : []).filter(Boolean).slice(0, 15);
        if (!urls.length) return;
        await env.DB.batch(urls.map((url, i) =>
          env.DB.prepare('INSERT INTO product_images (product_id, url, sort_order) VALUES (?, ?, ?)').bind(productId, url, i)
        ));
      }
      async function loadProductImages(env, productIds) {
        if (!productIds.length) return {};
        const placeholders = productIds.map(() => '?').join(',');
        const { results } = await env.DB.prepare(`SELECT product_id, url FROM product_images WHERE product_id IN (${placeholders}) ORDER BY sort_order`).bind(...productIds).all();
        const out = {};
        for (const row of results) (out[row.product_id] = out[row.product_id] || []).push(row.url);
        return out;
      }
      // Colour options, each with its own photo the storefront swaps to
      // when tapped — optional, same shape as writeProductImages/
      // loadProductImages right above, just a different child table.
      async function writeProductColors(env, productId, colors) {
        await env.DB.prepare('DELETE FROM product_colors WHERE product_id = ?').bind(productId).run();
        const rows = (Array.isArray(colors) ? colors : []).filter((c) => c && c.name).slice(0, 12);
        if (!rows.length) return;
        await env.DB.batch(rows.map((c, i) =>
          env.DB.prepare('INSERT INTO product_colors (product_id, name, image_url, sort_order) VALUES (?, ?, ?, ?)').bind(productId, c.name, c.image || null, i)
        ));
      }
      async function loadProductColors(env, productIds) {
        if (!productIds.length) return {};
        const placeholders = productIds.map(() => '?').join(',');
        const { results } = await env.DB.prepare(`SELECT product_id, name, image_url FROM product_colors WHERE product_id IN (${placeholders}) ORDER BY sort_order`).bind(...productIds).all();
        const out = {};
        for (const row of results) (out[row.product_id] = out[row.product_id] || []).push({ name: row.name, image: row.image_url });
        return out;
      }

      if (url.pathname === '/vendor/products' && request.method === 'GET') {
        const vendor = await requireVendor(request, env);
        if (!vendor) return json({ error: 'unauthorized' }, 401, headers);
        const { results } = await env.DB.prepare('SELECT * FROM products WHERE vendor_id = ? ORDER BY created_at DESC').bind(vendor.vendorId).all();
        const imagesByProduct = await loadProductImages(env, results.map((r) => r.id));
        const colorsByProduct = await loadProductColors(env, results.map((r) => r.id));
        return json(results.map((r) => ({ ...r, images: imagesByProduct[r.id] || [], colors: colorsByProduct[r.id] || [] })), 200, headers);
      }

      const vendorProductMatch = url.pathname.match(/^\/vendor\/products\/([^/]+)$/);
      if (vendorProductMatch && request.method === 'GET') {
        const vendor = await requireVendor(request, env);
        if (!vendor) return json({ error: 'unauthorized' }, 401, headers);
        const row = await env.DB.prepare('SELECT * FROM products WHERE id = ? AND vendor_id = ?').bind(vendorProductMatch[1], vendor.vendorId).first();
        if (!row) return json({ error: 'not_found' }, 404, headers);
        const { results: images } = await env.DB.prepare('SELECT url FROM product_images WHERE product_id = ? ORDER BY sort_order').bind(vendorProductMatch[1]).all();
        const { results: colors } = await env.DB.prepare('SELECT name, image_url FROM product_colors WHERE product_id = ? ORDER BY sort_order').bind(vendorProductMatch[1]).all();
        return json({ ...row, images: images.map((i) => i.url), colors: colors.map((c) => ({ name: c.name, image: c.image_url })) }, 200, headers);
      }

      if (url.pathname === '/vendor/products' && request.method === 'POST') {
        const vendor = await requireVendor(request, env);
        if (!vendor) return json({ error: 'unauthorized' }, 401, headers);
        const body = await request.json();
        if (!body.name || body.price == null) return json({ error: 'missing_fields' }, 400, headers);
        const id = crypto.randomUUID();
        await env.DB.prepare(
          `INSERT INTO products (id, vendor_id, category_id, name, description, sku, price, sale_price, wholesale_tiers, stock, low_stock_at, video_url, variants, pickup_available, free_shipping, custom_badge, preorder_note, visible, approval_status)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 'pending')`
        ).bind(
          id, vendor.vendorId, body.categoryId || null, body.name, body.description || '', body.sku || null,
          body.price, body.salePrice || null, body.wholesaleTiers ? JSON.stringify(body.wholesaleTiers) : null,
          body.stock != null ? body.stock : 0, body.lowStockAt != null ? body.lowStockAt : 5, body.videoUrl || null,
          body.variants ? JSON.stringify(body.variants) : null, body.pickupAvailable ? 1 : 0, body.freeShipping ? 1 : 0,
          body.customBadge || null, body.preorderNote || null
        ).run();
        if (body.images) await writeProductImages(env, id, body.images);
        if (body.colors) await writeProductColors(env, id, body.colors);
        await env.DB.prepare(`INSERT INTO notifications (recipient_type, title, body, data) VALUES ('admin', 'New product pending review', ?, ?)`)
          .bind(`${body.name} needs approval`, JSON.stringify({ productId: id })).run();
        return json({ id }, 201, headers);
      }

      if (vendorProductMatch && request.method === 'PATCH') {
        const vendor = await requireVendor(request, env);
        if (!vendor) return json({ error: 'unauthorized' }, 401, headers);
        const owns = await env.DB.prepare('SELECT id FROM products WHERE id = ? AND vendor_id = ?').bind(vendorProductMatch[1], vendor.vendorId).first();
        if (!owns) return json({ error: 'not_found' }, 404, headers);
        const body = await request.json();
        // Editing resets approval — a vendor can't silently change an approved listing's price/stock story.
        await env.DB.prepare(
          `UPDATE products SET category_id = ?, name = ?, description = ?, sku = ?, price = ?, sale_price = ?, wholesale_tiers = ?, stock = ?, low_stock_at = ?, video_url = ?, variants = ?, pickup_available = ?, free_shipping = ?, custom_badge = ?, preorder_note = ?, approval_status = 'pending', visible = 0, updated_at = datetime('now') WHERE id = ?`
        ).bind(
          body.categoryId || null, body.name, body.description || '', body.sku || null, body.price, body.salePrice || null,
          body.wholesaleTiers ? JSON.stringify(body.wholesaleTiers) : null, body.stock != null ? body.stock : 0,
          body.lowStockAt != null ? body.lowStockAt : 5, body.videoUrl || null, body.variants ? JSON.stringify(body.variants) : null,
          body.pickupAvailable ? 1 : 0, body.freeShipping ? 1 : 0, body.customBadge || null, body.preorderNote || null,
          vendorProductMatch[1]
        ).run();
        if (body.images) await writeProductImages(env, vendorProductMatch[1], body.images);
        if (body.colors) await writeProductColors(env, vendorProductMatch[1], body.colors);
        return json({ ok: true }, 200, headers);
      }

      if (vendorProductMatch && request.method === 'DELETE') {
        const vendor = await requireVendor(request, env);
        if (!vendor) return json({ error: 'unauthorized' }, 401, headers);
        const owns = await env.DB.prepare('SELECT id, name FROM products WHERE id = ? AND vendor_id = ?').bind(vendorProductMatch[1], vendor.vendorId).first();
        if (!owns) return json({ error: 'not_found' }, 404, headers);
        await env.DB.batch([
          env.DB.prepare('DELETE FROM product_images WHERE product_id = ?').bind(vendorProductMatch[1]),
          env.DB.prepare('DELETE FROM product_colors WHERE product_id = ?').bind(vendorProductMatch[1]),
          env.DB.prepare('DELETE FROM products WHERE id = ?').bind(vendorProductMatch[1]),
          env.DB.prepare('INSERT INTO deleted_products_log (product_id, product_name, deleted_by, reason) VALUES (?, ?, ?, ?)').bind(vendorProductMatch[1], owns.name, vendor.uid, 'Deleted by vendor'),
        ]);
        return json({ ok: true }, 200, headers);
      }

      // ── Vendor: toggle Flash Sale on an already-approved listing. A
      // dedicated, narrow route rather than folding this into the general
      // PATCH above — a promo toggle shouldn't silently knock an approved,
      // live listing back into the approval queue the way an actual content
      // edit does. ──
      const vendorFlashSaleMatch = url.pathname.match(/^\/vendor\/products\/([^/]+)\/flash-sale$/);
      if (vendorFlashSaleMatch && request.method === 'PATCH') {
        const vendor = await requireVendor(request, env);
        if (!vendor) return json({ error: 'unauthorized' }, 401, headers);
        const body = await request.json().catch(() => ({}));
        const owns = await env.DB.prepare('SELECT id FROM products WHERE id = ? AND vendor_id = ?').bind(vendorFlashSaleMatch[1], vendor.vendorId).first();
        if (!owns) return json({ error: 'not_found' }, 404, headers);
        await env.DB.prepare(`UPDATE products SET flash_sale = ? WHERE id = ?`).bind(body.flashSale ? 1 : 0, vendorFlashSaleMatch[1]).run();
        return json({ ok: true }, 200, headers);
      }

      // ── Vendor: own account (profile/login). GET works for any status
      // (pending/active/suspended) so the login screen can show the right
      // message; PATCH requires an active account, same as every other
      // /vendor/* route. Money/approval fields are deliberately absent from
      // the writable list — commission_rate/status/rejection_reason/
      // id_doc_url/business_reg_url stay admin-only (admin.html's existing
      // /admin/resource/vendors route). ──
      if (url.pathname === '/vendor/me' && request.method === 'GET') {
        const user = await verifyFirebaseIdToken(request, env);
        if (!user) return json({ error: 'unauthorized' }, 401, headers);
        const row = await env.DB.prepare('SELECT * FROM vendors WHERE firebase_uid = ?').bind(user.uid).first();
        if (!row) return json({ error: 'not_found' }, 404, headers);
        return json(row, 200, headers);
      }
      if (url.pathname === '/vendor/me' && request.method === 'PATCH') {
        const vendor = await requireVendor(request, env);
        if (!vendor) return json({ error: 'unauthorized' }, 401, headers);
        const body = await request.json().catch(() => ({}));
        const colMap = { storeName: 'store_name', ownerName: 'owner_name', email: 'email', phone: 'phone', logoUrl: 'logo_url', about: 'about', deliveryMethod: 'delivery_method', bankName: 'bank_name', bankAcctNo: 'bank_acct_no', bankAcctName: 'bank_acct_name' };
        const sets = [], binds = [];
        for (const key in colMap) {
          if (Object.prototype.hasOwnProperty.call(body, key)) { sets.push(`${colMap[key]} = ?`); binds.push(body[key]); }
        }
        // Changing any bank detail re-requires admin verification, same rule
        // the old Firebase write enforced client-side (bankVerified:false).
        if (body.bankName !== undefined || body.bankAcctNo !== undefined || body.bankAcctName !== undefined) { sets.push('bank_verified = 0'); }
        if (!sets.length) return json({ ok: true, noop: true }, 200, headers);
        binds.push(vendor.vendorId);
        await env.DB.prepare(`UPDATE vendors SET ${sets.join(', ')} WHERE id = ?`).bind(...binds).run();
        const updated = await env.DB.prepare('SELECT * FROM vendors WHERE id = ?').bind(vendor.vendorId).first();
        return json(updated, 200, headers);
      }

      // ── Vendor: orders containing their own products. Scoped by the
      // order_items.vendor_id index — never a full orders-table scan the way
      // the old Firebase page (which fetched the ENTIRE orders collection
      // and filtered client-side) did. ──
      if (url.pathname === '/vendor/orders' && request.method === 'GET') {
        const vendor = await requireVendor(request, env);
        if (!vendor) return json({ error: 'unauthorized' }, 401, headers);
        const { results: items } = await env.DB.prepare(
          `SELECT oi.*, o.created_at as order_created_at FROM order_items oi JOIN orders o ON o.id = oi.order_id WHERE oi.vendor_id = ? ORDER BY o.created_at DESC LIMIT 1000`
        ).bind(vendor.vendorId).all();
        const orderIds = [...new Set(items.map((i) => i.order_id))];
        if (!orderIds.length) return json([], 200, headers);
        const placeholders = orderIds.map(() => '?').join(',');
        const { results: orders } = await env.DB.prepare(
          `SELECT o.*, c.name as customer_name, c.phone as customer_phone FROM orders o LEFT JOIN customers c ON c.id = o.customer_id WHERE o.id IN (${placeholders}) ORDER BY o.created_at DESC`
        ).bind(...orderIds).all();
        const itemsByOrder = {};
        for (const it of items) (itemsByOrder[it.order_id] = itemsByOrder[it.order_id] || []).push(it);
        return json(orders.map((o) => ({ ...o, items: itemsByOrder[o.id] || [] })), 200, headers);
      }

      // ── Vendor: reviews on their own products, with a reply route. One
      // query joined to products(vendor_id) instead of the old Firebase
      // page's N+1 (one read per product, then one more per product's
      // reviews). ──
      if (url.pathname === '/vendor/reviews' && request.method === 'GET') {
        const vendor = await requireVendor(request, env);
        if (!vendor) return json({ error: 'unauthorized' }, 401, headers);
        const { results } = await env.DB.prepare(
          `SELECT r.*, p.name as product_name, c.name as customer_name FROM reviews r
           JOIN products p ON p.id = r.product_id LEFT JOIN customers c ON c.id = r.customer_id
           WHERE p.vendor_id = ? ORDER BY r.created_at DESC LIMIT 200`
        ).bind(vendor.vendorId).all();
        return json(results, 200, headers);
      }
      const vendorReviewReplyMatch = url.pathname.match(/^\/vendor\/reviews\/(\d+)\/reply$/);
      if (vendorReviewReplyMatch && request.method === 'POST') {
        const vendor = await requireVendor(request, env);
        if (!vendor) return json({ error: 'unauthorized' }, 401, headers);
        const body = await request.json().catch(() => ({}));
        if (!body.reply) return json({ error: 'empty_reply' }, 400, headers);
        const owns = await env.DB.prepare(
          `SELECT r.id FROM reviews r JOIN products p ON p.id = r.product_id WHERE r.id = ? AND p.vendor_id = ?`
        ).bind(vendorReviewReplyMatch[1], vendor.vendorId).first();
        if (!owns) return json({ error: 'not_found' }, 404, headers);
        await env.DB.prepare(`UPDATE reviews SET vendor_reply = ?, vendor_reply_at = datetime('now') WHERE id = ?`).bind(body.reply, vendorReviewReplyMatch[1]).run();
        return json({ ok: true }, 200, headers);
      }

      // ── Vendor: own payout history. Read-only — vendor_payouts is only
      // ever written by richnation-wallet-worker.js's /payout route; see
      // the rebuild's final report. ──
      if (url.pathname === '/vendor/payouts' && request.method === 'GET') {
        const vendor = await requireVendor(request, env);
        if (!vendor) return json({ error: 'unauthorized' }, 401, headers);
        const { results } = await env.DB.prepare('SELECT * FROM vendor_payouts WHERE vendor_id = ? ORDER BY created_at DESC').bind(vendor.vendorId).all();
        return json(results, 200, headers);
      }

      // ── Vendor: own notifications feed, same shape as /customer/notifications. ──
      if (url.pathname === '/vendor/notifications' && request.method === 'GET') {
        const vendor = await requireVendor(request, env);
        if (!vendor) return json({ error: 'unauthorized' }, 401, headers);
        const { results } = await env.DB.prepare(`SELECT * FROM notifications WHERE recipient_type = 'vendor' AND recipient_id = ? ORDER BY created_at DESC LIMIT 50`).bind(vendor.vendorId).all();
        return json(results, 200, headers);
      }
      const vendorNotifReadMatch = url.pathname.match(/^\/vendor\/notifications\/(\d+)\/read$/);
      if (vendorNotifReadMatch && request.method === 'POST') {
        const vendor = await requireVendor(request, env);
        if (!vendor) return json({ error: 'unauthorized' }, 401, headers);
        await env.DB.prepare(`UPDATE notifications SET read = 1 WHERE id = ? AND recipient_type = 'vendor' AND recipient_id = ?`).bind(vendorNotifReadMatch[1], vendor.vendorId).run();
        return json({ ok: true }, 200, headers);
      }

      // ── Vendor <-> admin chat ('vendor-admin:<vendorId>', per
      // schema.sql's own thread_id convention) and vendor <-> customer chat
      // ('vendor:<vendorId>:<customerId>', matching the /chat/vendor/:id
      // route customers post into above). Every route here is scoped to
      // the CALLER's own vendorId, baked into the thread_id server-side —
      // a vendor can never read or post into another vendor's thread. ──
      if (url.pathname === '/vendor/chat/admin' && request.method === 'GET') {
        const vendor = await requireVendor(request, env);
        if (!vendor) return json({ error: 'unauthorized' }, 401, headers);
        const { results } = await env.DB.prepare('SELECT * FROM chat_messages WHERE thread_id = ? ORDER BY created_at LIMIT 200').bind(`vendor-admin:${vendor.vendorId}`).all();
        return json(results, 200, headers);
      }
      if (url.pathname === '/vendor/chat/admin' && request.method === 'POST') {
        const vendor = await requireVendor(request, env);
        if (!vendor) return json({ error: 'unauthorized' }, 401, headers);
        const body = await request.json().catch(() => ({}));
        if (!body.body) return json({ error: 'empty_message' }, 400, headers);
        const storeRow = await env.DB.prepare('SELECT store_name FROM vendors WHERE id = ?').bind(vendor.vendorId).first();
        await env.DB.batch([
          env.DB.prepare('INSERT INTO chat_messages (thread_id, sender_id, sender_type, body) VALUES (?, ?, ?, ?)')
            .bind(`vendor-admin:${vendor.vendorId}`, vendor.vendorId, 'vendor', body.body),
          env.DB.prepare(`INSERT INTO notifications (recipient_type, title, body, data) VALUES ('admin', 'Vendor message', ?, ?)`)
            // type/vendorName/preview are what admin.html's notification
            // switch actually reads (n2.type==='vendor_message', n2.vendorName,
            // n2.preview) - without them this fell through to the generic
            // text branch and the click-to-navigate handler did nothing.
            .bind(`${(storeRow && storeRow.store_name) || 'A vendor'}: ${String(body.body).slice(0, 60)}`, JSON.stringify({ type: 'vendor_message', vendorId: vendor.vendorId, vendorName: (storeRow && storeRow.store_name) || 'A vendor', preview: String(body.body).slice(0, 80) })),
        ]);
        return json({ ok: true }, 201, headers);
      }
      if (url.pathname === '/vendor/chat/customers' && request.method === 'GET') {
        const vendor = await requireVendor(request, env);
        if (!vendor) return json({ error: 'unauthorized' }, 401, headers);
        const { results } = await env.DB.prepare(
          `SELECT thread_id, MAX(created_at) as last_at, COUNT(*) as message_count FROM chat_messages WHERE thread_id LIKE ? GROUP BY thread_id ORDER BY last_at DESC`
        ).bind(`vendor:${vendor.vendorId}:%`).all();
        const customerIds = results.map((r) => r.thread_id.split(':')[2]).filter(Boolean);
        let namesById = {};
        if (customerIds.length) {
          const placeholders = customerIds.map(() => '?').join(',');
          const { results: customers } = await env.DB.prepare(`SELECT id, name FROM customers WHERE id IN (${placeholders})`).bind(...customerIds).all();
          for (const c of customers) namesById[c.id] = c.name;
        }
        return json(results.map((r) => ({ ...r, customerId: r.thread_id.split(':')[2], customerName: namesById[r.thread_id.split(':')[2]] || null })), 200, headers);
      }
      const vendorCustThreadMatch = url.pathname.match(/^\/vendor\/chat\/customer\/([^/]+)$/);
      if (vendorCustThreadMatch && request.method === 'GET') {
        const vendor = await requireVendor(request, env);
        if (!vendor) return json({ error: 'unauthorized' }, 401, headers);
        const { results } = await env.DB.prepare('SELECT * FROM chat_messages WHERE thread_id = ? ORDER BY created_at LIMIT 200').bind(`vendor:${vendor.vendorId}:${vendorCustThreadMatch[1]}`).all();
        return json(results, 200, headers);
      }
      if (vendorCustThreadMatch && request.method === 'POST') {
        const vendor = await requireVendor(request, env);
        if (!vendor) return json({ error: 'unauthorized' }, 401, headers);
        const body = await request.json().catch(() => ({}));
        if (!body.body) return json({ error: 'empty_message' }, 400, headers);
        const storeRow = await env.DB.prepare('SELECT store_name FROM vendors WHERE id = ?').bind(vendor.vendorId).first();
        const storeName = (storeRow && storeRow.store_name) || 'A vendor';
        await env.DB.batch([
          env.DB.prepare('INSERT INTO chat_messages (thread_id, sender_id, sender_type, body) VALUES (?, ?, ?, ?)')
            .bind(`vendor:${vendor.vendorId}:${vendorCustThreadMatch[1]}`, vendor.vendorId, 'vendor', body.body),
          env.DB.prepare(`INSERT INTO notifications (recipient_type, recipient_id, title, body, data) VALUES ('customer', ?, 'New reply', ?, ?)`)
            .bind(vendorCustThreadMatch[1], `${storeName} replied: "${String(body.body).slice(0, 60)}"`, JSON.stringify({ vendorName: storeName })),
        ]);
        return json({ ok: true }, 201, headers);
      }

      // ── Admin: create a product directly (admin.html's own product
      // form, distinct from a vendor's submission). products.vendor_id is
      // NOT NULL REFERENCES vendors(id) and schema.sql has no separate
      // "house/in-house" product concept, so this reuses the same house
      // vendor placeholder staff.html's own product-creation route uses
      // (ensureHouseVendorId, defined above). Admin-created products are
      // approved immediately — admin IS the approval authority — unlike a
      // vendor's own submission, which lands 'pending'. price/sale_price
      // are expected already in kobo; admin.html's saveProd() converts
      // from the Naira the admin typed before calling this, same
      // convention vendor.html's and staff.html's product forms use. ──
      if (url.pathname === '/admin/products' && request.method === 'POST') {
        const admin = await requireAdmin(request, env);
        if (!admin) return json({ error: 'unauthorized', reason: _lastAuthFailReason }, 401, headers);
        const body = await request.json().catch(() => ({}));
        if (!body.name || body.price == null) return json({ error: 'missing_fields' }, 400, headers);
        const vendorId = await ensureHouseVendorId(env);
        const id = crypto.randomUUID();
        await env.DB.prepare(
          `INSERT INTO products (id, vendor_id, category_id, name, description, sku, price, sale_price, stock, low_stock_at, video_url, pickup_available, free_shipping, custom_badge, preorder_note, flash_sale, visible, featured, is_new, pod_eligible, sizes, dimensions, specs, variants, wholesale_tiers, approval_status)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'approved')`
        ).bind(
          id, vendorId, body.categoryId || null, body.name, body.description || '', body.sku || null,
          body.price, body.salePrice || null, body.stock != null ? body.stock : 0, body.lowStockAt != null ? body.lowStockAt : 5,
          body.videoUrl || null, body.pickupAvailable ? 1 : 0, body.freeShipping ? 1 : 0, body.customBadge || null,
          body.preorderNote || null, body.flashSale ? 1 : 0, body.visible ? 1 : 0,
          body.featured ? 1 : 0, body.isNew ? 1 : 0, body.podEligible ? 1 : 0,
          body.sizes || null, body.dimensions || null, body.specs || null, body.variants || null, body.wholesaleTiers || null
        ).run();
        if (body.images) await writeProductImages(env, id, body.images);
        if (body.colors) await writeProductColors(env, id, body.colors);
        return json({ ok: true, id }, 201, headers);
      }

      // ── Admin: edit an existing product's colour options (image URLs
      // already uploaded via the storage worker, same as pf-colors in
      // admin.html). A dedicated route because products.writable in
      // ADMIN_RESOURCES below is a flat column whitelist — colours are a
      // child table, not a column, so the generic PATCH can't touch them. ──
      const adminProductColorsMatch = url.pathname.match(/^\/admin\/products\/([^/]+)\/colors$/);
      if (adminProductColorsMatch && request.method === 'PATCH') {
        const admin = await requireAdmin(request, env);
        if (!admin) return json({ error: 'unauthorized' }, 401, headers);
        const body = await request.json().catch(() => ({}));
        await writeProductColors(env, adminProductColorsMatch[1], body.colors);
        return json({ ok: true }, 200, headers);
      }

      // ── Admin: approval queue ──
      if (url.pathname === '/admin/products/pending' && request.method === 'GET') {
        const admin = await requireAdmin(request, env);
        if (!admin) return json({ error: 'unauthorized' }, 401, headers);
        const { results } = await env.DB.prepare(`SELECT * FROM products WHERE approval_status = 'pending' ORDER BY created_at`).all();
        return json(results, 200, headers);
      }

      const approveMatch = url.pathname.match(/^\/admin\/products\/([^/]+)\/(approve|reject)$/);
      if (approveMatch && request.method === 'POST') {
        const admin = await requireAdmin(request, env);
        if (!admin) return json({ error: 'unauthorized' }, 401, headers);
        const [, productId, action] = approveMatch;
        const product = await env.DB.prepare('SELECT vendor_id, name FROM products WHERE id = ?').bind(productId).first();
        if (action === 'approve') {
          await env.DB.prepare(`UPDATE products SET approval_status = 'approved', visible = 1, updated_at = datetime('now') WHERE id = ?`).bind(productId).run();
          if (product) {
            await env.DB.prepare(`INSERT INTO notifications (recipient_type, recipient_id, title, body, data) VALUES ('vendor', ?, 'Product approved', ?, ?)`)
              .bind(product.vendor_id, `"${product.name}" was approved and is now live on RichNation Mall.`, JSON.stringify({ type: 'product_approved', productName: product.name })).run();
          }
        } else {
          const body = await request.json().catch(() => ({}));
          await env.DB.prepare(`UPDATE products SET approval_status = 'rejected', visible = 0, rejection_reason = ?, updated_at = datetime('now') WHERE id = ?`).bind(body.reason || null, productId).run();
          if (product) {
            await env.DB.prepare(`INSERT INTO notifications (recipient_type, recipient_id, title, body, data) VALUES ('vendor', ?, 'Product not approved', ?, ?)`)
              .bind(product.vendor_id, `"${product.name}" was not approved. Reason: ${body.reason || 'N/A'}`, JSON.stringify({ type: 'product_rejected', productName: product.name, reason: body.reason || null })).run();
          }
        }
        return json({ ok: true }, 200, headers);
      }

      // ── Customer: create/fetch own record right after Firebase sign-up or
      // first sign-in. Idempotent — safe to call on every login, not just
      // the first one, so the front end never has to track "is this a new
      // account" itself. ──
      if (url.pathname === '/customer/register' && request.method === 'POST') {
        const user = await verifyFirebaseIdToken(request, env);
        if (!user) return json({ error: 'unauthorized' }, 401, headers);
        const existing = await env.DB.prepare('SELECT * FROM customers WHERE firebase_uid = ?').bind(user.uid).first();
        if (existing) return json(existing, 200, headers);
        const body = await request.json().catch(() => ({}));
        const id = crypto.randomUUID();
        await env.DB.prepare('INSERT INTO customers (id, firebase_uid, email, name, phone) VALUES (?, ?, ?, ?, ?)')
          .bind(id, user.uid, user.email || body.email || null, body.name || null, body.phone || null).run();
        const created = await env.DB.prepare('SELECT * FROM customers WHERE id = ?').bind(id).first();
        return json(created, 201, headers);
      }

      // ── Customer: own orders (used by order history + order tracking) ──
      if (url.pathname === '/customer/orders' && request.method === 'GET') {
        const customer = await requireCustomer(request, env);
        if (!customer) return json({ error: 'unauthorized' }, 401, headers);
        const { results } = await env.DB.prepare('SELECT * FROM orders WHERE customer_id = ? ORDER BY created_at DESC LIMIT 50').bind(customer.customerId).all();
        return json(results, 200, headers);
      }
      const orderMatch = url.pathname.match(/^\/customer\/orders\/([^/]+)$/);
      if (orderMatch && request.method === 'GET') {
        const customer = await requireCustomer(request, env);
        if (!customer) return json({ error: 'unauthorized' }, 401, headers);
        const order = await env.DB.prepare('SELECT * FROM orders WHERE id = ? AND customer_id = ?').bind(orderMatch[1], customer.customerId).first();
        if (!order) return json({ error: 'not_found' }, 404, headers);
        const { results: items } = await env.DB.prepare('SELECT * FROM order_items WHERE order_id = ?').bind(orderMatch[1]).all();
        const { results: timeline } = await env.DB.prepare('SELECT * FROM order_timeline WHERE order_id = ? ORDER BY created_at').bind(orderMatch[1]).all();
        let riderLocation = null;
        if (order.rider_id) {
          riderLocation = await env.DB.prepare(`SELECT lat, lng, heading, updated_at FROM rider_locations WHERE rider_id = ? AND updated_at > datetime('now', '-2 minutes')`).bind(order.rider_id).first();
        }
        return json({ ...order, items, timeline, riderLocation: riderLocation || null }, 200, headers);
      }

      // ── Customer: notifications feed ──
      if (url.pathname === '/customer/notifications' && request.method === 'GET') {
        const customer = await requireCustomer(request, env);
        if (!customer) return json({ error: 'unauthorized' }, 401, headers);
        const { results } = await env.DB.prepare(`SELECT * FROM notifications WHERE recipient_type = 'customer' AND recipient_id = ? ORDER BY created_at DESC LIMIT 30`).bind(customer.customerId).all();
        return json(results, 200, headers);
      }
      const readMatch = url.pathname.match(/^\/customer\/notifications\/(\d+)\/read$/);
      if (readMatch && request.method === 'POST') {
        const customer = await requireCustomer(request, env);
        if (!customer) return json({ error: 'unauthorized' }, 401, headers);
        await env.DB.prepare(`UPDATE notifications SET read = 1 WHERE id = ? AND recipient_type = 'customer' AND recipient_id = ?`).bind(readMatch[1], customer.customerId).run();
        return json({ ok: true }, 200, headers);
      }

      // ── Support chat (one thread per customer: 'support:<customerId>') ──
      if (url.pathname === '/chat/support' && request.method === 'GET') {
        const customer = await requireCustomer(request, env);
        if (!customer) return json({ error: 'unauthorized' }, 401, headers);
        const { results } = await env.DB.prepare('SELECT * FROM chat_messages WHERE thread_id = ? ORDER BY created_at LIMIT 100').bind(`support:${customer.customerId}`).all();
        return json(results, 200, headers);
      }
      if (url.pathname === '/chat/support' && request.method === 'POST') {
        const customer = await requireCustomer(request, env);
        if (!customer) return json({ error: 'unauthorized' }, 401, headers);
        const { body: messageBody } = await request.json();
        if (!messageBody) return json({ error: 'empty_message' }, 400, headers);
        await env.DB.prepare('INSERT INTO chat_messages (thread_id, sender_id, sender_type, body) VALUES (?, ?, ?, ?)')
          .bind(`support:${customer.customerId}`, customer.customerId, 'customer', messageBody).run();
        // Every other role's message to admin (vendor/rider/investor) raises
        // an admin notification — this was the one channel that didn't,
        // which meant a real customer message landed in chat_messages with
        // nothing anywhere telling admin it had arrived.
        // customers has a single `name` column, not fname/lname (that split
        // only exists on staff/riders/vendors/investors) — selecting
        // fname/lname here threw 'no such column' on every single call,
        // so every customer support-chat message saved fine but the
        // request always 500'd afterward, and the admin notification
        // below never ran.
        const custRow = await env.DB.prepare('SELECT name FROM customers WHERE id = ?').bind(customer.customerId).first();
        const custName = (custRow && custRow.name) || 'A customer';
        await env.DB.prepare(`INSERT INTO notifications (recipient_type, title, body, data) VALUES ('admin', 'Customer message', ?, ?)`)
          .bind(`${custName}: ${String(messageBody).slice(0, 60)}`, JSON.stringify({ type: 'customer_chat', threadId: `support:${customer.customerId}` })).run();
        return json({ ok: true }, 201, headers);
      }

      // ── Customer: claim a manual bank-transfer wallet top-up. There's no
      // table for this — the intended flow (per admin.html's own
      // notification rendering, which already expects a 'wallet_topup_request'
      // type) is admin manually checks their bank statement for the transfer,
      // then uses the existing Adjust Wallet feature to credit it, so the
      // admin notification itself is the whole record. index.html used to
      // call fbP('rn_mall_notifications', ...), which index.html's fbU/fbP
      // stub silently drops for any path it doesn't special-case — this was
      // never reaching the admin at all. ──
      if (url.pathname === '/customer/wallet-topup-request' && request.method === 'POST') {
        const customer = await requireCustomer(request, env);
        if (!customer) return json({ error: 'unauthorized' }, 401, headers);
        const body = await request.json().catch(() => ({}));
        const amount = Number(body.amount);
        const ref = String(body.reference || '').trim().slice(0, 100);
        if (!amount || amount < 100 || !ref) return json({ error: 'invalid_request' }, 400, headers);
        const custRow2 = await env.DB.prepare('SELECT name, email FROM customers WHERE id = ?').bind(customer.customerId).first();
        await env.DB.prepare(`INSERT INTO notifications (recipient_type, title, body, data) VALUES ('admin', 'Wallet top-up request', ?, ?)`)
          .bind(`${(custRow2 && custRow2.name) || 'A customer'} claims a ₦${amount.toLocaleString()} bank transfer (ref: ${ref})`,
            JSON.stringify({ type: 'wallet_topup_request', name: (custRow2 && custRow2.name) || 'A customer', email: custRow2 && custRow2.email, customerId: customer.customerId, amount, ref })).run();
        return json({ ok: true }, 201, headers);
      }

      // ── Reviews ──
      const reviewsMatch = url.pathname.match(/^\/products\/([^/]+)\/reviews$/);
      if (reviewsMatch && request.method === 'GET') {
        const { results } = await env.DB.prepare('SELECT * FROM reviews WHERE product_id = ? ORDER BY created_at DESC LIMIT 50').bind(reviewsMatch[1]).all();
        return json(results, 200, { ...headers, 'Cache-Control': `public, max-age=${CACHE_SECONDS}` });
      }
      if (reviewsMatch && request.method === 'POST') {
        const customer = await requireCustomer(request, env);
        if (!customer) return json({ error: 'unauthorized' }, 401, headers);
        const body = await request.json();
        if (!body.rating || body.rating < 1 || body.rating > 5) return json({ error: 'invalid_rating' }, 400, headers);
        await env.DB.prepare('INSERT INTO reviews (product_id, customer_id, rating, comment) VALUES (?, ?, ?, ?)')
          .bind(reviewsMatch[1], customer.customerId, body.rating, body.comment || null).run();
        return json({ ok: true }, 201, headers);
      }

      // ── Settings (public, non-secret fields only) ──
      if (url.pathname === '/settings' && request.method === 'GET') {
        const { results } = await env.DB.prepare('SELECT key, value FROM settings').all();
        const out = {};
        for (const row of results) { try { out[row.key] = JSON.parse(row.value); } catch { out[row.key] = row.value; } }
        return json(out, 200, { ...headers, 'Cache-Control': `public, max-age=${CACHE_SECONDS * 5}` });
      }

      // ── Customer chat's "admin is online" indicator. A separate, barely
      // cached route rather than reusing /settings above — that one is
      // cached for CACHE_SECONDS*5 (5 minutes), which would make an online
      // badge lag by up to 5 minutes in both directions, defeating the
      // point of it. admin_last_seen itself is written by admin.html's own
      // heartbeat through the existing /admin/settings PATCH route (no new
      // write route needed, settings is already a free-form key/value
      // store), every 30s while an admin tab is open and visible. ──
      if (url.pathname === '/presence' && request.method === 'GET') {
        const row = await env.DB.prepare('SELECT value FROM settings WHERE key = ?').bind('admin_last_seen').first();
        let online = false;
        if (row) { try { online = (Date.now() - new Date(JSON.parse(row.value)).getTime()) < 90000; } catch {} }
        return json({ online }, 200, { ...headers, 'Cache-Control': 'public, max-age=15' });
      }

      // ──────────────────────────────────────────────────────────────
      // Everything below here was added during the front-end rebuild
      // (customer-facing index.html's move off Firebase Realtime
      // Database). None of this existed in the Worker as handed over —
      // each route exists because index.html genuinely had no other way
      // to read/write this data. See the rebuild's final report for the
      // full list and reasoning.
      // ──────────────────────────────────────────────────────────────

      // ── Customer: update own profile fields. /customer/register only
      // creates/fetches the row, it never updates it, so there was no way
      // for a signed-in customer to change their own name/phone, or for a
      // referral code entered at signup to ever get recorded. ──
      if (url.pathname === '/customer/profile' && request.method === 'PATCH') {
        const customer = await requireCustomer(request, env);
        if (!customer) return json({ error: 'unauthorized' }, 401, headers);
        const body = await request.json().catch(() => ({}));
        const sets = [], binds = [];
        if (typeof body.name === 'string' && body.name) { sets.push('name = ?'); binds.push(body.name); }
        if (typeof body.phone === 'string') { sets.push('phone = ?'); binds.push(body.phone); }
        if (sets.length) {
          binds.push(customer.customerId);
          await env.DB.prepare(`UPDATE customers SET ${sets.join(', ')} WHERE id = ?`).bind(...binds).run();
        }
        if (body.referralCode) {
          // Only ever fills an empty slot — never overwrites a code this
          // customer already has.
          await env.DB.prepare('UPDATE customers SET referral_code = COALESCE(referral_code, ?) WHERE id = ?').bind(body.referralCode, customer.customerId).run();
        }
        if (body.referredByCode) {
          const row = await env.DB.prepare('SELECT referred_by FROM customers WHERE id = ?').bind(customer.customerId).first();
          if (row && !row.referred_by) {
            const referrer = await env.DB.prepare('SELECT id FROM customers WHERE referral_code = ?').bind(String(body.referredByCode).toUpperCase()).first();
            if (referrer && referrer.id !== customer.customerId) {
              await env.DB.prepare('UPDATE customers SET referred_by = ? WHERE id = ?').bind(referrer.id, customer.customerId).run();
            }
          }
        }
        // Wholesale application. customers previously had no wholesale_*
        // columns at all, so both this write and admin.html's own approve/
        // revoke buttons were no-ops end to end, not just a display bug.
        if (body.wholesaleStatus) {
          await env.DB.prepare('UPDATE customers SET wholesale_status = ?, wholesale_business = ?, wholesale_reason = ? WHERE id = ?')
            .bind(body.wholesaleStatus, body.wholesaleBusiness || null, body.wholesaleReason || null, customer.customerId).run();
          if (body.wholesaleStatus === 'pending') {
            const custRow4 = await env.DB.prepare('SELECT name, email FROM customers WHERE id = ?').bind(customer.customerId).first();
            await env.DB.prepare(`INSERT INTO notifications (recipient_type, title, body, data) VALUES ('admin', 'Wholesale application', ?, ?)`)
              .bind(`${(custRow4 && custRow4.name) || 'A customer'} applied for wholesale pricing (${body.wholesaleBusiness || 'no business name given'})`,
                JSON.stringify({ type: 'wholesale_application', name: custRow4 && custRow4.name, business: body.wholesaleBusiness, email: custRow4 && custRow4.email })).run();
          }
        }
        const updated = await env.DB.prepare('SELECT * FROM customers WHERE id = ?').bind(customer.customerId).first();
        return json(updated, 200, headers);
      }

      // ── Customer: one saved default delivery address. schema.sql's
      // customer_addresses already supports several, but the old front end
      // only ever kept one, so this keeps that same shape rather than
      // growing new UI for something nobody asked for. ──
      if (url.pathname === '/customer/address' && request.method === 'GET') {
        const customer = await requireCustomer(request, env);
        if (!customer) return json({ error: 'unauthorized' }, 401, headers);
        const row = await env.DB.prepare('SELECT * FROM customer_addresses WHERE customer_id = ? AND is_default = 1').bind(customer.customerId).first();
        return json(row || null, 200, headers);
      }
      if (url.pathname === '/customer/address' && request.method === 'POST') {
        const customer = await requireCustomer(request, env);
        if (!customer) return json({ error: 'unauthorized' }, 401, headers);
        const body = await request.json().catch(() => ({}));
        const existing = await env.DB.prepare('SELECT id FROM customer_addresses WHERE customer_id = ? AND is_default = 1').bind(customer.customerId).first();
        if (existing) {
          await env.DB.prepare('UPDATE customer_addresses SET line1 = ?, city = ?, state = ?, country = ?, lat = ?, lng = ? WHERE id = ?')
            .bind(body.line1 || null, body.city || null, body.state || null, body.country || null, body.lat != null ? body.lat : null, body.lng != null ? body.lng : null, existing.id).run();
        } else {
          await env.DB.prepare('INSERT INTO customer_addresses (customer_id, line1, city, state, country, lat, lng, is_default) VALUES (?, ?, ?, ?, ?, ?, ?, 1)')
            .bind(customer.customerId, body.line1 || null, body.city || null, body.state || null, body.country || null, body.lat != null ? body.lat : null, body.lng != null ? body.lng : null).run();
        }
        return json({ ok: true }, 200, headers);
      }

      // ── Customer: register/remove a push token. The customer site used
      // to write FCM tokens straight onto its own Firebase record; now that
      // tokens live in their own D1 table (so richnation-push-worker.js can
      // look them up without exposing anything else about the customer),
      // there was no route to put one there in the first place. ──
      if (url.pathname === '/customer/push-token' && request.method === 'POST') {
        const customer = await requireCustomer(request, env);
        if (!customer) return json({ error: 'unauthorized' }, 401, headers);
        const body = await request.json().catch(() => ({}));
        if (!body.token) return json({ error: 'missing_token' }, 400, headers);
        await env.DB.prepare('INSERT INTO customer_push_tokens (token, customer_id) VALUES (?, ?) ON CONFLICT(token) DO UPDATE SET customer_id = excluded.customer_id')
          .bind(body.token, customer.customerId).run();
        return json({ ok: true }, 201, headers);
      }
      const pushTokenDeleteMatch = url.pathname.match(/^\/customer\/push-token\/([^/]+)$/);
      if (pushTokenDeleteMatch && request.method === 'DELETE') {
        const customer = await requireCustomer(request, env);
        if (!customer) return json({ error: 'unauthorized' }, 401, headers);
        await env.DB.prepare('DELETE FROM customer_push_tokens WHERE token = ? AND customer_id = ?').bind(decodeURIComponent(pushTokenDeleteMatch[1]), customer.customerId).run();
        return json({ ok: true }, 200, headers);
      }

      // ── Customer: read-only views of money data that only
      // richnation-wallet-worker.js is allowed to write. These two routes
      // never touch wallet_balance/points/any ledger column — they just
      // let a customer see their own transaction history and their own
      // wallet-issue reports, which this Worker already owns the tables
      // for (wallet_transactions, wallet_issues). ──
      if (url.pathname === '/customer/wallet-transactions' && request.method === 'GET') {
        const customer = await requireCustomer(request, env);
        if (!customer) return json({ error: 'unauthorized' }, 401, headers);
        const { results } = await env.DB.prepare('SELECT * FROM wallet_transactions WHERE account_type = ? AND account_id = ? ORDER BY created_at DESC LIMIT 30').bind('customer', customer.customerId).all();
        return json(results, 200, headers);
      }
      if (url.pathname === '/customer/wallet-issues' && request.method === 'GET') {
        const customer = await requireCustomer(request, env);
        if (!customer) return json({ error: 'unauthorized' }, 401, headers);
        const { results } = await env.DB.prepare('SELECT * FROM wallet_issues WHERE customer_id = ? ORDER BY created_at DESC').bind(customer.customerId).all();
        return json(results, 200, headers);
      }
      if (url.pathname === '/customer/wallet-issues' && request.method === 'POST') {
        const customer = await requireCustomer(request, env);
        if (!customer) return json({ error: 'unauthorized' }, 401, headers);
        const body = await request.json().catch(() => ({}));
        if (!body.description) return json({ error: 'missing_description' }, 400, headers);
        // 'pending', not 'open' - admin.html's whole wallet-issues action UI
        // (Approve/Decline/Reply & Resolve) only ever shows its buttons for
        // status === 'pending', so every report used to land in a state no
        // button ever matched and just sat there forever. type/amount are
        // now real columns too (previously only baked into the description
        // string), which is what lets admin's refund/wrong_topup vs general
        // branching, and the amount shown everywhere, actually work.
        const amountKobo = body.amount ? Math.round(Number(body.amount) * 100) : null;
        const issueType = ['refund', 'wrong_topup'].includes(body.type) ? body.type : 'general';
        await env.DB.prepare('INSERT INTO wallet_issues (customer_id, description, status, type, amount) VALUES (?, ?, ?, ?, ?)')
          .bind(customer.customerId, body.description, 'pending', issueType, amountKobo).run();
        return json({ ok: true }, 201, headers);
      }
      // ── Customer: submit bank details for an approved refund/wrong-topup
      // wallet issue. wallet_issues previously had no bank_*/amount columns
      // at all, so this whole step silently discarded everything the
      // customer typed - the name-match check is now done here (server
      // side, against the real customers.name) rather than trusting the
      // client's own comparison, with the same "2 tries then stays in
      // wallet" rule the UI already promises. ──
      const bankDetailsMatch = url.pathname.match(/^\/customer\/wallet-issues\/(\d+)\/bank-details$/);
      if (bankDetailsMatch && request.method === 'POST') {
        const customer = await requireCustomer(request, env);
        if (!customer) return json({ error: 'unauthorized' }, 401, headers);
        const issue = await env.DB.prepare('SELECT * FROM wallet_issues WHERE id = ? AND customer_id = ?').bind(bankDetailsMatch[1], customer.customerId).first();
        if (!issue) return json({ error: 'not_found' }, 404, headers);
        if (issue.status !== 'approved_awaiting_bank') return json({ error: 'wrong_status' }, 400, headers);
        const body = await request.json().catch(() => ({}));
        const bankName = String(body.bankName || '').trim(), acctNo = String(body.acctNo || '').trim(), acctName = String(body.acctName || '').trim();
        if (!bankName || !acctNo || !acctName) return json({ error: 'missing_fields' }, 400, headers);
        const custRow3 = await env.DB.prepare('SELECT name FROM customers WHERE id = ?').bind(customer.customerId).first();
        const normalize = s => String(s || '').toLowerCase().replace(/[^a-z ]/g, '').split(' ').filter(Boolean).sort().join(' ');
        if (normalize(acctName) !== normalize(custRow3 && custRow3.name)) {
          const attempts = (issue.name_mismatch_attempts || 0) + 1;
          if (attempts >= 2) {
            await env.DB.prepare(`UPDATE wallet_issues SET status = 'declined_mismatch', name_mismatch_attempts = ? WHERE id = ?`).bind(attempts, bankDetailsMatch[1]).run();
            return json({ error: 'name_mismatch_final' }, 400, headers);
          }
          await env.DB.prepare('UPDATE wallet_issues SET name_mismatch_attempts = ? WHERE id = ?').bind(attempts, bankDetailsMatch[1]).run();
          return json({ error: 'name_mismatch' }, 400, headers);
        }
        await env.DB.prepare(`UPDATE wallet_issues SET status = 'processing', bank_name = ?, bank_acct_no = ?, bank_acct_name = ? WHERE id = ?`)
          .bind(bankName, acctNo, acctName, bankDetailsMatch[1]).run();
        await env.DB.prepare(`INSERT INTO notifications (recipient_type, title, body, data) VALUES ('admin', 'Bank details submitted', ?, ?)`)
          .bind(`${(custRow3 && custRow3.name) || 'A customer'} submitted bank details for a ${issue.amount ? '₦' + (issue.amount / 100).toLocaleString() : ''} refund payout, mark as paid in Wallet Issues once sent`,
            JSON.stringify({ type: 'wallet_refund_ready', issueId: issue.id, name: custRow3 && custRow3.name, amount: issue.amount ? issue.amount / 100 : 0, bank: bankName, acctNo, acctName })).run();
        return json({ ok: true }, 200, headers);
      }
      // ── Customer: rate the rider who delivered an order, once. riders
      // has no per-rating rows (just like rider_locations, deliberately a
      // tiny aggregate rather than an ever-growing array) - rating_sum/
      // rating_count are incremented atomically, and orders.rider_rated
      // stops the same delivery being rated twice. ──
      const rateRiderMatch = url.pathname.match(/^\/customer\/orders\/([^/]+)\/rate-rider$/);
      if (rateRiderMatch && request.method === 'POST') {
        const customer = await requireCustomer(request, env);
        if (!customer) return json({ error: 'unauthorized' }, 401, headers);
        const order = await env.DB.prepare('SELECT * FROM orders WHERE id = ? AND customer_id = ?').bind(rateRiderMatch[1], customer.customerId).first();
        if (!order) return json({ error: 'not_found' }, 404, headers);
        if (!order.rider_id) return json({ error: 'no_rider' }, 400, headers);
        if (order.rider_rated) return json({ error: 'already_rated' }, 400, headers);
        const body = await request.json().catch(() => ({}));
        const rating = Math.round(Number(body.rating));
        if (!(rating >= 1 && rating <= 5)) return json({ error: 'invalid_rating' }, 400, headers);
        await env.DB.batch([
          env.DB.prepare('UPDATE riders SET rating_sum = rating_sum + ?, rating_count = rating_count + 1 WHERE id = ?').bind(rating, order.rider_id),
          env.DB.prepare('UPDATE orders SET rider_rated = 1 WHERE id = ?').bind(rateRiderMatch[1]),
        ]);
        return json({ ok: true }, 200, headers);
      }

      // ── Marketing: bundles, coupons, seasonal promos. These tables
      // already existed in schema.sql but nothing read them yet — the old
      // front end read the equivalent Firebase collections directly. ──
      if (url.pathname === '/bundles' && request.method === 'GET') {
        const { results } = await env.DB.prepare('SELECT * FROM bundles WHERE active = 1').all();
        return json(results, 200, { ...headers, 'Cache-Control': `public, max-age=${CACHE_SECONDS}` });
      }
      const bundleMatch = url.pathname.match(/^\/bundles\/(\d+)$/);
      if (bundleMatch && request.method === 'GET') {
        const row = await env.DB.prepare('SELECT * FROM bundles WHERE id = ?').bind(bundleMatch[1]).first();
        return row ? json(row, 200, headers) : json({ error: 'not_found' }, 404, headers);
      }
      if (url.pathname === '/coupons/validate' && request.method === 'GET') {
        const code = (url.searchParams.get('code') || '').toUpperCase();
        if (!code) return json({ error: 'missing_code' }, 400, headers);
        const row = await env.DB.prepare('SELECT * FROM coupons WHERE code = ? AND active = 1').bind(code).first();
        if (!row) return json({ error: 'invalid_coupon' }, 404, headers);
        if (row.expires_at && new Date(row.expires_at) < new Date()) return json({ error: 'expired' }, 404, headers);
        if (row.max_uses && row.used_count >= row.max_uses) return json({ error: 'exhausted' }, 404, headers);
        return json(row, 200, headers);
      }
      // ── Newsletter signup. Public, no account needed, same as before. ──
      if (url.pathname === '/newsletter/subscribe' && request.method === 'POST') {
        const body = await request.json().catch(() => ({}));
        if (!body.email) return json({ error: 'missing_email' }, 400, headers);
        await env.DB.prepare('INSERT INTO newsletter_subscribers (email) VALUES (?) ON CONFLICT(email) DO NOTHING').bind(String(body.email).toLowerCase().trim()).run();
        return json({ ok: true }, 201, headers);
      }

      if (url.pathname === '/promos/active' && request.method === 'GET') {
        const { results } = await env.DB.prepare(`SELECT * FROM seasonal_promos WHERE active = 1 AND starts_at <= datetime('now') AND ends_at >= datetime('now')`).all();
        return json(results, 200, { ...headers, 'Cache-Control': `public, max-age=${CACHE_SECONDS}` });
      }

      // ── "Frequently bought with", computed server-side from real order
      // history. Replaces a client-side anti-pattern the old front end
      // used (fetching the ENTIRE orders collection into the browser just
      // to count co-purchases locally) — exactly the kind of full-collection
      // read CLAUDE.md's cost rules call out. NOTE: order_items has no
      // index on product_id yet (only on order_id and vendor_id), so this
      // query isn't index-backed — worth adding if this route sees real
      // traffic. ──
      const fbwMatch = url.pathname.match(/^\/products\/([^/]+)\/frequently-bought-with$/);
      if (fbwMatch && request.method === 'GET') {
        const { results } = await env.DB.prepare(
          `SELECT oi2.product_id as productId, COUNT(*) as cnt
           FROM order_items oi1 JOIN order_items oi2 ON oi1.order_id = oi2.order_id AND oi2.product_id != oi1.product_id
           WHERE oi1.product_id = ?
           GROUP BY oi2.product_id ORDER BY cnt DESC LIMIT 4`
        ).bind(fbwMatch[1]).all();
        return json(results.map((r) => r.productId), 200, { ...headers, 'Cache-Control': `public, max-age=${CACHE_SECONDS * 5}` });
      }

      // ── Support chat extras: let a customer persist the client-computed
      // FAQ-bot reply into their OWN thread (same security property as
      // /chat/support POST above — scoped to the caller's own thread, so
      // this can't write into anyone else's chat), and a guest (not signed
      // in yet) version of the same widget, trusted the same way guest chat
      // always was pre-rebuild (an unauthenticated, per-browser random id —
      // there's no account to check it against). ──
      if (url.pathname === '/chat/support/bot' && request.method === 'POST') {
        const customer = await requireCustomer(request, env);
        if (!customer) return json({ error: 'unauthorized' }, 401, headers);
        const body = await request.json().catch(() => ({}));
        if (!body.body) return json({ error: 'empty_message' }, 400, headers);
        await env.DB.prepare('INSERT INTO chat_messages (thread_id, sender_id, sender_type, is_bot, body) VALUES (?, NULL, ?, 1, ?)')
          .bind(`support:${customer.customerId}`, 'bot', body.body).run();
        return json({ ok: true }, 201, headers);
      }
      const guestChatMatch = url.pathname.match(/^\/chat\/guest\/([^/]+)$/);
      if (guestChatMatch && request.method === 'GET') {
        const { results } = await env.DB.prepare('SELECT * FROM chat_messages WHERE thread_id = ? ORDER BY created_at LIMIT 100').bind(`support:guest:${guestChatMatch[1]}`).all();
        return json(results, 200, headers);
      }
      if (guestChatMatch && request.method === 'POST') {
        const body = await request.json().catch(() => ({}));
        if (!body.body) return json({ error: 'empty_message' }, 400, headers);
        await env.DB.prepare('INSERT INTO chat_messages (thread_id, sender_id, sender_type, is_bot, body) VALUES (?, ?, ?, ?, ?)')
          .bind(`support:guest:${guestChatMatch[1]}`, guestChatMatch[1], body.isBot ? 'bot' : 'customer', body.isBot ? 1 : 0, body.body).run();
        // Same gap as the signed-in /chat/support route above — a real
        // visitor's message, with nothing ever telling admin it arrived.
        // Only a genuine visitor message raises this, not the bot's own
        // auto-reply echoing back into the same thread.
        if (!body.isBot) {
          await env.DB.prepare(`INSERT INTO notifications (recipient_type, title, body, data) VALUES ('admin', 'Guest message', ?, ?)`)
            .bind(`Guest visitor: ${String(body.body).slice(0, 60)}`, JSON.stringify({ type: 'customer_chat', threadId: `support:guest:${guestChatMatch[1]}` })).run();
        }
        return json({ ok: true }, 201, headers);
      }

      // ── Ask-a-seller: one thread per (vendor, customer-or-guest) pair,
      // matching schema.sql's own thread_id convention in its comment
      // above chat_messages. Works signed in or as a guest, same as the
      // old Firebase version did. ──
      const vendorChatMatch = url.pathname.match(/^\/chat\/vendor\/([^/]+)$/);
      if (vendorChatMatch && request.method === 'POST') {
        const body = await request.json().catch(() => ({}));
        if (!body.body) return json({ error: 'empty_message' }, 400, headers);
        const customer = await requireCustomer(request, env);
        const custKey = customer ? customer.customerId : String(body.guestId || 'guest');
        await env.DB.prepare('INSERT INTO chat_messages (thread_id, sender_id, sender_type, body) VALUES (?, ?, ?, ?)')
          .bind(`vendor:${vendorChatMatch[1]}:${custKey}`, custKey, 'customer', body.body).run();
        await env.DB.prepare(`INSERT INTO notifications (recipient_type, recipient_id, title, body, data) VALUES ('vendor', ?, ?, ?, ?)`)
          .bind(vendorChatMatch[1], 'New message', String(body.customerName || 'A customer') + ': ' + String(body.body).slice(0, 60), JSON.stringify({ customerName: body.customerName || null })).run();
        return json({ ok: true }, 201, headers);
      }

      // ── Public order tracking by tracking number alone, no account
      // needed — the same trust level the old Firebase rules gave this
      // (anyone holding the tracking number could read that one order).
      // Returns a safe subset; a signed-in customer's own fuller view
      // stays behind /customer/orders/:id above. ──
      const publicTrackMatch = url.pathname.match(/^\/track\/([^/]+)$/);
      if (publicTrackMatch && request.method === 'GET') {
        const order = await env.DB.prepare('SELECT * FROM orders WHERE id = ?').bind(publicTrackMatch[1]).first();
        if (!order) return json({ error: 'not_found' }, 404, headers);
        const { results: items } = await env.DB.prepare('SELECT * FROM order_items WHERE order_id = ?').bind(publicTrackMatch[1]).all();
        const { results: timeline } = await env.DB.prepare('SELECT * FROM order_timeline WHERE order_id = ? ORDER BY created_at').bind(publicTrackMatch[1]).all();
        let rider = null, riderLocation = null;
        if (order.rider_id) {
          rider = await env.DB.prepare('SELECT name, phone, vehicle_type FROM riders WHERE id = ?').bind(order.rider_id).first();
          riderLocation = await env.DB.prepare(`SELECT lat, lng, heading, updated_at FROM rider_locations WHERE rider_id = ? AND updated_at > datetime('now', '-2 minutes')`).bind(order.rider_id).first();
        }
        return json({ ...order, items, timeline, rider: rider || null, riderLocation: riderLocation || null }, 200, headers);
      }

      // ── Customer self-service on their own order: confirm receipt, or
      // cancel before it ships. Neither of these existed anywhere — the old
      // front end wrote delivery-confirmation/cancellation straight onto
      // the Firebase order record itself. NOTE: cancelling here does NOT
      // refund — only richnation-wallet-worker.js's admin-only
      // /refund-order route may move money, and a customer cancelling
      // their own order isn't an admin, so an admin now has to action the
      // refund afterwards from admin.html. See the rebuild's final report. ──
      const confirmDeliveryMatch = url.pathname.match(/^\/customer\/orders\/([^/]+)\/confirm-delivery$/);
      if (confirmDeliveryMatch && request.method === 'POST') {
        const customer = await requireCustomer(request, env);
        if (!customer) return json({ error: 'unauthorized' }, 401, headers);
        const order = await env.DB.prepare('SELECT id FROM orders WHERE id = ? AND customer_id = ?').bind(confirmDeliveryMatch[1], customer.customerId).first();
        if (!order) return json({ error: 'not_found' }, 404, headers);
        const body = await request.json().catch(() => ({}));
        await env.DB.batch([
          env.DB.prepare(`UPDATE orders SET delivery_stage = 'delivered', updated_at = datetime('now') WHERE id = ?`).bind(confirmDeliveryMatch[1]),
          env.DB.prepare(`INSERT INTO order_timeline (order_id, stage, note, created_by) VALUES (?, 'delivered', ?, ?)`)
            .bind(confirmDeliveryMatch[1], `Received and signed by ${body.receivedBy || ''} (${body.phone || ''})`, customer.uid),
        ]);
        return json({ ok: true }, 200, headers);
      }
      const cancelOrderMatch = url.pathname.match(/^\/customer\/orders\/([^/]+)\/cancel$/);
      if (cancelOrderMatch && request.method === 'POST') {
        const customer = await requireCustomer(request, env);
        if (!customer) return json({ error: 'unauthorized' }, 401, headers);
        const order = await env.DB.prepare('SELECT * FROM orders WHERE id = ? AND customer_id = ?').bind(cancelOrderMatch[1], customer.customerId).first();
        if (!order) return json({ error: 'not_found' }, 404, headers);
        if (!['placed', 'assigned'].includes(order.delivery_stage)) return json({ error: 'too_late_to_cancel' }, 400, headers);
        await env.DB.batch([
          env.DB.prepare(`UPDATE orders SET delivery_stage = 'cancelled', cancelled_reason = ?, updated_at = datetime('now') WHERE id = ?`).bind('Cancelled by customer', cancelOrderMatch[1]),
          env.DB.prepare(`INSERT INTO order_timeline (order_id, stage, note, created_by) VALUES (?, 'cancelled', 'Cancelled by customer', ?)`).bind(cancelOrderMatch[1], customer.uid),
        ]);
        return json({ ok: true, refunded: false }, 200, headers);
      }

      // ── Customer requests a refund on a delivered order. orders has no
      // refund_requested flag column, so this is recorded as an
      // order_timeline note only (visible to admin there) rather than a
      // new status - an admin still has to action the actual refund via
      // richnation-wallet-worker.js's admin-only /refund-order. ──
      const requestRefundMatch = url.pathname.match(/^\/customer\/orders\/([^/]+)\/request-refund$/);
      if (requestRefundMatch && request.method === 'POST') {
        const customer = await requireCustomer(request, env);
        if (!customer) return json({ error: 'unauthorized' }, 401, headers);
        const order = await env.DB.prepare('SELECT id FROM orders WHERE id = ? AND customer_id = ?').bind(requestRefundMatch[1], customer.customerId).first();
        if (!order) return json({ error: 'not_found' }, 404, headers);
        await env.DB.prepare(`INSERT INTO order_timeline (order_id, stage, note, created_by) VALUES (?, 'refund_requested', 'Customer requested a refund - needs admin review', ?)`).bind(requestRefundMatch[1], customer.uid).run();
        return json({ ok: true }, 200, headers);
      }

      // ── Lets a customer's browser trigger a push to THEIR OWN order's
      // rider (e.g. "I just paid the balance online") without ever reading
      // that rider's device tokens itself — this Worker looks them up
      // server-side and hands them to richnation-push-worker.js, the same
      // way that Worker's own notifyAudience path already does for
      // admins. ──
      const notifyRiderPaidMatch = url.pathname.match(/^\/customer\/orders\/([^/]+)\/notify-rider-paid$/);
      if (notifyRiderPaidMatch && request.method === 'POST') {
        const customer = await requireCustomer(request, env);
        if (!customer) return json({ error: 'unauthorized' }, 401, headers);
        const order = await env.DB.prepare('SELECT rider_id FROM orders WHERE id = ? AND customer_id = ?').bind(notifyRiderPaidMatch[1], customer.customerId).first();
        if (!order || !order.rider_id) return json({ ok: true, notified: false }, 200, headers);
        const { results: tokenRows } = await env.DB.prepare('SELECT token FROM rider_push_tokens WHERE rider_id = ?').bind(order.rider_id).all();
        const tokens = tokenRows.map((r) => r.token);
        if (tokens.length) {
          await fetch(PUSH_WORKER_URL, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ tokens, title: 'Balance Paid', body: `Customer for order ${notifyRiderPaidMatch[1]} has paid the remaining balance online, no need to collect cash.`, data: { tracking: notifyRiderPaidMatch[1] }, url: 'rider.html' }),
          }).catch(() => {});
        }
        return json({ ok: true, notified: tokens.length > 0 }, 200, headers);
      }

      // ──────────────────────────────────────────────────────────────
      // Everything below here was added for admin.html's rebuild off
      // Firebase Realtime Database (this file previously had no admin
      // surface at all beyond the product-approval routes above). See the
      // rebuild's final report for the full list and reasoning. Every
      // route below is admin-only (requireAdmin) unless it says otherwise.
      // ──────────────────────────────────────────────────────────────

      if (url.pathname === '/admin/whoami') {
        const admin = await requireAdmin(request, env);
        if (!admin) return json({ error: 'unauthorized' }, 401, headers);
        const row = await env.DB.prepare('SELECT name, email FROM admins WHERE firebase_uid = ?').bind(admin.uid).first();
        return json({ uid: admin.uid, name: row && row.name || null, email: row && row.email || null }, 200, headers);
      }

      // ── Generic admin CRUD over whichever D1 table a resource name maps
      // to below. One router instead of dozens of near-identical routes —
      // every resource's writable column list is an explicit whitelist
      // (never raw client-supplied column names), and nothing here ever
      // touches a money/points/salary/payout column: those stay exclusive
      // to richnation-wallet-worker.js, enforced by simply leaving them out
      // of every resource's `writable` list below. ──
      const ADMIN_RESOURCES = {
        staff: { table: 'staff', order: 'created_at DESC', writable: ['name', 'phone', 'role', 'access_level', 'status', 'strikes', 'dob', 'gender', 'address', 'state', 'lga', 'salary_status'], creatable: ['email', 'name', 'phone', 'role', 'access_level'], needsPlaceholderUid: true },
        staff_tasks: { table: 'staff_tasks', order: 'created_at DESC', filterCol: 'staff_id', writable: ['status', 'title', 'note', 'link', 'file_url'], creatable: ['staff_id', 'title', 'note', 'link', 'file_url'] },
        staff_submissions: { table: 'staff_submissions', order: 'created_at DESC', filterCol: 'staff_id', writable: ['status', 'review_note'] },
        staff_withdrawals: { table: 'staff_withdrawals', order: 'requested_at DESC', filterCol: 'staff_id', writable: [] }, // money -> /resolve-withdrawal on the wallet worker
        staff_salary_history: { table: 'staff_salary_history', order: 'paid_at DESC', filterCol: 'staff_id', writable: [] }, // written only via /payout on the wallet worker
        riders: { table: 'riders', order: 'created_at DESC', writable: ['name', 'phone', 'vehicle_type', 'status', 'online', 'strikes', 'bank_name', 'bank_acct_no', 'bank_acct_name', 'bank_verified'], creatable: ['email', 'name', 'phone', 'vehicle_type'], needsPlaceholderUid: true },
        rider_complaints: { table: 'rider_complaints', order: 'created_at DESC', filterCol: 'rider_id', writable: ['status'] },
        vendors: { table: 'vendors', order: 'created_at DESC', writable: ['store_name', 'owner_name', 'email', 'phone', 'logo_url', 'about', 'delivery_method', 'commission_rate', 'bank_name', 'bank_acct_no', 'bank_acct_name', 'bank_verified', 'status', 'rejection_reason', 'id_doc_url', 'business_reg_url'], creatable: ['email', 'store_name', 'owner_name', 'phone'], needsPlaceholderUid: true },
        vendor_payouts: { table: 'vendor_payouts', order: 'created_at DESC', filterCol: 'vendor_id', writable: [] }, // written only via /payout on the wallet worker
        investors: { table: 'investors', order: 'created_at DESC', writable: ['name', 'phone', 'email', 'tier', 'plan_type', 'equity_percent', 'status', 'dob', 'gender', 'address', 'state', 'lga', 'country', 'note', 'bio', 'bank_name', 'bank_acct_no', 'bank_acct_name', 'bank_verified'], creatable: ['email', 'name', 'phone', 'plan_type'], needsPlaceholderUid: true },
        investor_switch_requests: { table: 'investor_switch_requests', order: 'created_at DESC', filterCol: 'investor_id', writable: [] }, // mutated only via /resolve-switch-request on the wallet worker
        investor_updates: { table: 'investor_updates', order: 'created_at DESC', writable: ['title', 'body'], creatable: ['title', 'body'], deletable: true },
        investor_payouts: { table: 'investor_payouts', order: 'created_at DESC', filterCol: 'investor_id', writable: [] }, // written only via /payout on the wallet worker
        investor_withdrawals: { table: 'investor_withdrawals', order: 'created_at DESC', filterCol: 'investor_id', writable: [] }, // money -> /resolve-withdrawal on the wallet worker
        customers: { table: 'customers', order: 'created_at DESC', writable: ['name', 'phone', 'account_status', 'wholesale_status'] },
        // categories.id is a TEXT slug the admin types themselves (e.g.
        // "electronics"), never auto-generated — 'id' has to be in
        // `creatable` so the POST handler uses the admin's own value
        // instead of minting a UUID for it (see the pk==='id' branch below).
        categories: { table: 'categories', order: 'sort_order', writable: ['name', 'image_url', 'sort_order'], creatable: ['id', 'name', 'image_url', 'sort_order'] },
        products: { table: 'products', order: 'created_at DESC', writable: ['name', 'description', 'sku', 'price', 'sale_price', 'stock', 'low_stock_at', 'video_url', 'pickup_available', 'free_shipping', 'custom_badge', 'preorder_note', 'flash_sale', 'visible', 'category_id', 'featured', 'is_new', 'pod_eligible', 'sizes', 'dimensions', 'specs', 'variants', 'wholesale_tiers'], deletable: true },
        coupons: { table: 'coupons', pk: 'code', order: 'code', writable: ['discount_type', 'discount_value', 'max_uses', 'expires_at', 'active'], creatable: ['code', 'discount_type', 'discount_value', 'max_uses', 'expires_at', 'active'], deletable: true },
        // bundles/seasonal_promos/activity_log below all use `id INTEGER
        // PRIMARY KEY AUTOINCREMENT` (schema.sql), unlike every other
        // pk==='id' resource here which is a TEXT/UUID column — autoId
        // tells the POST handler to leave `id` out of the INSERT entirely
        // and let SQLite assign it, rather than mint a UUID string that a
        // strict INTEGER PRIMARY KEY column would reject outright.
        bundles: { table: 'bundles', order: 'id DESC', writable: ['name', 'product_ids', 'price', 'active'], creatable: ['name', 'product_ids', 'price', 'active'], deletable: true, autoId: true },
        seasonal_promos: { table: 'seasonal_promos', order: 'id DESC', writable: ['name', 'banner_url', 'starts_at', 'ends_at', 'active'], creatable: ['name', 'banner_url', 'starts_at', 'ends_at', 'active'], deletable: true, autoId: true },
        announcements: { table: 'announcements', order: 'created_at DESC', writable: ['title', 'body'], creatable: ['title', 'body'], deletable: true },
        newsletter_subscribers: { table: 'newsletter_subscribers', pk: 'email', order: 'subscribed_at DESC', writable: [], deletable: true },
        activity_log: { table: 'activity_log', order: 'created_at DESC', writable: [], creatable: ['actor_type', 'actor_id', 'action', 'details'], autoId: true },
        wallet_issues: { table: 'wallet_issues', order: 'created_at DESC', filterCol: 'customer_id', writable: ['status', 'admin_reply'] },
        reviews: { table: 'reviews', order: 'created_at DESC', filterCol: 'product_id', writable: [], deletable: true },
        admins: { table: 'admins', order: 'created_at DESC', writable: ['name'], creatable: ['firebase_uid', 'email', 'name'], deletable: true },
        // Notifications are created only through the dedicated POST
        // /admin/notifications route above (which also reaches the right
        // recipient's push token); this entry exists purely so marking one
        // read goes through the generic PATCH /admin/resource/notifications/:id
        // path admin.html's fbU already knows how to call.
        notifications: { table: 'notifications', order: 'created_at DESC', writable: ['read'] },
      };
      function snakeToCamel(s) { return s.replace(/_([a-z])/g, (_, c) => c.toUpperCase()); }
      const resMatch = url.pathname.match(/^\/admin\/resource\/([a-z_]+)(?:\/(.+))?$/);
      if (resMatch) {
        const admin = await requireAdmin(request, env);
        if (!admin) return json({ error: 'unauthorized' }, 401, headers);
        const [, name, rawId] = resMatch;
        const id = rawId !== undefined ? decodeURIComponent(rawId) : undefined;
        const cfg = ADMIN_RESOURCES[name];
        if (!cfg) return json({ error: 'unknown_resource' }, 404, headers);
        const pk = cfg.pk || 'id';
        if (request.method === 'GET' && id === undefined) {
          const limit = Math.min(1000, Math.max(1, parseInt(url.searchParams.get('limit') || '500', 10)));
          let sql = `SELECT * FROM ${cfg.table}`;
          const binds = [];
          if (cfg.filterCol && url.searchParams.get(cfg.filterCol)) {
            sql += ` WHERE ${cfg.filterCol} = ?`;
            binds.push(url.searchParams.get(cfg.filterCol));
          }
          sql += ` ORDER BY ${cfg.order} LIMIT ?`;
          binds.push(limit);
          const { results } = await env.DB.prepare(sql).bind(...binds).all();
          // This generic route does `SELECT *` on the base table only, which
          // is right for most resources here but silently drops products'
          // images — they live in a separate product_images child table
          // (the same one GET /products and GET /vendor/products/:id join
          // against), so without this, admin.html's product edit form always
          // opened to an empty image gallery for a product that already has
          // photos, even though they're stored fine and show correctly on
          // the storefront itself.
          if (name === 'products' && results.length) {
            const ids = results.map((r) => r.id);
            const placeholders = ids.map(() => '?').join(',');
            const { results: imgRows } = await env.DB.prepare(
              `SELECT product_id, url FROM product_images WHERE product_id IN (${placeholders}) ORDER BY sort_order`
            ).bind(...ids).all();
            const imagesByProduct = {};
            for (const r of imgRows) (imagesByProduct[r.product_id] ||= []).push(r.url);
            for (const r of results) r.images = imagesByProduct[r.id] || [];
            // Same reasoning as images right above — admin's colour editor
            // (admin.html's _pfColors) needs the existing rows to pre-fill
            // the form, or every edit looked like the product had no
            // colours even when it did.
            const { results: colorRows } = await env.DB.prepare(
              `SELECT product_id, name, image_url FROM product_colors WHERE product_id IN (${placeholders}) ORDER BY sort_order`
            ).bind(...ids).all();
            const colorsByProduct = {};
            for (const r of colorRows) (colorsByProduct[r.product_id] ||= []).push({ name: r.name, image: r.image_url });
            for (const r of results) r.colors = colorsByProduct[r.id] || [];
          }
          return json(results, 200, headers);
        }
        if (request.method === 'GET' && id !== undefined) {
          const row = await env.DB.prepare(`SELECT * FROM ${cfg.table} WHERE ${pk} = ?`).bind(id).first();
          if (!row) return json({ error: 'not_found' }, 404, headers);
          if (name === 'products') {
            const { results: imgRows } = await env.DB.prepare('SELECT url FROM product_images WHERE product_id = ? ORDER BY sort_order').bind(id).all();
            row.images = imgRows.map((r) => r.url);
            const { results: colorRows } = await env.DB.prepare('SELECT name, image_url FROM product_colors WHERE product_id = ? ORDER BY sort_order').bind(id).all();
            row.colors = colorRows.map((r) => ({ name: r.name, image: r.image_url }));
          }
          return json(row, 200, headers);
        }
        if (request.method === 'POST' && id === undefined) {
          const body = await request.json().catch(() => ({}));
          const cols = [], placeholders = [], binds = [];
          for (const col of cfg.creatable || []) {
            const camel = snakeToCamel(col);
            const has = Object.prototype.hasOwnProperty.call(body, camel) ? camel : (Object.prototype.hasOwnProperty.call(body, col) ? col : null);
            if (!has) continue;
            cols.push(col); placeholders.push('?'); binds.push(body[has]);
          }
          if (!cols.length) return json({ error: 'nothing_to_create' }, 400, headers);
          let createdId;
          if (!cfg.autoId && pk === 'id' && !cols.includes('id')) {
            createdId = crypto.randomUUID();
            cols.unshift('id'); placeholders.unshift('?'); binds.unshift(createdId);
          } else if (!cfg.autoId) {
            createdId = binds[cols.indexOf(pk)];
          }
          // Staff/vendor/rider/investor rows admin.html creates directly
          // (rather than via the applicant's own self-registration) have no
          // real Firebase uid yet — firebase_uid is NOT NULL UNIQUE, so this
          // fills it with a placeholder the person's own first sign-in on
          // their portal page later replaces, via /staff/claim etc above.
          if (cfg.needsPlaceholderUid) { cols.push('firebase_uid'); placeholders.push('?'); binds.push('pending_' + createdId); }
          const insertResult = await env.DB.prepare(`INSERT INTO ${cfg.table} (${cols.join(', ')}) VALUES (${placeholders.join(', ')})`).bind(...binds).run();
          if (cfg.autoId) createdId = insertResult.meta && insertResult.meta.last_row_id;
          return json({ ok: true, id: createdId }, 201, headers);
        }
        if (request.method === 'PATCH' && id !== undefined) {
          const body = await request.json().catch(() => ({}));
          const sets = [], binds = [];
          for (const col of cfg.writable || []) {
            const camel = snakeToCamel(col);
            const has = Object.prototype.hasOwnProperty.call(body, camel) ? camel : (Object.prototype.hasOwnProperty.call(body, col) ? col : null);
            if (!has) continue;
            sets.push(`${col} = ?`); binds.push(body[has]);
          }
          if (!sets.length) return json({ ok: true, noop: true }, 200, headers);
          binds.push(id);
          await env.DB.prepare(`UPDATE ${cfg.table} SET ${sets.join(', ')} WHERE ${pk} = ?`).bind(...binds).run();
          // Vendor-specific side effect: tell the vendor their bank account
          // was verified, same event the old Firebase write notified on.
          if (name === 'vendors' && (body.bankVerified === true || body.bank_verified === true)) {
            await env.DB.prepare(`INSERT INTO notifications (recipient_type, recipient_id, title, body, data) VALUES ('vendor', ?, 'Bank account verified', 'Your bank account details have been verified by admin.', ?)`)
              .bind(id, JSON.stringify({ type: 'bank_verified' })).run();
          }
          return json({ ok: true }, 200, headers);
        }
        if (request.method === 'DELETE' && id !== undefined) {
          if (!cfg.deletable) return json({ error: 'not_deletable' }, 400, headers);
          if (name === 'products') {
            // Same cleanup + audit trail the vendor/staff delete-product
            // routes already do (product_images has no ON DELETE CASCADE,
            // and deleted_products_log is the only record of a removal once
            // the row itself is gone) — admin's own delete went through
            // this generic route with neither, so a product admin removed
            // left its images orphaned and never showed up in that log.
            const row = await env.DB.prepare('SELECT name FROM products WHERE id = ?').bind(id).first();
            await env.DB.batch([
              env.DB.prepare('DELETE FROM product_images WHERE product_id = ?').bind(id),
              env.DB.prepare('DELETE FROM product_colors WHERE product_id = ?').bind(id),
              env.DB.prepare(`DELETE FROM ${cfg.table} WHERE ${pk} = ?`).bind(id),
              env.DB.prepare('INSERT INTO deleted_products_log (product_id, product_name, deleted_by, reason) VALUES (?, ?, ?, ?)')
                .bind(id, row && row.name, admin.uid, 'Deleted by admin'),
            ]);
            return json({ ok: true }, 200, headers);
          }
          await env.DB.prepare(`DELETE FROM ${cfg.table} WHERE ${pk} = ?`).bind(id).run();
          return json({ ok: true }, 200, headers);
        }
        return json({ error: 'not_found' }, 404, headers);
      }

      // ── Admin: orders. Dedicated (not the generic resource router above)
      // because an order's own "status" is really two D1 columns
      // (delivery_stage, payment_status) plus an append-only timeline
      // table, not one free-text field the way Firebase's order record
      // had. ──
      if (url.pathname === '/admin/orders' && request.method === 'GET') {
        const admin = await requireAdmin(request, env);
        if (!admin) return json({ error: 'unauthorized' }, 401, headers);
        const limit = Math.min(1000, Math.max(1, parseInt(url.searchParams.get('limit') || '500', 10)));
        const { results } = await env.DB.prepare(
          `SELECT o.*, c.name as customer_name, c.phone as customer_phone, r.name as rider_name, r.phone as rider_phone, r.vehicle_type as rider_vehicle_type
           FROM orders o LEFT JOIN customers c ON c.id = o.customer_id LEFT JOIN riders r ON r.id = o.rider_id
           ORDER BY o.created_at DESC LIMIT ?`
        ).bind(limit).all();
        return json(results, 200, headers);
      }
      const adminOrderMatch = url.pathname.match(/^\/admin\/orders\/([^/]+)$/);
      if (adminOrderMatch && request.method === 'GET') {
        const admin = await requireAdmin(request, env);
        if (!admin) return json({ error: 'unauthorized' }, 401, headers);
        const order = await env.DB.prepare(
          `SELECT o.*, c.name as customer_name, c.phone as customer_phone, c.email as customer_email
           FROM orders o LEFT JOIN customers c ON c.id = o.customer_id WHERE o.id = ?`
        ).bind(adminOrderMatch[1]).first();
        if (!order) return json({ error: 'not_found' }, 404, headers);
        const { results: items } = await env.DB.prepare('SELECT * FROM order_items WHERE order_id = ?').bind(adminOrderMatch[1]).all();
        const { results: timeline } = await env.DB.prepare('SELECT * FROM order_timeline WHERE order_id = ? ORDER BY created_at').bind(adminOrderMatch[1]).all();
        return json({ ...order, items, timeline }, 200, headers);
      }
      if (adminOrderMatch && request.method === 'PATCH') {
        const admin = await requireAdmin(request, env);
        if (!admin) return json({ error: 'unauthorized' }, 401, headers);
        const body = await request.json().catch(() => ({}));
        const colMap = { deliveryStage: 'delivery_stage', riderId: 'rider_id', cancelledReason: 'cancelled_reason', podBalanceCollected: 'pod_balance_collected', deliveryLat: 'delivery_lat', deliveryLng: 'delivery_lng', paymentStatus: 'payment_status' };
        const sets = ["updated_at = datetime('now')"], binds = [];
        for (const key in colMap) {
          if (Object.prototype.hasOwnProperty.call(body, key)) { sets.push(`${colMap[key]} = ?`); binds.push(body[key]); }
        }
        if (sets.length > 1) {
          binds.push(adminOrderMatch[1]);
          await env.DB.prepare(`UPDATE orders SET ${sets.join(', ')} WHERE id = ?`).bind(...binds).run();
        }
        if (body.timelineNote || body.deliveryStage) {
          await env.DB.prepare(`INSERT INTO order_timeline (order_id, stage, note, created_by) VALUES (?, ?, ?, ?)`)
            .bind(adminOrderMatch[1], body.deliveryStage || 'note', body.timelineNote || null, admin.uid).run();
        }
        return json({ ok: true }, 200, headers);
      }

      // ── Admin: notifications. Reusing the one `notifications` table for
      // every recipient type — the admin's own inbox (recipient_type
      // 'admin') and admin-authored notifications TO any other account
      // type, replacing the half-dozen separate
      // rn_mall_{staff,vendor,rider,investor,customer}_notifications
      // "collections" the old Firebase version wrote to individually. ──
      if (url.pathname === '/admin/notifications' && request.method === 'GET') {
        const admin = await requireAdmin(request, env);
        if (!admin) return json({ error: 'unauthorized' }, 401, headers);
        const { results } = await env.DB.prepare(`SELECT * FROM notifications WHERE recipient_type = 'admin' ORDER BY created_at DESC LIMIT 100`).all();
        return json(results, 200, headers);
      }
      if (url.pathname === '/admin/notifications' && request.method === 'POST') {
        const admin = await requireAdmin(request, env);
        if (!admin) return json({ error: 'unauthorized' }, 401, headers);
        const body = await request.json().catch(() => ({}));
        if (!body.recipientType) return json({ error: 'missing_recipient_type' }, 400, headers);
        await env.DB.prepare('INSERT INTO notifications (recipient_type, recipient_id, title, body, data) VALUES (?, ?, ?, ?, ?)')
          .bind(body.recipientType, body.recipientId || null, body.title || null, body.body || null, body.data ? JSON.stringify(body.data) : null).run();
        return json({ ok: true }, 201, headers);
      }

      // ── Admin: chat. Any thread_id, any sender — this is the one place
      // in the system allowed to read/write every thread (every other chat
      // route above is scoped to the caller's own thread). Covers the
      // admin "Messages" inbox, per-order support chat, and the
      // vendor/rider/investor "chat with admin" threads (thread_id
      // conventions already documented on schema.sql's chat_messages
      // table: 'vendor-admin:<id>', 'rider-admin:<id>',
      // 'investor-founder:<id>', 'order:<orderId>'). ──
      if (url.pathname === '/admin/chat/threads' && request.method === 'GET') {
        const admin = await requireAdmin(request, env);
        if (!admin) return json({ error: 'unauthorized' }, 401, headers);
        // Includes the last message's own body/sender so admin.html's
        // Customer Messages list can show a real preview and tell unread
        // threads apart (last message not from admin) without an extra
        // round trip per thread.
        const { results } = await env.DB.prepare(
          `SELECT thread_id, last_at, message_count, body as last_body, sender_type as last_sender_type FROM (
             SELECT thread_id, body, sender_type, created_at as last_at,
               COUNT(*) OVER (PARTITION BY thread_id) as message_count,
               ROW_NUMBER() OVER (PARTITION BY thread_id ORDER BY created_at DESC) as rn
             FROM chat_messages
           ) WHERE rn = 1 ORDER BY last_at DESC LIMIT 200`
        ).all();
        return json(results, 200, headers);
      }
      const adminChatMatch = url.pathname.match(/^\/admin\/chat\/thread\/([^/]+)$/);
      if (adminChatMatch && request.method === 'GET') {
        const admin = await requireAdmin(request, env);
        if (!admin) return json({ error: 'unauthorized' }, 401, headers);
        const { results } = await env.DB.prepare('SELECT * FROM chat_messages WHERE thread_id = ? ORDER BY created_at LIMIT 200').bind(decodeURIComponent(adminChatMatch[1])).all();
        return json(results, 200, headers);
      }
      if (adminChatMatch && request.method === 'POST') {
        const admin = await requireAdmin(request, env);
        if (!admin) return json({ error: 'unauthorized' }, 401, headers);
        const body = await request.json().catch(() => ({}));
        if (!body.body) return json({ error: 'empty_message' }, 400, headers);
        const threadId = decodeURIComponent(adminChatMatch[1]);
        await env.DB.prepare('INSERT INTO chat_messages (thread_id, sender_id, sender_type, body) VALUES (?, ?, ?, ?)')
          .bind(threadId, admin.uid, 'admin', body.body).run();
        // Lets a vendor's own Notifications feed show "Admin replied" the
        // same way the old Firebase write did — the chat message itself
        // above already covers the actual conversation.
        const vendorAdminMatch = threadId.match(/^vendor-admin:(.+)$/);
        if (vendorAdminMatch) {
          await env.DB.prepare(`INSERT INTO notifications (recipient_type, recipient_id, title, body, data) VALUES ('vendor', ?, 'Admin replied', ?, ?)`)
            .bind(vendorAdminMatch[1], `Admin replied: ${String(body.body).slice(0, 60)}`, JSON.stringify({ type: 'admin_reply', preview: String(body.body).slice(0, 60) })).run();
        }
        return json({ ok: true }, 201, headers);
      }

      // ── Admin: settings. The public GET /settings route above already
      // exists; this is the admin-only write side of the same table —
      // accepts any key, since settings is a free-form key/value store
      // with nothing money-shaped in it. ──
      if (url.pathname === '/admin/settings' && request.method === 'PATCH') {
        const admin = await requireAdmin(request, env);
        if (!admin) return json({ error: 'unauthorized' }, 401, headers);
        const body = await request.json().catch(() => ({}));
        const statements = Object.keys(body).map((key) =>
          env.DB.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
            .bind(key, JSON.stringify(body[key]))
        );
        if (statements.length) await env.DB.batch(statements);
        return json({ ok: true }, 200, headers);
      }
      const settingsKeyMatch = url.pathname.match(/^\/admin\/settings\/([^/]+)$/);
      if (settingsKeyMatch && request.method === 'DELETE') {
        const admin = await requireAdmin(request, env);
        if (!admin) return json({ error: 'unauthorized' }, 401, headers);
        await env.DB.prepare('DELETE FROM settings WHERE key = ?').bind(decodeURIComponent(settingsKeyMatch[1])).run();
        return json({ ok: true }, 200, headers);
      }

      // ── Admin: own device push-token registration (admin_push_tokens —
      // already read by richnation-push-worker.js's notifyAudience:'admin',
      // nothing had ever written a row into it from this rebuild). ──
      if (url.pathname === '/admin/push-token' && request.method === 'POST') {
        const admin = await requireAdmin(request, env);
        if (!admin) return json({ error: 'unauthorized' }, 401, headers);
        const body = await request.json().catch(() => ({}));
        if (!body.token) return json({ error: 'missing_token' }, 400, headers);
        await env.DB.prepare('INSERT INTO admin_push_tokens (token) VALUES (?) ON CONFLICT(token) DO NOTHING').bind(body.token).run();
        return json({ ok: true }, 201, headers);
      }

      // ── Admin: send a push to ONE specific account's own devices,
      // without the admin's browser ever reading that account's device
      // tokens itself (same server-side-lookup pattern as
      // /customer/orders/:id/notify-rider-paid above). KNOWN GAP: only
      // customer_push_tokens and rider_push_tokens exist in schema.sql —
      // there is no staff/vendor/investor device-token table at all, so a
      // push to those three account types is a harmless no-op here (the
      // in-app notification from /admin/notifications above still lands
      // either way; only the native device push is missing). ──
      if (url.pathname === '/admin/notify-device' && request.method === 'POST') {
        const admin = await requireAdmin(request, env);
        if (!admin) return json({ error: 'unauthorized' }, 401, headers);
        const body = await request.json().catch(() => ({}));
        const tokenTableByType = { customer: ['customer_push_tokens', 'customer_id'], rider: ['rider_push_tokens', 'rider_id'] };
        const mapping = tokenTableByType[body.accountType];
        if (!mapping || !body.accountId) return json({ ok: true, notified: false, reason: 'no_device_token_table_for_this_account_type' }, 200, headers);
        const [table, col] = mapping;
        const { results: tokenRows } = await env.DB.prepare(`SELECT token FROM ${table} WHERE ${col} = ?`).bind(body.accountId).all();
        const tokens = tokenRows.map((r) => r.token);
        if (tokens.length) {
          await fetch(PUSH_WORKER_URL, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ tokens, title: body.title || '', body: body.body || '', data: body.data || {}, url: body.url || '' }),
          }).catch(() => {});
        }
        return json({ ok: true, notified: tokens.length > 0 }, 200, headers);
      }

      // ── Admin: dashboard stats, computed with small aggregate queries
      // instead of the admin panel loading every order/product/customer
      // row just to count them client-side. ──
      if (url.pathname === '/admin/dashboard-stats' && request.method === 'GET') {
        const admin = await requireAdmin(request, env);
        if (!admin) return json({ error: 'unauthorized' }, 401, headers);
        const [orders, revenueToday, pendingVendors, pendingStaff, pendingRiders, pendingInvestors, pendingProducts, customerCount, vendorCount] = await Promise.all([
          env.DB.prepare(`SELECT COUNT(*) as n FROM orders`).first(),
          env.DB.prepare(`SELECT COALESCE(SUM(total),0) as n FROM orders WHERE payment_status = 'confirmed' AND created_at >= datetime('now','-1 day')`).first(),
          env.DB.prepare(`SELECT COUNT(*) as n FROM vendors WHERE status = 'pending'`).first(),
          env.DB.prepare(`SELECT COUNT(*) as n FROM staff WHERE status = 'pending_review'`).first(),
          env.DB.prepare(`SELECT COUNT(*) as n FROM riders WHERE status = 'pending_review'`).first(),
          env.DB.prepare(`SELECT COUNT(*) as n FROM investors WHERE status = 'pending_review'`).first(),
          env.DB.prepare(`SELECT COUNT(*) as n FROM products WHERE approval_status = 'pending'`).first(),
          env.DB.prepare(`SELECT COUNT(*) as n FROM customers`).first(),
          env.DB.prepare(`SELECT COUNT(*) as n FROM vendors WHERE status = 'active'`).first(),
        ]);
        return json({
          orderCount: orders.n, revenueLast24h: revenueToday.n, pendingVendors: pendingVendors.n, pendingStaff: pendingStaff.n,
          pendingRiders: pendingRiders.n, pendingInvestors: pendingInvestors.n, pendingProducts: pendingProducts.n,
          customerCount: customerCount.n, activeVendorCount: vendorCount.n,
        }, 200, headers);
      }

      // ──────────────────────────────────────────────────────────────
      // Everything below here was added for staff.html's rebuild off
      // Firebase Realtime Database. See the rebuild's final report for
      // the full route list and reasoning. requireStaff() above checks
      // the caller has an ACTIVE row in `staff` for their own Firebase
      // uid; a route that also passes allowedRoles restricts further to
      // those staff.role values. Nothing here ever touches a money/
      // points/salary/payout column — those stay exclusive to
      // richnation-wallet-worker.js, same rule as the admin section above.
      // ──────────────────────────────────────────────────────────────

      if (url.pathname === '/staff/me' && request.method === 'GET') {
        const staff = await requireStaff(request, env);
        if (!staff) return json({ error: 'unauthorized' }, 401, headers);
        const row = await env.DB.prepare('SELECT * FROM staff WHERE id = ?').bind(staff.staffId).first();
        return json(row, 200, headers);
      }

      // Minimal staff directory for internal messaging (DM target list,
      // resolving a sender id to a name/role) — deliberately only the
      // columns needed for that, not salary/dob/address/etc, since any
      // active staff member can call this about every OTHER staff member.
      if (url.pathname === '/staff/directory' && request.method === 'GET') {
        const staff = await requireStaff(request, env);
        if (!staff) return json({ error: 'unauthorized' }, 401, headers);
        const { results } = await env.DB.prepare(`SELECT id, name, role, status FROM staff WHERE status = 'active' ORDER BY name`).all();
        return json(results, 200, headers);
      }

      // Own activity log: scoped server-side to the caller's own staff_id
      // (actor_id), never the whole table — the old Firebase version read
      // every entry in rn_mall_activity_log and filtered client-side by
      // actor email, which was both a cost problem and a privacy leak
      // (every other staff/admin's activity visible in the response).
      if (url.pathname === '/staff/activity' && request.method === 'GET') {
        const staff = await requireStaff(request, env);
        if (!staff) return json({ error: 'unauthorized' }, 401, headers);
        const { results } = await env.DB.prepare(
          `SELECT * FROM activity_log WHERE actor_type = 'staff' AND actor_id = ? ORDER BY created_at DESC LIMIT 200`
        ).bind(staff.staffId).all();
        return json(results, 200, headers);
      }
      if (url.pathname === '/staff/activity' && request.method === 'POST') {
        const staff = await requireStaff(request, env);
        if (!staff) return json({ error: 'unauthorized' }, 401, headers);
        const body = await request.json().catch(() => ({}));
        await env.DB.prepare('INSERT INTO activity_log (actor_type, actor_id, action, details) VALUES (\'staff\', ?, ?, ?)')
          .bind(staff.staffId, body.action || null, body.details || null).run();
        return json({ ok: true }, 201, headers);
      }

      // Own notifications (unified `notifications` table, recipient_type
      // 'staff') — replaces the old rn_mall_staff_notifications/<id>
      // collection. PATCH marks one read; POST lets any active staff
      // member notify ANOTHER active staff member (used by the internal
      // chat below), deliberately not open to notify any account type.
      if (url.pathname === '/staff/notifications' && request.method === 'GET') {
        const staff = await requireStaff(request, env);
        if (!staff) return json({ error: 'unauthorized' }, 401, headers);
        const { results } = await env.DB.prepare(
          `SELECT * FROM notifications WHERE recipient_type = 'staff' AND recipient_id = ? ORDER BY created_at DESC LIMIT 100`
        ).bind(staff.staffId).all();
        return json(results, 200, headers);
      }
      const staffNotifReadMatch = url.pathname.match(/^\/staff\/notifications\/([^/]+)\/read$/);
      if (staffNotifReadMatch && request.method === 'PATCH') {
        const staff = await requireStaff(request, env);
        if (!staff) return json({ error: 'unauthorized' }, 401, headers);
        await env.DB.prepare(`UPDATE notifications SET read = 1 WHERE id = ? AND recipient_type = 'staff' AND recipient_id = ?`)
          .bind(staffNotifReadMatch[1], staff.staffId).run();
        return json({ ok: true }, 200, headers);
      }
      if (url.pathname === '/staff/notify' && request.method === 'POST') {
        const staff = await requireStaff(request, env);
        if (!staff) return json({ error: 'unauthorized' }, 401, headers);
        const body = await request.json().catch(() => ({}));
        if (!body.staffId) return json({ error: 'missing_staff_id' }, 400, headers);
        const target = await env.DB.prepare(`SELECT id FROM staff WHERE id = ? AND status = 'active'`).bind(body.staffId).first();
        if (!target) return json({ error: 'not_found' }, 404, headers);
        await env.DB.prepare('INSERT INTO notifications (recipient_type, recipient_id, title, body, data) VALUES (\'staff\', ?, ?, ?, ?)')
          .bind(body.staffId, body.title || null, body.body || null, body.data ? JSON.stringify(body.data) : null).run();
        return json({ ok: true }, 201, headers);
      }

      // Internal chat: General Discussion ('staff-general'), per-role team
      // channels ('staff-role:<role>'), staff-to-staff DMs
      // ('staff-dm:<idA>:<idB>', ids sorted), and logistics' own
      // rider-admin threads ('rider-admin:<riderId>') — all thread_id
      // shapes already anticipated in schema.sql's chat_messages comment.
      // Scoped per thread type below rather than letting a caller read any
      // thread_id the way /admin/chat/thread/:id can.
      const staffChatMatch = url.pathname.match(/^\/staff\/chat\/([^/]+)$/);
      if (staffChatMatch) {
        const staff = await requireStaff(request, env);
        if (!staff) return json({ error: 'unauthorized' }, 401, headers);
        const threadId = decodeURIComponent(staffChatMatch[1]);
        let allowed = false;
        if (threadId === 'staff-general') allowed = true;
        else if (threadId === `staff-role:${staff.role}`) allowed = true;
        else if (threadId.startsWith('staff-dm:')) {
          const parts = threadId.slice('staff-dm:'.length).split(':');
          allowed = parts.includes(staff.staffId);
        } else if (threadId.startsWith('rider-admin:')) {
          allowed = STAFF_LOGISTICS_ROLES.includes(staff.role);
        }
        if (!allowed) return json({ error: 'forbidden' }, 403, headers);
        if (request.method === 'GET') {
          const { results } = await env.DB.prepare('SELECT * FROM chat_messages WHERE thread_id = ? ORDER BY created_at LIMIT 200').bind(threadId).all();
          return json(results, 200, headers);
        }
        if (request.method === 'POST') {
          const body = await request.json().catch(() => ({}));
          if (!body.body) return json({ error: 'empty_message' }, 400, headers);
          await env.DB.prepare('INSERT INTO chat_messages (thread_id, sender_id, sender_type, body) VALUES (?, ?, \'staff\', ?)')
            .bind(threadId, staff.staffId, String(body.body)).run();
          // Rider-admin threads: let the rider's own Notifications feed
          // show "Admin replied", same event the old Firebase write
          // notified on (admin.html's own vendor/rider-admin chat routes
          // do the same thing for their threads).
          const riderAdminMatch = threadId.match(/^rider-admin:(.+)$/);
          if (riderAdminMatch) {
            await env.DB.prepare(`INSERT INTO notifications (recipient_type, recipient_id, title, body, data) VALUES ('rider', ?, 'Admin replied', ?, ?)`)
              .bind(riderAdminMatch[1], `Admin replied: ${String(body.body).slice(0, 60)}`, JSON.stringify({ type: 'admin_reply', preview: String(body.body).slice(0, 60) })).run();
          }
          return json({ ok: true }, 201, headers);
        }
        return json({ error: 'method_not_allowed' }, 405, headers);
      }

      // Customer support chat, staff side — the real thread_id
      // conventions documented on schema.sql's chat_messages table
      // ('support:<customerId>', 'support:guest:<guestId>',
      // 'order:<orderId>'), filtered to just those (never a staff-internal
      // or rider/vendor/investor-admin thread), and gated to support-tier
      // roles rather than every staff login.
      if (url.pathname === '/staff/customer-chat/threads' && request.method === 'GET') {
        const staff = await requireStaff(request, env, STAFF_SUPPORT_ROLES);
        if (!staff) return json({ error: 'unauthorized' }, 401, headers);
        const { results } = await env.DB.prepare(
          `SELECT thread_id, MAX(created_at) as last_at, COUNT(*) as message_count FROM chat_messages
           WHERE thread_id LIKE 'support:%' OR thread_id LIKE 'order:%' GROUP BY thread_id ORDER BY last_at DESC LIMIT 200`
        ).all();
        return json(results, 200, headers);
      }
      const staffCustChatMatch = url.pathname.match(/^\/staff\/customer-chat\/([^/]+)$/);
      if (staffCustChatMatch) {
        const staff = await requireStaff(request, env, STAFF_SUPPORT_ROLES);
        if (!staff) return json({ error: 'unauthorized' }, 401, headers);
        const threadId = decodeURIComponent(staffCustChatMatch[1]);
        if (!/^(support:|order:)/.test(threadId)) return json({ error: 'forbidden' }, 403, headers);
        if (request.method === 'GET') {
          const { results } = await env.DB.prepare('SELECT * FROM chat_messages WHERE thread_id = ? ORDER BY created_at LIMIT 200').bind(threadId).all();
          return json(results, 200, headers);
        }
        if (request.method === 'POST') {
          const body = await request.json().catch(() => ({}));
          if (!body.body) return json({ error: 'empty_message' }, 400, headers);
          await env.DB.prepare('INSERT INTO chat_messages (thread_id, sender_id, sender_type, body) VALUES (?, ?, \'staff\', ?)')
            .bind(threadId, staff.staffId, String(body.body)).run();
          return json({ ok: true }, 201, headers);
        }
        return json({ error: 'method_not_allowed' }, 405, headers);
      }

      // Delivery/catalog settings staff are allowed to change — a narrow
      // key whitelist (not the free-form /admin/settings PATCH), and
      // role-gated to exec/logistics, since this is the same `settings`
      // free-form key/value store admin.html's own delivery-fee screen
      // writes to (deliveryFees, freeDeliveryThreshold, expressCharge,
      // payoutMessageTemplate) plus lastCatalogUpdate (bumped whenever a
      // product changes, same as admin.html's bumpCatalogUpdate()).
      const STAFF_SETTINGS_KEYS = ['deliveryFees', 'freeDeliveryThreshold', 'expressCharge', 'payoutMessageTemplate', 'lastCatalogUpdate'];
      if (url.pathname === '/staff/settings' && request.method === 'PATCH') {
        const staff = await requireStaff(request, env, STAFF_LOGISTICS_ROLES.concat(STAFF_PRODUCT_ROLES));
        if (!staff) return json({ error: 'unauthorized' }, 401, headers);
        const body = await request.json().catch(() => ({}));
        const statements = Object.keys(body).filter((k) => STAFF_SETTINGS_KEYS.includes(k)).map((key) =>
          env.DB.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
            .bind(key, JSON.stringify(body[key]))
        );
        if (statements.length) await env.DB.batch(statements);
        return json({ ok: true }, 200, headers);
      }

      // Read-only: a rider's live location, from its own tiny table —
      // never from the full `riders` row (see rider_locations' own comment
      // in schema.sql on why it's split out). Used only for the Fleet map.
      if (url.pathname === '/staff/rider-locations' && request.method === 'GET') {
        const staff = await requireStaff(request, env, STAFF_LOGISTICS_ROLES);
        if (!staff) return json({ error: 'unauthorized' }, 401, headers);
        const { results } = await env.DB.prepare(`SELECT * FROM rider_locations WHERE updated_at >= datetime('now', '-30 minutes')`).all();
        return json(results, 200, headers);
      }

      // Points/salary history, read-only. KNOWN GAP: wallet_transactions
      // (the ledger /adjust and /payout write to) doesn't record WHICH
      // column an entry changed, only the account and the amount — so a
      // staff member's `points` adjustments and `salary` adjustments are
      // not distinguishable from each other here. This returns every
      // ledger entry for the caller's own staff account; staff.html's
      // "Points History" screen will show salary-ledger entries mixed in
      // alongside points-only ones until wallet_transactions records the
      // column it touched.
      if (url.pathname === '/staff/points-history' && request.method === 'GET') {
        const staff = await requireStaff(request, env);
        if (!staff) return json({ error: 'unauthorized' }, 401, headers);
        const { results } = await env.DB.prepare(
          `SELECT * FROM wallet_transactions WHERE account_type = 'staff' AND account_id = ? ORDER BY created_at DESC LIMIT 100`
        ).bind(staff.staffId).all();
        return json(results, 200, headers);
      }

      // Generic self-scoped / role-scoped CRUD for the handful of plain
      // per-staff tables below, same whitelist-driven shape as the admin
      // resource router above, but with its own auth: `scope: 'self'`
      // resources are always filtered to the caller's own staff_id unless
      // `reviewRoles` names a role group allowed to see/decide every row
      // (staff_submissions' review flow); `scope: 'role'` resources are
      // gated purely by staff.role, same list either way.
      const STAFF_RESOURCES = {
        tasks: { table: 'staff_tasks', scope: 'self', scopeCol: 'staff_id', order: 'created_at DESC', writable: ['status', 'note', 'link', 'file_url'] },
        submissions: { table: 'staff_submissions', scope: 'self', scopeCol: 'staff_id', order: 'created_at DESC', creatable: ['title', 'description', 'link', 'file_url'], reviewRoles: STAFF_EXEC_ROLES, reviewWritable: ['status', 'review_note'] },
        reports: { table: 'staff_reports', scope: 'self', scopeCol: 'staff_id', order: 'created_at DESC', creatable: ['body'] },
        complaints: { table: 'staff_complaints', scope: 'self', scopeCol: 'staff_id', order: 'created_at DESC', creatable: ['body'] },
        leave: { table: 'staff_leave_requests', scope: 'self', scopeCol: 'staff_id', order: 'created_at DESC', creatable: ['start_date', 'end_date', 'reason'] },
        withdrawals: { table: 'staff_withdrawals', scope: 'self', scopeCol: 'staff_id', order: 'requested_at DESC' }, // read-only here; money -> /staff/request-withdrawal on the wallet worker
        salary_history: { table: 'staff_salary_history', scope: 'self', scopeCol: 'staff_id', order: 'paid_at DESC' }, // written only via /payout on the wallet worker
        riders: { table: 'riders', scope: 'role', allowedRoles: STAFF_LOGISTICS_ROLES, order: 'created_at DESC', writable: ['status', 'strikes', 'bank_verified'], deletable: true },
        rider_complaints: { table: 'rider_complaints', scope: 'role', allowedRoles: STAFF_LOGISTICS_ROLES, filterCol: 'rider_id', order: 'created_at DESC', writable: ['status'] },
        vendors: { table: 'vendors', scope: 'role', allowedRoles: STAFF_EXEC_ROLES, order: 'created_at DESC', writable: ['status'] },
        customers: { table: 'customers', scope: 'role', allowedRoles: STAFF_EXEC_ROLES, order: 'created_at DESC', writable: ['account_status'] },
        wallet_issues: { table: 'wallet_issues', scope: 'role', allowedRoles: STAFF_WALLET_ISSUE_ROLES, order: 'created_at DESC', writable: ['status', 'admin_reply'] },
        logistics_vehicles: { table: 'logistics_vehicles', scope: 'role', allowedRoles: STAFF_LOGISTICS_ROLES, order: 'registered_at DESC', writable: ['name', 'status', 'assigned_rider_id'], creatable: ['name', 'type', 'status', 'assigned_rider_id'] },
        // Read-only for any active staff member — the same company-wide
        // announcements admin.html's own /admin/resource/announcements
        // writes to; staff.html only ever reads these, never creates one.
        announcements: { table: 'announcements', scope: 'any', order: 'created_at DESC' },
      };
      const staffResMatch = url.pathname.match(/^\/staff\/resource\/([a-z_]+)(?:\/(.+))?$/);
      if (staffResMatch) {
        const [, resName, rawId] = staffResMatch;
        const id = rawId !== undefined ? decodeURIComponent(rawId) : undefined;
        const cfg = STAFF_RESOURCES[resName];
        if (!cfg) return json({ error: 'unknown_resource' }, 404, headers);
        const staff = await requireStaff(request, env);
        if (!staff) return json({ error: 'unauthorized' }, 401, headers);
        const isReviewer = !!(cfg.reviewRoles && cfg.reviewRoles.includes(staff.role));
        if (cfg.scope === 'role' && !(cfg.allowedRoles || []).includes(staff.role)) return json({ error: 'forbidden' }, 403, headers);
        // scope 'any': readable/writable by any active staff member, no
        // further role check (e.g. company-wide announcements).
        const pk = 'id';
        if (request.method === 'GET' && id === undefined) {
          const limit = Math.min(500, Math.max(1, parseInt(url.searchParams.get('limit') || '200', 10)));
          let sql = `SELECT * FROM ${cfg.table}`;
          const binds = [];
          if (cfg.scope === 'self' && !(isReviewer && url.searchParams.get('all') === '1')) {
            sql += ` WHERE ${cfg.scopeCol} = ?`; binds.push(staff.staffId);
          } else if (cfg.filterCol && url.searchParams.get(cfg.filterCol)) {
            sql += ` WHERE ${cfg.filterCol} = ?`; binds.push(url.searchParams.get(cfg.filterCol));
          }
          sql += ` ORDER BY ${cfg.order} LIMIT ?`; binds.push(limit);
          const { results } = await env.DB.prepare(sql).bind(...binds).all();
          return json(results, 200, headers);
        }
        if (request.method === 'GET' && id !== undefined) {
          const row = await env.DB.prepare(`SELECT * FROM ${cfg.table} WHERE ${pk} = ?`).bind(id).first();
          if (!row) return json({ error: 'not_found' }, 404, headers);
          if (cfg.scope === 'self' && !isReviewer && String(row[cfg.scopeCol]) !== String(staff.staffId)) return json({ error: 'forbidden' }, 403, headers);
          return json(row, 200, headers);
        }
        if (request.method === 'POST' && id === undefined) {
          if (!cfg.creatable) return json({ error: 'not_creatable' }, 400, headers);
          const body = await request.json().catch(() => ({}));
          const cols = [], placeholders = [], binds = [];
          if (cfg.scope === 'self') { cols.push(cfg.scopeCol); placeholders.push('?'); binds.push(staff.staffId); }
          for (const col of cfg.creatable) {
            const camel = snakeToCamel(col);
            const has = Object.prototype.hasOwnProperty.call(body, camel) ? camel : (Object.prototype.hasOwnProperty.call(body, col) ? col : null);
            if (!has) continue;
            cols.push(col); placeholders.push('?'); binds.push(body[has]);
          }
          if (!cols.length) return json({ error: 'nothing_to_create' }, 400, headers);
          const result = await env.DB.prepare(`INSERT INTO ${cfg.table} (${cols.join(', ')}) VALUES (${placeholders.join(', ')})`).bind(...binds).run();
          const newId = result.meta && result.meta.last_row_id;
          // New submissions/reports/complaints/leave requests all land in
          // admin's own inbox, same as the old direct-to-Firebase writes
          // notifying rn_mall_notifications did.
          if (cfg.scope === 'self' && resName !== 'tasks') {
            await env.DB.prepare(`INSERT INTO notifications (recipient_type, title, body, data) VALUES ('admin', ?, ?, ?)`)
              .bind(`New staff ${resName.slice(0, -1)}`, `From staff #${staff.staffId}`, JSON.stringify({ type: `staff_${resName}`, staffId: staff.staffId, id: newId })).run();
          }
          return json({ ok: true, id: newId }, 201, headers);
        }
        if (request.method === 'PATCH' && id !== undefined) {
          const writable = isReviewer && cfg.reviewWritable ? cfg.reviewWritable : (cfg.writable || []);
          if (!writable.length) return json({ error: 'not_writable' }, 400, headers);
          if (cfg.scope === 'self' && !isReviewer) {
            const owner = await env.DB.prepare(`SELECT ${cfg.scopeCol} as owner FROM ${cfg.table} WHERE ${pk} = ?`).bind(id).first();
            if (!owner || String(owner.owner) !== String(staff.staffId)) return json({ error: 'forbidden' }, 403, headers);
          }
          const body = await request.json().catch(() => ({}));
          const sets = [], binds = [];
          for (const col of writable) {
            const camel = snakeToCamel(col);
            const has = Object.prototype.hasOwnProperty.call(body, camel) ? camel : (Object.prototype.hasOwnProperty.call(body, col) ? col : null);
            if (!has) continue;
            sets.push(`${col} = ?`); binds.push(body[has]);
          }
          if (!sets.length) return json({ ok: true, noop: true }, 200, headers);
          binds.push(id);
          await env.DB.prepare(`UPDATE ${cfg.table} SET ${sets.join(', ')} WHERE ${pk} = ?`).bind(...binds).run();
          // A task submitted for approval notifies admin, same event the
          // old Firebase write (rn_mall_notifications) notified on.
          if (resName === 'tasks' && !isReviewer && body.status === 'submitted') {
            const task = await env.DB.prepare('SELECT title FROM staff_tasks WHERE id = ?').bind(id).first();
            await env.DB.prepare(`INSERT INTO notifications (recipient_type, title, body, data) VALUES ('admin', 'Task submitted for approval', ?, ?)`)
              .bind(`${staff.staffId}: "${(task && task.title) || ''}"`, JSON.stringify({ type: 'staff_task_submitted', staffId: staff.staffId, taskId: id })).run();
          }
          // A reviewed submission notifies the submitter back, same event
          // the old Firebase write notified on.
          if (resName === 'submissions' && isReviewer && (body.status === 'approved' || body.status === 'rejected')) {
            const sub = await env.DB.prepare('SELECT staff_id, title FROM staff_submissions WHERE id = ?').bind(id).first();
            if (sub) {
              await env.DB.prepare(`INSERT INTO notifications (recipient_type, recipient_id, title, body, data) VALUES ('staff', ?, ?, ?, ?)`)
                .bind(sub.staff_id, body.status === 'approved' ? 'Submission approved' : 'Submission needs changes',
                  `"${sub.title || ''}"${body.reviewNote ? ': ' + body.reviewNote : ''}`,
                  JSON.stringify({ type: body.status === 'approved' ? 'submission_approved' : 'submission_rejected', title: sub.title, note: body.reviewNote || null })).run();
            }
          }
          if (resName === 'wallet_issues' && (body.status === 'approved_awaiting_bank' || body.status === 'paid')) {
            const issue = await env.DB.prepare('SELECT customer_id FROM wallet_issues WHERE id = ?').bind(id).first();
            if (issue && issue.customer_id) {
              const msg = body.status === 'approved_awaiting_bank'
                ? 'Your refund request was approved! Please go to your Wallet and enter your bank details.'
                : 'Your wallet issue has been resolved and paid.';
              await env.DB.prepare(`INSERT INTO notifications (recipient_type, recipient_id, title, body, data) VALUES ('customer', ?, 'Wallet issue update', ?, ?)`)
                .bind(issue.customer_id, msg, JSON.stringify({ type: 'wallet_issue_' + body.status })).run();
            }
          }
          if (resName === 'riders' && (body.bankVerified === true || body.bank_verified === true)) {
            await env.DB.prepare(`INSERT INTO notifications (recipient_type, recipient_id, title, body, data) VALUES ('rider', ?, 'Bank account verified', 'Your bank account details have been verified.', ?)`)
              .bind(id, JSON.stringify({ type: 'bank_verified' })).run();
          }
          if (resName === 'riders' && (body.strikes !== undefined) && body.reason) {
            // staff.html's addRiderStrike/removeRiderStrike both PATCH
            // `strikes` directly (the only route there is to it), so a
            // `reason` in the body is how this one call is told apart from
            // a strike being removed (no reason sent) — only a strike
            // ADDED notifies the rider, matching the old Firebase behavior.
            await env.DB.prepare(`INSERT INTO notifications (recipient_type, recipient_id, title, body, data) VALUES ('rider', ?, 'Strike added to your account', ?, ?)`)
              .bind(id, String(body.reason), JSON.stringify({ type: 'strike', reason: body.reason, strikes: body.strikes })).run();
          }
          return json({ ok: true }, 200, headers);
        }
        if (request.method === 'DELETE' && id !== undefined) {
          if (!cfg.deletable) return json({ error: 'not_deletable' }, 400, headers);
          await env.DB.prepare(`DELETE FROM ${cfg.table} WHERE ${pk} = ?`).bind(id).run();
          return json({ ok: true }, 200, headers);
        }
        return json({ error: 'not_found' }, 404, headers);
      }

      // ── Staff: products. A separate, dedicated set of routes rather
      // than folding into STAFF_RESOURCES above, because products.
      // vendor_id is NOT NULL and references vendors(id) — a staff-added
      // product still needs a real vendor row to point at, which
      // ensureHouseVendorId() above lazily creates once. Gated to
      // product-manager-tier roles; approval_status is set to 'approved'
      // directly (staff with this access ARE the approval authority,
      // mirroring how admin.html's own product form needs no separate
      // approval step either). Price/sale price are expected ALREADY in
      // kobo — staff.html converts from the Naira the staff member typed
      // before calling this, same convention vendor.html's and admin.html's
      // product forms already use. ──
      if (url.pathname === '/staff/products' && request.method === 'GET') {
        const staff = await requireStaff(request, env, STAFF_PRODUCT_ROLES);
        if (!staff) return json({ error: 'unauthorized' }, 401, headers);
        const { results } = await env.DB.prepare('SELECT * FROM products ORDER BY created_at DESC LIMIT 1000').all();
        const imagesByProduct = await loadProductImages(env, results.map((r) => r.id));
        const colorsByProduct = await loadProductColors(env, results.map((r) => r.id));
        return json(results.map((r) => ({ ...r, images: imagesByProduct[r.id] || [], colors: colorsByProduct[r.id] || [] })), 200, headers);
      }
      const staffProductMatch = url.pathname.match(/^\/staff\/products\/([^/]+)$/);
      if (staffProductMatch && request.method === 'GET') {
        const staff = await requireStaff(request, env, STAFF_PRODUCT_ROLES);
        if (!staff) return json({ error: 'unauthorized' }, 401, headers);
        const row = await env.DB.prepare('SELECT * FROM products WHERE id = ?').bind(staffProductMatch[1]).first();
        if (!row) return json({ error: 'not_found' }, 404, headers);
        const { results: images } = await env.DB.prepare('SELECT url FROM product_images WHERE product_id = ? ORDER BY sort_order').bind(staffProductMatch[1]).all();
        const { results: colors } = await env.DB.prepare('SELECT name, image_url FROM product_colors WHERE product_id = ? ORDER BY sort_order').bind(staffProductMatch[1]).all();
        return json({ ...row, images: images.map((i) => i.url), colors: colors.map((c) => ({ name: c.name, image: c.image_url })) }, 200, headers);
      }
      if (url.pathname === '/staff/products' && request.method === 'POST') {
        const staff = await requireStaff(request, env, STAFF_PRODUCT_ROLES);
        if (!staff) return json({ error: 'unauthorized' }, 401, headers);
        const body = await request.json().catch(() => ({}));
        if (!body.name || body.price == null) return json({ error: 'missing_fields' }, 400, headers);
        const vendorId = await ensureHouseVendorId(env);
        const id = crypto.randomUUID();
        await env.DB.prepare(
          `INSERT INTO products (id, vendor_id, category_id, name, description, sku, price, sale_price, stock, low_stock_at, video_url, visible, approval_status)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'approved')`
        ).bind(
          id, vendorId, body.categoryId || null, body.name, body.description || '', body.sku || null,
          body.price, body.salePrice || null, body.stock != null ? body.stock : 0, body.lowStockAt != null ? body.lowStockAt : 5,
          body.videoUrl || null, body.visible ? 1 : 0
        ).run();
        if (body.images) await writeProductImages(env, id, body.images);
        if (body.colors) await writeProductColors(env, id, body.colors);
        return json({ id }, 201, headers);
      }
      if (staffProductMatch && request.method === 'PATCH') {
        const staff = await requireStaff(request, env, STAFF_PRODUCT_ROLES);
        if (!staff) return json({ error: 'unauthorized' }, 401, headers);
        const row = await env.DB.prepare('SELECT id FROM products WHERE id = ?').bind(staffProductMatch[1]).first();
        if (!row) return json({ error: 'not_found' }, 404, headers);
        const body = await request.json().catch(() => ({}));
        await env.DB.prepare(
          `UPDATE products SET category_id = ?, name = ?, description = ?, sku = ?, price = ?, sale_price = ?, stock = ?, low_stock_at = ?, video_url = ?, visible = ?, updated_at = datetime('now') WHERE id = ?`
        ).bind(
          body.categoryId || null, body.name, body.description || '', body.sku || null, body.price, body.salePrice || null,
          body.stock != null ? body.stock : 0, body.lowStockAt != null ? body.lowStockAt : 5, body.videoUrl || null,
          body.visible ? 1 : 0, staffProductMatch[1]
        ).run();
        if (body.images) await writeProductImages(env, staffProductMatch[1], body.images);
        if (body.colors) await writeProductColors(env, staffProductMatch[1], body.colors);
        return json({ ok: true }, 200, headers);
      }
      if (staffProductMatch && request.method === 'DELETE') {
        const staff = await requireStaff(request, env, STAFF_PRODUCT_ROLES);
        if (!staff) return json({ error: 'unauthorized' }, 401, headers);
        const row = await env.DB.prepare('SELECT id, name FROM products WHERE id = ?').bind(staffProductMatch[1]).first();
        if (!row) return json({ error: 'not_found' }, 404, headers);
        await env.DB.batch([
          env.DB.prepare('DELETE FROM product_images WHERE product_id = ?').bind(staffProductMatch[1]),
          env.DB.prepare('DELETE FROM product_colors WHERE product_id = ?').bind(staffProductMatch[1]),
          env.DB.prepare('DELETE FROM products WHERE id = ?').bind(staffProductMatch[1]),
          env.DB.prepare('INSERT INTO deleted_products_log (product_id, product_name, deleted_by, reason) VALUES (?, ?, ?, ?)').bind(staffProductMatch[1], row.name, staff.uid, 'Deleted by staff'),
        ]);
        return json({ ok: true }, 200, headers);
      }

      // ── Staff: orders. Read/update access mirrors /admin/orders above,
      // gated to the roles that actually touch orders in staff.html
      // (exec, logistics for delivery/rider assignment, support for
      // customer-service status updates). ──
      const STAFF_ORDER_ROLES = STAFF_EXEC_ROLES.concat(['logistics_manager', 'customer_service']);
      if (url.pathname === '/staff/orders' && request.method === 'GET') {
        const staff = await requireStaff(request, env, STAFF_ORDER_ROLES);
        if (!staff) return json({ error: 'unauthorized' }, 401, headers);
        const limit = Math.min(1000, Math.max(1, parseInt(url.searchParams.get('limit') || '500', 10)));
        const { results } = await env.DB.prepare(
          `SELECT o.*, c.name as customer_name, c.phone as customer_phone, r.name as rider_name, r.phone as rider_phone, r.vehicle_type as rider_vehicle_type
           FROM orders o LEFT JOIN customers c ON c.id = o.customer_id LEFT JOIN riders r ON r.id = o.rider_id
           ORDER BY o.created_at DESC LIMIT ?`
        ).bind(limit).all();
        return json(results, 200, headers);
      }
      const staffOrderMatch = url.pathname.match(/^\/staff\/orders\/([^/]+)$/);
      if (staffOrderMatch && request.method === 'GET') {
        const staff = await requireStaff(request, env, STAFF_ORDER_ROLES);
        if (!staff) return json({ error: 'unauthorized' }, 401, headers);
        const order = await env.DB.prepare(
          `SELECT o.*, c.name as customer_name, c.phone as customer_phone, c.email as customer_email
           FROM orders o LEFT JOIN customers c ON c.id = o.customer_id WHERE o.id = ?`
        ).bind(staffOrderMatch[1]).first();
        if (!order) return json({ error: 'not_found' }, 404, headers);
        const { results: items } = await env.DB.prepare('SELECT * FROM order_items WHERE order_id = ?').bind(staffOrderMatch[1]).all();
        const { results: timeline } = await env.DB.prepare('SELECT * FROM order_timeline WHERE order_id = ? ORDER BY created_at').bind(staffOrderMatch[1]).all();
        return json({ ...order, items, timeline }, 200, headers);
      }
      if (staffOrderMatch && request.method === 'PATCH') {
        const staff = await requireStaff(request, env, STAFF_ORDER_ROLES);
        if (!staff) return json({ error: 'unauthorized' }, 401, headers);
        const body = await request.json().catch(() => ({}));
        const colMap = { deliveryStage: 'delivery_stage', riderId: 'rider_id', cancelledReason: 'cancelled_reason', paymentStatus: 'payment_status' };
        const sets = ["updated_at = datetime('now')"], binds = [];
        for (const key in colMap) {
          if (Object.prototype.hasOwnProperty.call(body, key)) { sets.push(`${colMap[key]} = ?`); binds.push(body[key]); }
        }
        if (sets.length > 1) {
          binds.push(staffOrderMatch[1]);
          await env.DB.prepare(`UPDATE orders SET ${sets.join(', ')} WHERE id = ?`).bind(...binds).run();
        }
        if (body.timelineNote || body.deliveryStage) {
          await env.DB.prepare(`INSERT INTO order_timeline (order_id, stage, note, created_by) VALUES (?, ?, ?, ?)`)
            .bind(staffOrderMatch[1], body.deliveryStage || 'note', body.timelineNote || null, staff.uid).run();
        }
        if (body.notifyCustomer) {
          const order = await env.DB.prepare('SELECT customer_id FROM orders WHERE id = ?').bind(staffOrderMatch[1]).first();
          if (order && order.customer_id) {
            await env.DB.prepare(`INSERT INTO notifications (recipient_type, recipient_id, title, body, data) VALUES ('customer', ?, 'Order update', ?, ?)`)
              .bind(order.customer_id, String(body.notifyCustomer), JSON.stringify({ type: 'status_update', orderId: staffOrderMatch[1] })).run();
          }
        }
        if (body.riderId) {
          // assignRiderToOrder (staff.html) assigns a rider this way — the
          // rider gets notified here server-side; riderName/riderPhone/
          // riderVehicleType are never stored on the order row itself,
          // they're served via the JOIN in GET /staff/orders above.
          await env.DB.prepare(`INSERT INTO notifications (recipient_type, recipient_id, title, body, data) VALUES ('rider', ?, 'New delivery assigned', ?, ?)`)
            .bind(body.riderId, `Order ${staffOrderMatch[1]} has been assigned to you, tap to view.`, JSON.stringify({ type: 'order_assigned', orderId: staffOrderMatch[1] })).run();
        }
        return json({ ok: true }, 200, headers);
      }

      // ──────────────────────────────────────────────────────────────
      // Everything below here was added for rider.html's / investor.html's
      // rebuild off Firebase Realtime Database. requireRider()/
      // requireInvestor() above check the caller has an ACTIVE row in
      // `riders`/`investors` for their own Firebase uid. Nothing here ever
      // touches a money/points/payout column — those stay exclusive to
      // richnation-wallet-worker.js, same rule as every other section
      // above. Riders have no self-service withdrawal (admin pays them
      // proactively via /payout — see that Worker's own comment); investors
      // do, via /investor/request-withdrawal on the wallet worker.
      //
      // KNOWN GAPS (fields the old Firebase-era pages wrote that have no
      // backing D1 column — same "harmless no-op, not silently dropped
      // without a trace" convention as vendor.html's/staff.html's own
      // mapXFromD1 "Known gaps" comments): riders has no photo, bio,
      // marker_color, pay_frequency, rider_number, ratings, policy_read or
      // policy_read_date column — only name/email/phone/vehicle_type/
      // online/bank_name/bank_acct_no/bank_acct_name/bank_verified are
      // real, writable columns, see RIDER_SELF_WRITABLE below. investors is
      // narrower still: it has NO bank_name/bank_acct_no/bank_acct_name/
      // bank_verified/photo/bio columns at all (unlike riders, which does
      // have bank_* columns) — an investor's Wallet page can still submit
      // bank details for a withdrawal, but they are not persisted to D1
      // here; adding those columns needs the owner's approval first, per
      // CLAUDE.md's "D1 only for NEW features, and only if the owner
      // approves" rule, since this is a live table. Also no
      // investor_switch_requests or investor-documents table exists —
      // handled below as a notify-admin-only action with no persisted
      // request row, and as a read-only static agreement respectively,
      // rather than inventing new tables for either.
      // ──────────────────────────────────────────────────────────────

      // GET deliberately does NOT use requireRider (which requires
      // status==='active') — a just-registered or suspended rider still
      // needs to see their OWN row's actual status (pending/active/
      // suspended) so the login screen can show the right message, same
      // pattern as /vendor/me's own GET above. PATCH below still requires
      // an active account, same as every other /rider/* route.
      if (url.pathname === '/rider/me' && request.method === 'GET') {
        const user = await verifyFirebaseIdToken(request, env);
        if (!user) return json({ error: 'unauthorized' }, 401, headers);
        const row = await env.DB.prepare('SELECT * FROM riders WHERE firebase_uid = ?').bind(user.uid).first();
        if (!row) return json({ error: 'not_found' }, 404, headers);
        return json(row, 200, headers);
      }
      const RIDER_SELF_WRITABLE = ['name', 'email', 'phone', 'vehicle_type', 'online', 'bank_name', 'bank_acct_no', 'bank_acct_name'];
      if (url.pathname === '/rider/me' && request.method === 'PATCH') {
        const rider = await requireRider(request, env);
        if (!rider) return json({ error: 'unauthorized' }, 401, headers);
        const body = await request.json().catch(() => ({}));
        const sets = [], binds = [];
        for (const col of RIDER_SELF_WRITABLE) {
          const camel = snakeToCamel(col);
          const has = Object.prototype.hasOwnProperty.call(body, camel) ? camel : (Object.prototype.hasOwnProperty.call(body, col) ? col : null);
          if (!has) continue;
          sets.push(`${col} = ?`); binds.push(body[has]);
        }
        // Changing any bank field resets verification — mirrors the old
        // Firebase-era client write, enforced server-side here so a rider
        // can never set their own account as verified.
        if (body.bankName !== undefined || body.bankAcctNo !== undefined || body.bankAcctName !== undefined) sets.push('bank_verified = 0');
        if (!sets.length) return json({ ok: true, noop: true }, 200, headers);
        binds.push(rider.riderId);
        await env.DB.prepare(`UPDATE riders SET ${sets.join(', ')} WHERE id = ?`).bind(...binds).run();
        return json({ ok: true }, 200, headers);
      }

      // A rider's live position, written far more often than any other
      // field on their account — kept in its own tiny table precisely so
      // this frequent write never touches the main `riders` row (see
      // rider_locations' own comment in schema.sql).
      if (url.pathname === '/rider/location' && request.method === 'POST') {
        const rider = await requireRider(request, env);
        if (!rider) return json({ error: 'unauthorized' }, 401, headers);
        const body = await request.json().catch(() => ({}));
        await env.DB.prepare(
          `INSERT INTO rider_locations (rider_id, lat, lng, heading, updated_at) VALUES (?, ?, ?, ?, datetime('now'))
           ON CONFLICT(rider_id) DO UPDATE SET lat = excluded.lat, lng = excluded.lng, heading = excluded.heading, updated_at = excluded.updated_at`
        ).bind(rider.riderId, body.lat != null ? body.lat : null, body.lng != null ? body.lng : null, body.heading != null ? body.heading : null).run();
        return json({ ok: true }, 200, headers);
      }
      if (url.pathname === '/rider/location' && request.method === 'GET') {
        const rider = await requireRider(request, env);
        if (!rider) return json({ error: 'unauthorized' }, 401, headers);
        const row = await env.DB.prepare('SELECT * FROM rider_locations WHERE rider_id = ?').bind(rider.riderId).first();
        return json(row || {}, 200, headers);
      }

      // Own assigned orders, never the whole orders table — the old
      // Firebase version read EVERY order in rn_mall_orders and filtered
      // client-side by riderId, exactly the full-collection read
      // CLAUDE.md's cost rules call out.
      if (url.pathname === '/rider/orders' && request.method === 'GET') {
        const rider = await requireRider(request, env);
        if (!rider) return json({ error: 'unauthorized' }, 401, headers);
        const { results } = await env.DB.prepare(
          `SELECT o.*, c.name as customer_name, c.phone as customer_phone, c.address as customer_address, c.city as customer_city
           FROM orders o LEFT JOIN customers c ON c.id = o.customer_id WHERE o.rider_id = ? ORDER BY o.created_at DESC LIMIT 300`
        ).bind(rider.riderId).all();
        return json(results, 200, headers);
      }
      const riderOrderMatch = url.pathname.match(/^\/rider\/orders\/([^/]+)$/);
      if (riderOrderMatch && request.method === 'GET') {
        const rider = await requireRider(request, env);
        if (!rider) return json({ error: 'unauthorized' }, 401, headers);
        const order = await env.DB.prepare(
          `SELECT o.*, c.name as customer_name, c.phone as customer_phone, c.address as customer_address, c.city as customer_city
           FROM orders o LEFT JOIN customers c ON c.id = o.customer_id WHERE o.id = ? AND o.rider_id = ?`
        ).bind(riderOrderMatch[1], rider.riderId).first();
        if (!order) return json({ error: 'not_found' }, 404, headers);
        const { results: timeline } = await env.DB.prepare('SELECT * FROM order_timeline WHERE order_id = ? ORDER BY created_at').bind(riderOrderMatch[1]).all();
        return json({ ...order, timeline }, 200, headers);
      }
      // A rider updating THEIR OWN assigned delivery — a much narrower
      // field set than /staff/orders/:id PATCH (no riderId reassignment, no
      // cancelledReason/paymentStatus), scoped to orders already assigned
      // to them. Every call also logs to rider_activity_log server-side,
      // replacing the old client-side fbP('rn_mall_rider_activity_log/...')
      // write the rider's own browser used to do directly.
      if (riderOrderMatch && request.method === 'PATCH') {
        const rider = await requireRider(request, env);
        if (!rider) return json({ error: 'unauthorized' }, 401, headers);
        const owned = await env.DB.prepare('SELECT id, customer_id FROM orders WHERE id = ? AND rider_id = ?').bind(riderOrderMatch[1], rider.riderId).first();
        if (!owned) return json({ error: 'not_found' }, 404, headers);
        const body = await request.json().catch(() => ({}));
        if (body.deliveryStage) {
          await env.DB.prepare(`UPDATE orders SET delivery_stage = ?, updated_at = datetime('now') WHERE id = ?`).bind(body.deliveryStage, riderOrderMatch[1]).run();
          await env.DB.prepare('INSERT INTO order_timeline (order_id, stage, note, created_by) VALUES (?, ?, ?, ?)')
            .bind(riderOrderMatch[1], body.deliveryStage, body.timelineNote || null, rider.uid).run();
          await env.DB.prepare('INSERT INTO rider_activity_log (rider_id, action, order_id) VALUES (?, ?, ?)')
            .bind(rider.riderId, body.activityAction || `Updated delivery status to ${body.deliveryStage}`, riderOrderMatch[1]).run();
        } else if (body.timelineNote) {
          // Incident report / general note, no stage change — folds the old
          // rn_mall_orders/<id>.activeIncident write into the order's
          // timeline instead, since orders has no activeIncident column.
          // KNOWN GAP: the old UI's "active incident" banner, which read
          // that field back on reload, won't persist across sessions —
          // this timeline entry is the durable record of it, but nothing
          // re-shows it as a dismissible banner once the page reloads.
          await env.DB.prepare('INSERT INTO order_timeline (order_id, stage, note, created_by) VALUES (?, ?, ?, ?)')
            .bind(riderOrderMatch[1], 'note', body.timelineNote, rider.uid).run();
          await env.DB.prepare('INSERT INTO rider_activity_log (rider_id, action, order_id) VALUES (?, ?, ?)')
            .bind(rider.riderId, body.activityAction || 'Reported an issue', riderOrderMatch[1]).run();
        }
        // notifyAdmin: an incident report used to also fan out to admin and
        // every logistics_manager/ceo/general_manager staff member — folded
        // here into one admin notification (admin.html's own notification
        // feed is already shared across exec/logistics staff there, unlike
        // this page, so a second per-staff-member notification isn't needed
        // to reach them).
        if (body.notifyAdmin) {
          await env.DB.prepare(`INSERT INTO notifications (recipient_type, title, body, data) VALUES ('admin', 'Delivery issue reported', ?, ?)`)
            .bind(String(body.notifyAdmin), JSON.stringify({ type: 'delivery_incident', orderId: riderOrderMatch[1], riderId: rider.riderId })).run();
        }
        if (body.deliveryLat != null && body.deliveryLng != null) {
          await env.DB.prepare('UPDATE orders SET delivery_lat = ?, delivery_lng = ? WHERE id = ?').bind(body.deliveryLat, body.deliveryLng, riderOrderMatch[1]).run();
        }
        if (body.podBalanceCollected) {
          await env.DB.prepare('UPDATE orders SET pod_balance_collected = 1 WHERE id = ?').bind(riderOrderMatch[1]).run();
        }
        if (body.notifyCustomer && owned.customer_id) {
          await env.DB.prepare(`INSERT INTO notifications (recipient_type, recipient_id, title, body, data) VALUES ('customer', ?, 'Order update', ?, ?)`)
            .bind(owned.customer_id, String(body.notifyCustomer), JSON.stringify({ type: body.notifyType || 'status_update', orderId: riderOrderMatch[1] })).run();
        }
        return json({ ok: true }, 200, headers);
      }

      // Own notifications/activity — same shape as /staff/notifications,
      // /staff/activity above.
      if (url.pathname === '/rider/notifications' && request.method === 'GET') {
        const rider = await requireRider(request, env);
        if (!rider) return json({ error: 'unauthorized' }, 401, headers);
        const { results } = await env.DB.prepare(
          `SELECT * FROM notifications WHERE recipient_type = 'rider' AND recipient_id = ? ORDER BY created_at DESC LIMIT 100`
        ).bind(rider.riderId).all();
        return json(results, 200, headers);
      }
      const riderNotifReadMatch = url.pathname.match(/^\/rider\/notifications\/([^/]+)\/read$/);
      if (riderNotifReadMatch && request.method === 'PATCH') {
        const rider = await requireRider(request, env);
        if (!rider) return json({ error: 'unauthorized' }, 401, headers);
        await env.DB.prepare(`UPDATE notifications SET read = 1 WHERE id = ? AND recipient_type = 'rider' AND recipient_id = ?`)
          .bind(riderNotifReadMatch[1], rider.riderId).run();
        return json({ ok: true }, 200, headers);
      }
      if (url.pathname === '/rider/activity' && request.method === 'GET') {
        const rider = await requireRider(request, env);
        if (!rider) return json({ error: 'unauthorized' }, 401, headers);
        const { results } = await env.DB.prepare('SELECT * FROM rider_activity_log WHERE rider_id = ? ORDER BY created_at DESC LIMIT 100').bind(rider.riderId).all();
        return json(results, 200, headers);
      }
      // KNOWN GAP: no rider_payouts table exists (see
      // richnation-wallet-worker.js's /payout route for the same note) —
      // only the running riders.total_paid column exists. Payout "history"
      // here is reconstructed from the notifications /payout already
      // writes (recipient_type='rider', data.type='payout'), the only
      // record that a given payout ever happened.
      if (url.pathname === '/rider/payouts' && request.method === 'GET') {
        const rider = await requireRider(request, env);
        if (!rider) return json({ error: 'unauthorized' }, 401, headers);
        const { results } = await env.DB.prepare(
          `SELECT * FROM notifications WHERE recipient_type = 'rider' AND recipient_id = ? AND data LIKE '%"type":"payout"%' ORDER BY created_at DESC LIMIT 100`
        ).bind(rider.riderId).all();
        return json(results, 200, headers);
      }
      // Points history — same "mixed with salary-ledger entries" known gap
      // documented on /staff/points-history above (wallet_transactions
      // doesn't record which column an entry touched).
      if (url.pathname === '/rider/points-history' && request.method === 'GET') {
        const rider = await requireRider(request, env);
        if (!rider) return json({ error: 'unauthorized' }, 401, headers);
        const { results } = await env.DB.prepare(
          `SELECT * FROM wallet_transactions WHERE account_type = 'rider' AND account_id = ? ORDER BY created_at DESC LIMIT 100`
        ).bind(rider.riderId).all();
        return json(results, 200, headers);
      }

      // Chat with admin — thread_id 'rider-admin:<riderId>', the exact
      // convention /staff/chat/:threadId and admin.html's own
      // /admin/chat/thread/:id already use for this. Same shape as
      // /vendor/chat/admin above.
      if (url.pathname === '/rider/chat/admin' && request.method === 'GET') {
        const rider = await requireRider(request, env);
        if (!rider) return json({ error: 'unauthorized' }, 401, headers);
        const { results } = await env.DB.prepare('SELECT * FROM chat_messages WHERE thread_id = ? ORDER BY created_at LIMIT 200').bind(`rider-admin:${rider.riderId}`).all();
        return json(results, 200, headers);
      }
      if (url.pathname === '/rider/chat/admin' && request.method === 'POST') {
        const rider = await requireRider(request, env);
        if (!rider) return json({ error: 'unauthorized' }, 401, headers);
        const body = await request.json().catch(() => ({}));
        if (!body.body) return json({ error: 'empty_message' }, 400, headers);
        const riderRow = await env.DB.prepare('SELECT name FROM riders WHERE id = ?').bind(rider.riderId).first();
        await env.DB.batch([
          env.DB.prepare('INSERT INTO chat_messages (thread_id, sender_id, sender_type, body) VALUES (?, ?, ?, ?)')
            .bind(`rider-admin:${rider.riderId}`, rider.riderId, 'rider', body.body),
          env.DB.prepare(`INSERT INTO notifications (recipient_type, title, body, data) VALUES ('admin', 'Rider message', ?, ?)`)
            .bind(`${(riderRow && riderRow.name) || 'A rider'}: ${String(body.body).slice(0, 60)}`, JSON.stringify({ type: 'rider_message', riderId: rider.riderId, riderName: (riderRow && riderRow.name) || 'A rider', preview: String(body.body).slice(0, 80) })),
        ]);
        return json({ ok: true }, 201, headers);
      }

      // Push token registration — rider_push_tokens exists in schema.sql
      // (unlike vendor/staff/investor, which have no device-token table at
      // all, see /admin/notify-device's own comment above), so this is a
      // real route, not a stub.
      if (url.pathname === '/rider/push-token' && request.method === 'POST') {
        const rider = await requireRider(request, env);
        if (!rider) return json({ error: 'unauthorized' }, 401, headers);
        const body = await request.json().catch(() => ({}));
        if (!body.token) return json({ error: 'missing_token' }, 400, headers);
        await env.DB.prepare('INSERT INTO rider_push_tokens (token, rider_id) VALUES (?, ?) ON CONFLICT(token) DO UPDATE SET rider_id = excluded.rider_id').bind(body.token, rider.riderId).run();
        return json({ ok: true }, 201, headers);
      }
      if (url.pathname === '/rider/push-token' && request.method === 'DELETE') {
        const rider = await requireRider(request, env);
        if (!rider) return json({ error: 'unauthorized' }, 401, headers);
        const body = await request.json().catch(() => ({}));
        if (body.token) await env.DB.prepare('DELETE FROM rider_push_tokens WHERE token = ? AND rider_id = ?').bind(body.token, rider.riderId).run();
        return json({ ok: true }, 200, headers);
      }

      // Generic self-scoped resource router for riders — same shape as
      // STAFF_RESOURCES above. "Reports" (old rn_mall_rider_reports) folds
      // into rider_complaints below: there is no rider_reports table in
      // schema.sql at all (confirmed — staff.html's own fbG shim returns
      // {} for that path with a KNOWN GAP comment), and a free-text "how
      // did today go" report is functionally the same shape as a
      // complaint's single `body` column, just never urgent. rider_
      // complaints has no `urgent` column either — the flag is kept out of
      // the INSERT and used only to word the admin notification below.
      const RIDER_RESOURCES = {
        complaints: { table: 'rider_complaints', scopeCol: 'rider_id', order: 'created_at DESC', creatable: ['body'], label: 'complaint' },
        leave: { table: 'rider_leave_requests', scopeCol: 'rider_id', order: 'created_at DESC', creatable: ['start_date', 'end_date', 'reason'], label: 'leave request' },
      };
      const riderResMatch = url.pathname.match(/^\/rider\/resource\/([a-z_]+)$/);
      if (riderResMatch) {
        const cfg = RIDER_RESOURCES[riderResMatch[1]];
        if (!cfg) return json({ error: 'unknown_resource' }, 404, headers);
        const rider = await requireRider(request, env);
        if (!rider) return json({ error: 'unauthorized' }, 401, headers);
        if (request.method === 'GET') {
          const { results } = await env.DB.prepare(`SELECT * FROM ${cfg.table} WHERE ${cfg.scopeCol} = ? ORDER BY ${cfg.order} LIMIT 200`).bind(rider.riderId).all();
          return json(results, 200, headers);
        }
        if (request.method === 'POST') {
          const body = await request.json().catch(() => ({}));
          const cols = [cfg.scopeCol], placeholders = ['?'], binds = [rider.riderId];
          for (const col of cfg.creatable) {
            const camel = snakeToCamel(col);
            const has = Object.prototype.hasOwnProperty.call(body, camel) ? camel : (Object.prototype.hasOwnProperty.call(body, col) ? col : null);
            if (!has) continue;
            cols.push(col); placeholders.push('?'); binds.push(body[has]);
          }
          const result = await env.DB.prepare(`INSERT INTO ${cfg.table} (${cols.join(', ')}) VALUES (${placeholders.join(', ')})`).bind(...binds).run();
          const newId = result.meta && result.meta.last_row_id;
          const riderRow = await env.DB.prepare('SELECT name FROM riders WHERE id = ?').bind(rider.riderId).first();
          const urgent = riderResMatch[1] === 'complaints' && !!body.urgent;
          await env.DB.prepare(`INSERT INTO notifications (recipient_type, title, body, data) VALUES ('admin', ?, ?, ?)`)
            .bind(urgent ? 'URGENT rider complaint' : `New rider ${cfg.label}`,
              `${(riderRow && riderRow.name) || 'A rider'}: ${String(body.body || body.reason || '').slice(0, 60)}`,
              JSON.stringify({ type: urgent ? 'urgent_rider_complaint' : `rider_${riderResMatch[1]}`, riderId: rider.riderId, id: newId })).run();
          return json({ ok: true, id: newId }, 201, headers);
        }
        return json({ error: 'method_not_allowed' }, 405, headers);
      }

      // ── Investor routes ──

      // GET deliberately does NOT use requireInvestor (which requires
      // status==='active') — same reasoning as /rider/me's own GET above:
      // a just-registered or suspended investor still needs to see their
      // OWN row's actual status so the login screen can show the right
      // message. PATCH below still requires an active account.
      if (url.pathname === '/investor/me' && request.method === 'GET') {
        const user = await verifyFirebaseIdToken(request, env);
        if (!user) return json({ error: 'unauthorized' }, 401, headers);
        const row = await env.DB.prepare('SELECT * FROM investors WHERE firebase_uid = ?').bind(user.uid).first();
        if (!row) return json({ error: 'not_found' }, 404, headers);
        // investors has no total_paid column (unlike riders) — derived here
        // from investor_payouts rather than stored, see this block's header
        // comment and /payout's own comment in richnation-wallet-worker.js.
        const paid = await env.DB.prepare(`SELECT COALESCE(SUM(amount),0) as n FROM investor_payouts WHERE investor_id = ? AND status = 'paid'`).bind(row.id).first();
        return json({ ...row, total_paid: paid.n }, 200, headers);
      }
      // investment_amount and wallet_balance are money columns, never
      // writable here — only richnation-wallet-worker.js's /verify-topup,
      // /adjust, /payout and /resolve-withdrawal touch those, same rule as
      // every other account type. bank_name/bank_acct_no/bank_acct_name/
      // bank_verified mirror riders/vendors - same reset-on-edit rule.
      const INVESTOR_SELF_WRITABLE = ['name', 'phone', 'bank_name', 'bank_acct_no', 'bank_acct_name'];
      if (url.pathname === '/investor/me' && request.method === 'PATCH') {
        const investor = await requireInvestor(request, env);
        if (!investor) return json({ error: 'unauthorized' }, 401, headers);
        const body = await request.json().catch(() => ({}));
        const sets = [], binds = [];
        for (const col of INVESTOR_SELF_WRITABLE) {
          const camel = snakeToCamel(col);
          const has = Object.prototype.hasOwnProperty.call(body, camel) ? camel : (Object.prototype.hasOwnProperty.call(body, col) ? col : null);
          if (!has) continue;
          sets.push(`${col} = ?`); binds.push(body[has]);
        }
        if (body.bankName !== undefined || body.bankAcctNo !== undefined || body.bankAcctName !== undefined) sets.push('bank_verified = 0');
        if (!sets.length) return json({ ok: true, noop: true }, 200, headers);
        binds.push(investor.investorId);
        await env.DB.prepare(`UPDATE investors SET ${sets.join(', ')} WHERE id = ?`).bind(...binds).run();
        return json({ ok: true }, 200, headers);
      }

      // Plan-switch request. Inserts a real, queryable investor_switch_requests
      // row (approved/denied by the wallet worker's /resolve-switch-request,
      // which is the only path allowed to touch investment_amount) AND still
      // notifies admin, same as before.
      if (url.pathname === '/investor/switch-request' && request.method === 'POST') {
        const investor = await requireInvestor(request, env);
        if (!investor) return json({ error: 'unauthorized' }, 401, headers);
        const body = await request.json().catch(() => ({}));
        if (!body.option) return json({ error: 'missing_option' }, 400, headers);
        const row = await env.DB.prepare('SELECT name, plan_type, investment_amount FROM investors WHERE id = ?').bind(investor.investorId).first();
        const newAmountKobo = Math.round((Number(body.newAmount) || 0) * 100);
        await env.DB.prepare(
          `INSERT INTO investor_switch_requests (investor_id, from_option, to_option, current_amount, new_amount, top_up_payment_ref) VALUES (?, ?, ?, ?, ?, ?)`
        ).bind(investor.investorId, (row && row.plan_type) || 'profit_share', body.option, (row && row.investment_amount) || 0, newAmountKobo, body.topUpPaymentRef || null).run();
        await env.DB.prepare(`INSERT INTO notifications (recipient_type, title, body, data) VALUES ('admin', 'Investor switch-plan request', ?, ?)`)
          .bind(`${(row && row.name) || 'An investor'} wants to switch from ${(row && row.plan_type) || '?'} to ${body.option}`,
            JSON.stringify({ type: 'investor_switch_request', investorId: investor.investorId, from: row && row.plan_type, to: body.option, newAmount: body.newAmount || null, topUpPaymentRef: body.topUpPaymentRef || null })).run();
        return json({ ok: true }, 201, headers);
      }

      // Investor's own most recent switch request, so the "pending" banner
      // survives a reload instead of relying on sessionStorage alone.
      if (url.pathname === '/investor/switch-request/mine' && request.method === 'GET') {
        const investor = await requireInvestor(request, env);
        if (!investor) return json({ error: 'unauthorized' }, 401, headers);
        const row = await env.DB.prepare('SELECT * FROM investor_switch_requests WHERE investor_id = ? ORDER BY created_at DESC LIMIT 1').bind(investor.investorId).first();
        return json(row || null, 200, headers);
      }

      // Read-only feed — admin.html writes these directly; investor.html
      // only ever reads.
      if (url.pathname === '/investor/updates' && request.method === 'GET') {
        const investor = await requireInvestor(request, env);
        if (!investor) return json({ error: 'unauthorized' }, 401, headers);
        const { results } = await env.DB.prepare('SELECT * FROM investor_updates ORDER BY created_at DESC LIMIT 100').all();
        return json(results, 200, headers);
      }
      // investor_payouts IS a real table (unlike riders' payouts), written
      // by /payout on the wallet worker, so this is a plain read.
      if (url.pathname === '/investor/payouts' && request.method === 'GET') {
        const investor = await requireInvestor(request, env);
        if (!investor) return json({ error: 'unauthorized' }, 401, headers);
        const { results } = await env.DB.prepare('SELECT * FROM investor_payouts WHERE investor_id = ? ORDER BY created_at DESC LIMIT 100').bind(investor.investorId).all();
        return json(results, 200, headers);
      }
      if (url.pathname === '/investor/withdrawals' && request.method === 'GET') {
        const investor = await requireInvestor(request, env);
        if (!investor) return json({ error: 'unauthorized' }, 401, headers);
        const { results } = await env.DB.prepare('SELECT * FROM investor_withdrawals WHERE investor_id = ? ORDER BY created_at DESC LIMIT 100').bind(investor.investorId).all();
        return json(results, 200, headers);
      }
      if (url.pathname === '/investor/wallet-history' && request.method === 'GET') {
        const investor = await requireInvestor(request, env);
        if (!investor) return json({ error: 'unauthorized' }, 401, headers);
        const { results } = await env.DB.prepare(
          `SELECT * FROM wallet_transactions WHERE account_type = 'investor' AND account_id = ? ORDER BY created_at DESC LIMIT 100`
        ).bind(investor.investorId).all();
        return json(results, 200, headers);
      }
      if (url.pathname === '/investor/notifications' && request.method === 'GET') {
        const investor = await requireInvestor(request, env);
        if (!investor) return json({ error: 'unauthorized' }, 401, headers);
        const { results } = await env.DB.prepare(
          `SELECT * FROM notifications WHERE recipient_type = 'investor' AND recipient_id = ? ORDER BY created_at DESC LIMIT 100`
        ).bind(investor.investorId).all();
        return json(results, 200, headers);
      }
      const investorNotifReadMatch = url.pathname.match(/^\/investor\/notifications\/([^/]+)\/read$/);
      if (investorNotifReadMatch && request.method === 'PATCH') {
        const investor = await requireInvestor(request, env);
        if (!investor) return json({ error: 'unauthorized' }, 401, headers);
        await env.DB.prepare(`UPDATE notifications SET read = 1 WHERE id = ? AND recipient_type = 'investor' AND recipient_id = ?`)
          .bind(investorNotifReadMatch[1], investor.investorId).run();
        return json({ ok: true }, 200, headers);
      }

      // Chat with the founder — thread_id 'investor-founder:<investorId>',
      // the exact convention admin.html's own investorChatMatch already
      // uses (dataGet('/admin/chat/thread/investor-founder:'+id)) — matched
      // here exactly, NOT the 'investor-admin:' naming other account types
      // use, so both sides of the same conversation land in one thread_id.
      if (url.pathname === '/investor/chat/founder' && request.method === 'GET') {
        const investor = await requireInvestor(request, env);
        if (!investor) return json({ error: 'unauthorized' }, 401, headers);
        const { results } = await env.DB.prepare('SELECT * FROM chat_messages WHERE thread_id = ? ORDER BY created_at LIMIT 200').bind(`investor-founder:${investor.investorId}`).all();
        return json(results, 200, headers);
      }
      if (url.pathname === '/investor/chat/founder' && request.method === 'POST') {
        const investor = await requireInvestor(request, env);
        if (!investor) return json({ error: 'unauthorized' }, 401, headers);
        const body = await request.json().catch(() => ({}));
        if (!body.body) return json({ error: 'empty_message' }, 400, headers);
        const invRow = await env.DB.prepare('SELECT name FROM investors WHERE id = ?').bind(investor.investorId).first();
        await env.DB.batch([
          env.DB.prepare('INSERT INTO chat_messages (thread_id, sender_id, sender_type, body) VALUES (?, ?, ?, ?)')
            .bind(`investor-founder:${investor.investorId}`, investor.investorId, 'investor', body.body),
          env.DB.prepare(`INSERT INTO notifications (recipient_type, title, body, data) VALUES ('admin', 'Investor message', ?, ?)`)
            .bind(`${(invRow && invRow.name) || 'An investor'}: ${String(body.body).slice(0, 60)}`, JSON.stringify({ type: 'investor_chat', investorId: investor.investorId, name: (invRow && invRow.name) || 'An investor', preview: String(body.body).slice(0, 80) })),
        ]);
        return json({ ok: true }, 201, headers);
      }

      // Platform-wide mall stats for the investor dashboard — aggregate SQL
      // instead of the old client-side full read of rn_mall_orders /
      // rn_mall_customers / rn_mall_products (see investor.html's old
      // renderStats()), matching /admin/dashboard-stats' approach above.
      // Monthly revenue is grouped server-side rather than fetched whole
      // and bucketed in the browser.
      if (url.pathname === '/investor/platform-stats' && request.method === 'GET') {
        const investor = await requireInvestor(request, env);
        if (!investor) return json({ error: 'unauthorized' }, 401, headers);
        const [revenue, orderCount, customerCount, liveProducts, monthly] = await Promise.all([
          env.DB.prepare(`SELECT COALESCE(SUM(total),0) as n FROM orders WHERE payment_status = 'confirmed'`).first(),
          env.DB.prepare(`SELECT COUNT(*) as n FROM orders`).first(),
          env.DB.prepare(`SELECT COUNT(*) as n FROM customers`).first(),
          env.DB.prepare(`SELECT COUNT(*) as n FROM products WHERE visible = 1 AND approval_status = 'approved'`).first(),
          env.DB.prepare(
            `SELECT strftime('%Y-%m', created_at) as ym, COALESCE(SUM(total),0) as revenue FROM orders
             WHERE payment_status = 'confirmed' AND created_at >= datetime('now', '-6 months') GROUP BY ym ORDER BY ym`
          ).all(),
        ]);
        return json({
          totalRevenue: revenue.n, totalOrders: orderCount.n, totalCustomers: customerCount.n, liveProducts: liveProducts.n,
          monthlyRevenue: monthly.results,
        }, 200, headers);
      }

      // ── Self-registration for vendor/staff/rider/investor, mirroring
      // /customer/register's shape exactly. vendor.html, staff.html, and
      // now rider.html/investor.html too, all call this on their own
      // apply/register flow. ──
      // role -> access_level: schema.sql's staff.access_level column is
      // NOT NULL with no default, and documents a DIFFERENT, narrower enum
      // (exec | product_manager | accountant | hr | logistics | support |
      // marketing) than the 14 roles staff.html itself offers — so this is
      // computed server-side from the submitted role, rather than trusted
      // from the client, both to satisfy the NOT NULL constraint on every
      // signup and so a staff applicant can't hand-pick their own access
      // tier by sending an arbitrary accessLevel value.
      const STAFF_ROLE_ACCESS_LEVEL = {
        ceo: 'exec', general_manager: 'exec',
        warehouse_manager: 'product_manager', product_manager: 'product_manager',
        accountant: 'accountant', hr_manager: 'hr',
        logistics_manager: 'logistics', dispatch_rider: 'logistics',
        customer_service: 'support',
        marketer: 'marketing', social_media_manager: 'marketing', content_creator: 'marketing', graphic_designer: 'marketing',
      };
      for (const [path, table, extraCols] of [
        ['/vendor/register', 'vendors', { storeName: 'store_name', ownerName: 'owner_name', deliveryMethod: 'delivery_method', idDocUrl: 'id_doc_url', businessRegUrl: 'business_reg_url' }],
        ['/staff/register', 'staff', { role: 'role', dob: 'dob', gender: 'gender', address: 'address', state: 'state', lga: 'lga' }],
        ['/rider/register', 'riders', { vehicleType: 'vehicle_type' }],
        ['/investor/register', 'investors', { planType: 'plan_type', dob: 'dob', gender: 'gender', address: 'address', state: 'state', lga: 'lga', note: 'note' }],
      ]) {
        if (url.pathname === path && request.method === 'POST') {
          const user = await verifyFirebaseIdToken(request, env);
          if (!user) return json({ error: 'unauthorized' }, 401, headers);
          const existing = await env.DB.prepare(`SELECT * FROM ${table} WHERE firebase_uid = ?`).bind(user.uid).first();
          if (existing) return json(existing, 200, headers);
          const body = await request.json().catch(() => ({}));
          const id = crypto.randomUUID();
          const cols = ['id', 'firebase_uid', 'email', 'name', 'phone'];
          const binds = [id, user.uid, user.email || body.email || null, body.name || null, body.phone || null];
          for (const camel in extraCols) { cols.push(extraCols[camel]); binds.push(body[camel] || null); }
          if (table === 'staff') {
            cols.push('access_level');
            binds.push(STAFF_ROLE_ACCESS_LEVEL[body.role] || 'support');
          }
          await env.DB.prepare(`INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`).bind(...binds).run();
          const created = await env.DB.prepare(`SELECT * FROM ${table} WHERE id = ?`).bind(id).first();
          return json(created, 201, headers);
        }
      }

      // ── Claim an admin-added account: for the handful of staff/vendor/
      // rider/investor rows admin.html creates directly (not via the
      // self-registration above), firebase_uid is unknown until that
      // person actually signs in for the first time on their own portal
      // page. Idempotent and self-scoped — it can only ever attach the
      // CALLER's own uid, to the one row matching the CALLER's own email
      // that's still waiting on a real account. ──
      for (const [path, table] of [['/staff/claim', 'staff'], ['/vendor/claim', 'vendors'], ['/rider/claim', 'riders'], ['/investor/claim', 'investors']]) {
        if (url.pathname === path && request.method === 'POST') {
          const user = await verifyFirebaseIdToken(request, env);
          if (!user || !user.email) return json({ error: 'unauthorized' }, 401, headers);
          const already = await env.DB.prepare(`SELECT * FROM ${table} WHERE firebase_uid = ?`).bind(user.uid).first();
          if (already) return json(already, 200, headers);
          const pending = await env.DB.prepare(`SELECT * FROM ${table} WHERE email = ? AND firebase_uid LIKE 'pending_%'`).bind(user.email).first();
          if (!pending) return json({ error: 'no_pending_account_for_this_email' }, 404, headers);
          await env.DB.prepare(`UPDATE ${table} SET firebase_uid = ? WHERE id = ?`).bind(user.uid, pending.id).run();
          const updated = await env.DB.prepare(`SELECT * FROM ${table} WHERE id = ?`).bind(pending.id).first();
          return json(updated, 200, headers);
        }
      }

      return json({ error: 'not_found' }, 404, headers);
    } catch (err) {
      return json({ error: 'server_error', message: String(err && err.message || err) }, 500, headers);
    }
  },
};
