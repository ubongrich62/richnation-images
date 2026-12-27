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

const ALLOWED_ORIGINS = ['https://richnationmall.com', 'https://www.richnationmall.com'];
function corsHeaders(originHeader) {
  const origin = ALLOWED_ORIGINS.includes(originHeader) ? originHeader : ALLOWED_ORIGINS[0];
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET,POST,PATCH,OPTIONS',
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
async function fetchGoogleJWKS() {
  if (_jwksCache && Date.now() - _jwksCacheAt < 3600_000) return _jwksCache;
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
async function verifyFirebaseIdToken(request, env) {
  const auth = request.headers.get('Authorization') || '';
  const m = auth.match(/^Bearer (.+)$/);
  if (!m) return null;
  const idToken = m[1];
  const parts = idToken.split('.');
  if (parts.length !== 3) return null;
  const [headerB64, payloadB64, sigB64] = parts;
  let header, payload;
  try {
    header = JSON.parse(new TextDecoder().decode(b64urlToBytes(headerB64)));
    payload = JSON.parse(new TextDecoder().decode(b64urlToBytes(payloadB64)));
  } catch { return null; }
  if (header.alg !== 'RS256') return null;
  if (payload.aud !== env.FIREBASE_PROJECT_ID) return null;
  if (payload.iss !== `https://securetoken.google.com/${env.FIREBASE_PROJECT_ID}`) return null;
  if (!payload.exp || payload.exp * 1000 < Date.now()) return null;
  if (!payload.sub) return null;

  const jwks = await fetchGoogleJWKS();
  const jwk = jwks[header.kid];
  if (!jwk) return null;
  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  const signedData = new TextEncoder().encode(`${headerB64}.${payloadB64}`);
  const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64urlToBytes(sigB64), signedData);
  if (!ok) return null;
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
  return row ? { uid: user.uid } : null;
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

        let sql = 'SELECT id, vendor_id, category_id, name, price, sale_price, stock, flash_sale, custom_badge FROM products WHERE visible = 1 AND approval_status = \'approved\'';
        const binds = [];
        if (category) { sql += ' AND category_id = ?'; binds.push(category); }
        sql += ' ORDER BY created_at DESC LIMIT ? OFFSET ?';
        binds.push(limit, offset);

        const { results } = await env.DB.prepare(sql).bind(...binds).all();
        return json(results, 200, { ...headers, 'Cache-Control': `public, max-age=${CACHE_SECONDS}` });
      }

      const productMatch = url.pathname.match(/^\/products\/([^/]+)$/);
      if (productMatch && request.method === 'GET') {
        const product = await env.DB.prepare('SELECT * FROM products WHERE id = ? AND visible = 1').bind(productMatch[1]).first();
        if (!product) return json({ error: 'not_found' }, 404, headers);
        const { results: images } = await env.DB.prepare('SELECT url FROM product_images WHERE product_id = ? ORDER BY sort_order').bind(productMatch[1]).all();
        return json({ ...product, images: images.map(i => i.url) }, 200, { ...headers, 'Cache-Control': `public, max-age=${CACHE_SECONDS}` });
      }

      // ── Vendor: manage own products ──
      if (url.pathname === '/vendor/products' && request.method === 'GET') {
        const vendor = await requireVendor(request, env);
        if (!vendor) return json({ error: 'unauthorized' }, 401, headers);
        const { results } = await env.DB.prepare('SELECT * FROM products WHERE vendor_id = ? ORDER BY created_at DESC').bind(vendor.vendorId).all();
        return json(results, 200, headers);
      }

      if (url.pathname === '/vendor/products' && request.method === 'POST') {
        const vendor = await requireVendor(request, env);
        if (!vendor) return json({ error: 'unauthorized' }, 401, headers);
        const body = await request.json();
        const id = crypto.randomUUID();
        await env.DB.prepare(
          `INSERT INTO products (id, vendor_id, category_id, name, description, sku, price, sale_price, stock, visible, approval_status)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 'pending')`
        ).bind(id, vendor.vendorId, body.categoryId || null, body.name, body.description || '', body.sku || null, body.price, body.salePrice || null, body.stock || 0).run();
        return json({ id }, 201, headers);
      }

      const vendorEditMatch = url.pathname.match(/^\/vendor\/products\/([^/]+)$/);
      if (vendorEditMatch && request.method === 'PATCH') {
        const vendor = await requireVendor(request, env);
        if (!vendor) return json({ error: 'unauthorized' }, 401, headers);
        const owns = await env.DB.prepare('SELECT id FROM products WHERE id = ? AND vendor_id = ?').bind(vendorEditMatch[1], vendor.vendorId).first();
        if (!owns) return json({ error: 'not_found' }, 404, headers);
        const body = await request.json();
        // Editing resets approval — a vendor can't silently change an approved listing's price/stock story.
        await env.DB.prepare(
          `UPDATE products SET name = ?, description = ?, price = ?, sale_price = ?, stock = ?, approval_status = 'pending', visible = 0, updated_at = datetime('now') WHERE id = ?`
        ).bind(body.name, body.description || '', body.price, body.salePrice || null, body.stock, vendorEditMatch[1]).run();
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
        if (action === 'approve') {
          await env.DB.prepare(`UPDATE products SET approval_status = 'approved', visible = 1, updated_at = datetime('now') WHERE id = ?`).bind(productId).run();
        } else {
          const body = await request.json().catch(() => ({}));
          await env.DB.prepare(`UPDATE products SET approval_status = 'rejected', visible = 0, rejection_reason = ?, updated_at = datetime('now') WHERE id = ?`).bind(body.reason || null, productId).run();
        }
        return json({ ok: true }, 200, headers);
      }

      return json({ error: 'not_found' }, 404, headers);
    } catch (err) {
      return json({ error: 'server_error', message: String(err && err.message || err) }, 500, headers);
    }
  },
};
