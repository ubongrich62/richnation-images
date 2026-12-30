// RichNation Mall — Cloudflare Worker, the ONLY place wallet balances,
// RichPoints, salaries, payout totals, and order totals are allowed to
// change. (Rebuild version — see cloudflare-worker/API_DESIGN.md.)
//
// WHY THIS EXISTS, UNCHANGED FROM BEFORE: every page is a static file with
// no backend of its own, so if a browser could write a wallet balance or an
// order total directly, anyone with devtools could give themselves free
// money or a free order. This Worker is the only thing with write access to
// money-shaped D1 columns (wallet_balance, points, salary, total, etc) — no
// page ever writes those columns itself.
//
// WHAT CHANGED FROM THE OLD VERSION: there's no Firebase service-account
// JWT, no "worker:true" custom claim, no Firebase Realtime Database rules
// to satisfy. Money now lives in D1, which the browser can't reach at all
// except through this Worker's own endpoints — so the "only a trusted
// identity can write this field" guarantee comes from D1 simply having no
// public API, not from a claim a Firebase rule has to check on every write.
// Every route below still independently re-verifies whatever it's trusting
// (a real Paystack transaction, a real order's own line items) rather than
// taking a client's word for an amount — that part of the design doesn't
// change just because the storage engine did.
//
// ── HOW TO DEPLOY ──
// 1. Reuse the same D1 database as richnation-data-worker.js — bind it here
//    too, same variable name DB.
// 2. Settings -> Variables and Secrets:
//    - plain variable FIREBASE_PROJECT_ID = your new Firebase project ID
//    - secret PAYSTACK_SECRET_KEY = from Paystack dashboard -> Settings ->
//      API Keys & Webhooks (starts "sk_")
//    (Admin-only routes check the caller's own Firebase login against the
//    admins table — same as everywhere else — so there's no separate admin
//    secret to configure here.)
// 3. Paste this file in, Deploy.

// How many RichPoints a customer earns per kobo spent, and the flat bonus
// for one-off actions (review, newsletter signup, completing a profile).
// These numbers are a reasonable starting point, not carried over from the
// old system (that logic lived only in client-side Firebase writes, which
// no longer exist to copy from) — tune freely via future admin settings.
const POINTS_PER_NAIRA_SPENT = 1; // 1 point per ₦100 subtotal (subtotal is in kobo)
const POINTS_PER_100_NAIRA = 100 * 100; // kobo
const REFERRAL_BONUS_POINTS = 500;
const FLAT_BONUS_POINTS = { review: 50, newsletter: 100, profile: 100, share: 20 };
const POD_DEPOSIT_FRACTION = 0.5;

const ALLOWED_ORIGINS = ['https://richnationmall.com', 'https://www.richnationmall.com', 'https://rnm-web.richnationmall-rng.workers.dev'];
function corsHeaders(originHeader) {
  const origin = ALLOWED_ORIGINS.includes(originHeader) ? originHeader : ALLOWED_ORIGINS[0];
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'POST,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type,Authorization,X-Admin-Key',
    'Vary': 'Origin',
  };
}
function json(data, status, extra) {
  return new Response(JSON.stringify(data), { status: status || 200, headers: { 'Content-Type': 'application/json', ...(extra || {}) } });
}

// ── Firebase ID token verification (identical approach to data-worker.js —
// duplicated here on purpose: each Worker is deployed by pasting one whole
// file into the Cloudflare dashboard, so there's no shared module to import) ──
let _jwksCache = null, _jwksCacheAt = 0;
async function fetchGoogleJWKS() {
  if (_jwksCache && Date.now() - _jwksCacheAt < 3600_000) return _jwksCache;
  const res = await fetch('https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com');
  const data = await res.json();
  const byKid = {};
  for (const key of data.keys) byKid[key.kid] = key;
  _jwksCache = byKid; _jwksCacheAt = Date.now();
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
  const parts = m[1].split('.');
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
  const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64urlToBytes(sigB64), new TextEncoder().encode(`${headerB64}.${payloadB64}`));
  if (!ok) return null;
  return { uid: payload.sub, email: payload.email || null };
}

async function requireCustomer(request, env) {
  const user = await verifyFirebaseIdToken(request, env);
  if (!user) return null;
  const row = await env.DB.prepare('SELECT * FROM customers WHERE firebase_uid = ?').bind(user.uid).first();
  return row || null;
}
// Admin-only routes authenticate the same way as everywhere else — the
// caller's own Firebase login, checked against the admins table — rather
// than a separate shared secret. A shared secret has to be typed into the
// admin panel's settings by someone who already knows its value, which
// creates an awkward distribution problem; checking "is this uid an admin"
// has no such problem, since it's the same thing every admin login already
// proves.
async function requireAdmin(request, env) {
  const user = await verifyFirebaseIdToken(request, env);
  if (!user) return null;
  const row = await env.DB.prepare('SELECT id FROM admins WHERE firebase_uid = ?').bind(user.uid).first();
  return row ? { uid: user.uid } : null;
}
// Added for staff.html's rebuild. Same shape as requireAdmin above, but
// against the `staff` table, and only ever used for the narrow slice of
// money routes staff.html itself needs (see /adjust, /payout and
// /staff/request-withdrawal below) — never a blanket "staff can do
// anything admin can" grant.
async function requireStaff(request, env, allowedRoles) {
  const user = await verifyFirebaseIdToken(request, env);
  if (!user) return null;
  const row = await env.DB.prepare('SELECT id, role, status FROM staff WHERE firebase_uid = ?').bind(user.uid).first();
  if (!row || row.status !== 'active') return null;
  if (allowedRoles && !allowedRoles.includes(row.role)) return null;
  return { uid: user.uid, staffId: row.id, role: row.role };
}
const STAFF_LOGISTICS_ROLES = ['ceo', 'general_manager', 'logistics_manager'];
// Added for investor.html's rebuild. Same shape as requireCustomer above —
// used only by /investor/request-withdrawal below, never a blanket grant.
async function requireInvestor(request, env) {
  const user = await verifyFirebaseIdToken(request, env);
  if (!user) return null;
  const row = await env.DB.prepare('SELECT id, status FROM investors WHERE firebase_uid = ?').bind(user.uid).first();
  if (!row || row.status !== 'active') return null;
  return { uid: user.uid, investorId: row.id };
}

// Writes a wallet_transactions row AND updates the account's balance in one
// D1 batch — the two must never get out of sync.
async function applyLedgerEntry(env, { accountType, accountId, txnType, amount, reason, reference, tableName, balanceColumn }) {
  const account = await env.DB.prepare(`SELECT ${balanceColumn} as bal FROM ${tableName} WHERE id = ?`).bind(accountId).first();
  if (!account) throw new Error('account_not_found');
  const balanceAfter = account.bal + amount;
  if (balanceAfter < 0) throw new Error('insufficient_balance');
  await env.DB.batch([
    env.DB.prepare(`UPDATE ${tableName} SET ${balanceColumn} = ? WHERE id = ?`).bind(balanceAfter, accountId),
    env.DB.prepare(
      `INSERT INTO wallet_transactions (account_type, account_id, txn_type, amount, balance_after, reason, reference) VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).bind(accountType, accountId, txnType, amount, balanceAfter, reason || null, reference || null),
  ]);
  return balanceAfter;
}

async function maybeAwardReferralBonus(env, customer) {
  if (!customer.referred_by) return;
  // Only once — on the referred customer's first confirmed order.
  const priorOrders = await env.DB.prepare('SELECT COUNT(*) as n FROM orders WHERE customer_id = ? AND payment_status = \'confirmed\'').bind(customer.id).first();
  if (priorOrders.n > 1) return; // this purchase itself already counted, so >1 means it's not the first
  await applyLedgerEntry(env, {
    accountType: 'customer', accountId: customer.referred_by, txnType: 'earn',
    amount: REFERRAL_BONUS_POINTS, reason: `referral bonus for inviting ${customer.id}`, reference: customer.id,
    tableName: 'customers', balanceColumn: 'points',
  }).catch(() => {}); // referrer account may not exist/may be gone — never fail the referred customer's own order over it
}

async function verifyPaystackTransaction(reference, env) {
  const res = await fetch(`https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`, {
    headers: { Authorization: `Bearer ${env.PAYSTACK_SECRET_KEY}` },
  });
  const data = await res.json();
  if (!data.status || data.data?.status !== 'success') return null;
  return { amountKobo: data.data.amount, currency: data.data.currency, reference: data.data.reference };
}

// Paystack signs every webhook body with HMAC-SHA512 of the raw request
// bytes, keyed with the same secret key used to verify transactions —
// this is what proves a POST to /webhooks/paystack actually came from
// Paystack and not from anyone who guessed the URL. Must run on the exact
// raw body text, before any JSON.parse.
async function verifyPaystackWebhookSignature(rawBody, signatureHeader, secret) {
  if (!signatureHeader || !secret) return false;
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-512' }, false, ['sign']);
  const sigBuffer = await crypto.subtle.sign('HMAC', key, enc.encode(rawBody));
  const computedHex = [...new Uint8Array(sigBuffer)].map((b) => b.toString(16).padStart(2, '0')).join('');
  if (computedHex.length !== signatureHeader.length) return false;
  let diff = 0;
  for (let i = 0; i < computedHex.length; i++) diff |= computedHex.charCodeAt(i) ^ signatureHeader.charCodeAt(i);
  return diff === 0;
}

// The one place an order actually gets marked paid and its stock actually
// taken — used by both /verify-payment (the customer's own browser calling
// back) and the Paystack webhook below (a server-to-server backup for when
// that browser never gets the chance to, e.g. the tab is closed right
// after paying). Stock for card/bank/ussd/pod orders is only ever held,
// not taken, until this runs — see /spend above.
async function confirmOrderPaid(env, order, reference) {
  const { results: items } = await env.DB.prepare('SELECT product_id, quantity FROM order_items WHERE order_id = ?').bind(order.id).all();
  const statements = [
    env.DB.prepare(`UPDATE orders SET payment_status = 'confirmed', paystack_reference = ? WHERE id = ?`).bind(reference, order.id),
    env.DB.prepare('INSERT INTO processed_payments (reference) VALUES (?)').bind(reference),
  ];
  for (const it of items) {
    statements.push(env.DB.prepare(`UPDATE products SET stock = stock - ?, sold_count = sold_count + ? WHERE id = ?`).bind(it.quantity, it.quantity, it.product_id));
  }
  await env.DB.batch(statements);
  if (order.subtotal > 0) {
    const earned = Math.floor((order.subtotal / POINTS_PER_100_NAIRA) * POINTS_PER_NAIRA_SPENT);
    if (earned > 0) {
      await applyLedgerEntry(env, { accountType: 'customer', accountId: order.customer_id, txnType: 'earn', amount: earned, reason: `purchase points for ${order.id}`, reference: order.id, tableName: 'customers', balanceColumn: 'points' });
    }
  }
  const customer = await env.DB.prepare('SELECT * FROM customers WHERE id = ?').bind(order.customer_id).first();
  if (customer) await maybeAwardReferralBonus(env, customer);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const headers = corsHeaders(request.headers.get('Origin') || '');
    if (request.method === 'OPTIONS') return new Response(null, { headers });
    if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405, headers);

    try {
      // ── Place an order, paying from wallet or marking pending for a
      // gateway/POD payment. The total is ALWAYS computed here from the
      // product rows the customer points at — never from a client-supplied
      // total — exactly the rule the old worker enforced against RTDB.
      if (url.pathname === '/spend') {
        const customer = await requireCustomer(request, env);
        if (!customer) return json({ error: 'unauthorized' }, 401, headers);
        const body = await request.json();
        const items = body.items; // [{productId, quantity, variant}]
        if (!Array.isArray(items) || !items.length) return json({ error: 'no_items' }, 400, headers);
        const payMethod = body.payMethod; // 'wallet' | 'card' | 'bank' | 'ussd' | 'pod' | 'preorder'
        const isPreorder = payMethod === 'preorder';
        // Wallet pays in full right here, so its stock is taken immediately
        // below (same as before). Everything else (card/bank/ussd/pod)
        // only has a *chance* of being paid for — the customer might close
        // the Paystack window — so this order HOLDS the stock for 30
        // minutes instead of taking it; /verify-payment (or the Paystack
        // webhook, below) is what actually decrements it, once payment is
        // confirmed. If the hold expires unpaid, the scheduled() handler at
        // the bottom of this file marks the order expired — there's
        // nothing to "give back" because it was never taken.
        const needsHold = !isPreorder && payMethod !== 'wallet';

        let subtotal = 0;
        const lineItems = [];
        for (const item of items) {
          const product = await env.DB.prepare('SELECT * FROM products WHERE id = ? AND visible = 1').bind(item.productId).first();
          if (!product) return json({ error: 'product_unavailable', productId: item.productId }, 400, headers);
          // Pre-orders are explicitly for items not in stock yet — only
          // check/reserve stock for every other payment method. Stock held
          // by OTHER still-pending, not-yet-expired orders counts against
          // availability too, so two shoppers can't both "buy" the last
          // unit while one of them hasn't actually paid yet.
          if (!isPreorder) {
            const held = await env.DB.prepare(
              `SELECT COALESCE(SUM(oi.quantity),0) as held FROM order_items oi JOIN orders o ON o.id = oi.order_id
               WHERE oi.product_id = ? AND o.payment_status = 'pending' AND o.hold_expires_at IS NOT NULL AND o.hold_expires_at > datetime('now')`
            ).bind(item.productId).first();
            if (product.stock - (held.held || 0) < item.quantity) return json({ error: 'out_of_stock', productId: item.productId }, 400, headers);
          }
          const unitPrice = product.sale_price || product.price;
          subtotal += unitPrice * item.quantity;
          lineItems.push({ product, quantity: item.quantity, unitPrice, variant: item.variant || null });
        }

        // Coupon: a real discount, looked up and validated server-side —
        // never trusted from the client beyond which code was typed.
        let couponDiscount = 0, couponCode = null;
        if (body.couponCode) {
          const coupon = await env.DB.prepare('SELECT * FROM coupons WHERE code = ? AND active = 1').bind(body.couponCode).first();
          if (!coupon) return json({ error: 'invalid_coupon' }, 400, headers);
          if (coupon.expires_at && new Date(coupon.expires_at) < new Date()) return json({ error: 'coupon_expired' }, 400, headers);
          if (coupon.max_uses != null && coupon.used_count >= coupon.max_uses) return json({ error: 'coupon_exhausted' }, 400, headers);
          couponDiscount = coupon.discount_type === 'percent' ? Math.round(subtotal * (coupon.discount_value / 100)) : coupon.discount_value;
          couponDiscount = Math.min(couponDiscount, subtotal);
          couponCode = coupon.code;
        }

        const pointsDiscount = Math.min(body.pointsRedeemed || 0, subtotal - couponDiscount, customer.points || 0);
        const discount = couponDiscount + pointsDiscount;
        const total = subtotal - discount;
        const orderId = crypto.randomUUID();

        let paymentStatus = 'pending';
        let podBalance = 0;
        if (payMethod === 'wallet') {
          if (customer.wallet_balance < total) return json({ error: 'insufficient_wallet_balance' }, 400, headers);
          await applyLedgerEntry(env, { accountType: 'customer', accountId: customer.id, txnType: 'spend', amount: -total, reason: `order ${orderId}`, reference: orderId, tableName: 'customers', balanceColumn: 'wallet_balance' });
          paymentStatus = 'confirmed';
        } else if (payMethod === 'pod') {
          // Half now (via Paystack, verified through /verify-payment), half
          // collected by the rider on delivery.
          podBalance = total - Math.round(total * POD_DEPOSIT_FRACTION);
          paymentStatus = 'pending';
        } else if (isPreorder) {
          paymentStatus = 'pending';
        }
        if (pointsDiscount > 0) {
          await applyLedgerEntry(env, { accountType: 'customer', accountId: customer.id, txnType: 'spend', amount: -pointsDiscount, reason: `points redeemed on ${orderId}`, reference: orderId, tableName: 'customers', balanceColumn: 'points' });
        }
        if (couponCode) {
          await env.DB.prepare('UPDATE coupons SET used_count = used_count + 1 WHERE code = ?').bind(couponCode).run();
        }

        // A constant SQL expression, not a bound value — there's nothing
        // user-supplied in it, it's just "30 minutes from now" or "no
        // hold", computed in SQLite's own clock so it compares cleanly
        // against the datetime('now') checks elsewhere.
        const holdExpr = needsHold ? "datetime('now','+30 minutes')" : 'NULL';
        const statements = [
          env.DB.prepare(
            `INSERT INTO orders (id, customer_id, subtotal, discount, total, pay_method, payment_status, pod_balance, delivery_stage, points_redeemed, delivery_address, hold_expires_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'placed', ?, ?, ${holdExpr})`
          ).bind(orderId, customer.id, subtotal, discount, total, payMethod, paymentStatus, podBalance, pointsDiscount, JSON.stringify(body.deliveryAddress || {})),
        ];
        for (const li of lineItems) {
          statements.push(
            env.DB.prepare(`INSERT INTO order_items (order_id, product_id, vendor_id, name_snapshot, price_snapshot, quantity, variant) VALUES (?, ?, ?, ?, ?, ?, ?)`)
              .bind(orderId, li.product.id, li.product.vendor_id, li.product.name, li.unitPrice, li.quantity, JSON.stringify(li.variant))
          );
          if (!isPreorder && !needsHold) {
            // Only wallet reaches here — it's already paid in full above,
            // so its stock is taken now. Everything else is only held (via
            // hold_expires_at) until confirmOrderPaid() actually takes it.
            statements.push(env.DB.prepare(`UPDATE products SET stock = stock - ?, sold_count = sold_count + ? WHERE id = ?`).bind(li.quantity, li.quantity, li.product.id));
          }
        }
        await env.DB.batch(statements);

        // Earn RichPoints on a purchase that's actually paid for right now
        // (wallet) — card/bank/ussd/pod orders earn once /verify-payment
        // confirms real money moved, not before.
        if (paymentStatus === 'confirmed' && subtotal > 0) {
          const earned = Math.floor((subtotal / POINTS_PER_100_NAIRA) * POINTS_PER_NAIRA_SPENT);
          if (earned > 0) {
            await applyLedgerEntry(env, { accountType: 'customer', accountId: customer.id, txnType: 'earn', amount: earned, reason: `purchase points for ${orderId}`, reference: orderId, tableName: 'customers', balanceColumn: 'points' });
          }
          await maybeAwardReferralBonus(env, customer);
        }

        return json({ orderId, total, podBalance, paymentStatus }, 201, headers);
      }

      // ── Verify a Paystack payment server-side before trusting it ──
      if (url.pathname === '/verify-payment') {
        const customer = await requireCustomer(request, env);
        if (!customer) return json({ error: 'unauthorized' }, 401, headers);
        const { orderId, reference } = await request.json();
        const already = await env.DB.prepare('SELECT 1 FROM processed_payments WHERE reference = ?').bind(reference).first();
        if (already) return json({ error: 'already_processed' }, 409, headers);
        const order = await env.DB.prepare('SELECT * FROM orders WHERE id = ? AND customer_id = ?').bind(orderId, customer.id).first();
        if (!order) return json({ error: 'order_not_found' }, 404, headers);
        // A pod order only charges the deposit now (total - pod_balance);
        // the rest is collected on delivery. Every other method charges in full.
        const amountDue = order.pay_method === 'pod' ? order.total - order.pod_balance : order.total;
        const verified = await verifyPaystackTransaction(reference, env);
        if (!verified || verified.amountKobo < amountDue) return json({ error: 'payment_not_verified' }, 400, headers);
        await confirmOrderPaid(env, order, reference);
        return json({ ok: true }, 200, headers);
      }

      // ── A Pay-on-Delivery balance paid online, instead of the rider
      // collecting cash — same safety rule as /verify-payment above: never
      // trust the client's word that it succeeded, re-verify the
      // transaction with Paystack itself first. The rider-side equivalent
      // of this (collecting cash in person) already goes through
      // PATCH /rider/orders/:id on richnation-data-worker.js, which sets
      // the same pod_balance_collected flag — this is just the other way
      // that flag gets set.
      if (url.pathname === '/verify-pod-balance') {
        const customer = await requireCustomer(request, env);
        if (!customer) return json({ error: 'unauthorized' }, 401, headers);
        const { orderId, reference } = await request.json();
        const already = await env.DB.prepare('SELECT 1 FROM processed_payments WHERE reference = ?').bind(reference).first();
        if (already) return json({ error: 'already_processed' }, 409, headers);
        const order = await env.DB.prepare('SELECT * FROM orders WHERE id = ? AND customer_id = ?').bind(orderId, customer.id).first();
        if (!order) return json({ error: 'order_not_found' }, 404, headers);
        if (order.pay_method !== 'pod' || !(order.pod_balance > 0) || order.pod_balance_collected) {
          return json({ error: 'no_balance_due' }, 400, headers);
        }
        const verified = await verifyPaystackTransaction(reference, env);
        if (!verified || verified.amountKobo < order.pod_balance) return json({ error: 'payment_not_verified' }, 400, headers);
        await env.DB.batch([
          env.DB.prepare('UPDATE orders SET pod_balance_collected = 1 WHERE id = ?').bind(orderId),
          env.DB.prepare('INSERT INTO processed_payments (reference) VALUES (?)').bind(reference),
          env.DB.prepare('INSERT INTO order_timeline (order_id, stage, note, created_by) VALUES (?, ?, ?, ?)')
            .bind(orderId, 'note', `Remaining balance of ${(order.pod_balance / 100).toFixed(2)} paid online, ref ${reference}.`, customer.id),
        ]);
        if (order.rider_id) {
          await env.DB.prepare(`INSERT INTO notifications (recipient_type, recipient_id, title, body, data) VALUES ('rider', ?, 'Balance paid', ?, ?)`)
            .bind(order.rider_id, `Customer for order ${orderId} has paid the remaining balance online, no need to collect cash.`, JSON.stringify({ type: 'pod_balance_paid', orderId })).run();
        }
        return json({ ok: true }, 200, headers);
      }

      // ── Backup payment confirmation, straight from Paystack's own
      // servers — not from the customer's browser. /verify-payment above
      // only runs if the customer's own tab calls back after paying, which
      // never happens if they close it, lose signal, or their phone dies
      // right after paying (common with USSD/bank transfer). Paystack also
      // POSTs this same "it succeeded" event here directly, so an order
      // still gets marked paid (and its held stock actually taken) even if
      // the browser never checks back in.
      //
      // One-time setup the owner needs to do (not something this Worker can
      // do for itself): in the Paystack dashboard, Settings → API Keys &
      // Webhooks, set the webhook URL to
      // https://richnation-wallet.richnationmall-rng.workers.dev/webhooks/paystack
      if (url.pathname === '/webhooks/paystack') {
        const rawBody = await request.text();
        const sig = request.headers.get('x-paystack-signature');
        const validSig = await verifyPaystackWebhookSignature(rawBody, sig, env.PAYSTACK_SECRET_KEY);
        if (!validSig) return json({ error: 'invalid_signature' }, 401, headers);
        let payload;
        try { payload = JSON.parse(rawBody); } catch (e) { return json({ error: 'bad_json' }, 400, headers); }
        if (payload && payload.event === 'charge.success' && payload.data && payload.data.reference) {
          const reference = payload.data.reference;
          const already = await env.DB.prepare('SELECT 1 FROM processed_payments WHERE reference = ?').bind(reference).first();
          if (!already) {
            // The main checkout flow's Paystack reference is always the
            // order's own id (index.html sets `ref: orderId`) — a pod
            // balance top-up or wallet top-up uses a differently-shaped
            // reference and isn't matched here, so this silently no-ops
            // for those; they still rely on their own client-triggered
            // verify routes exactly as before.
            const order = await env.DB.prepare(`SELECT * FROM orders WHERE id = ? AND payment_status = 'pending'`).bind(reference).first();
            if (order) {
              const amountDue = order.pay_method === 'pod' ? order.total - order.pod_balance : order.total;
              // Still independently re-verify with Paystack's own API
              // rather than trusting the webhook payload's amount alone —
              // the signature proves the message is really from Paystack,
              // this proves the payment itself is really what it claims.
              const verified = await verifyPaystackTransaction(reference, env);
              if (verified && verified.amountKobo >= amountDue) {
                await confirmOrderPaid(env, order, reference);
              }
            }
          }
        }
        // Always 200 — Paystack retries anything else, and there's nothing
        // useful for it to retry here (an order it can't match stays
        // unmatched no matter how many times this is resent).
        return json({ received: true }, 200, headers);
      }

      // ── Verify a Paystack top-up (wallet or investor) before crediting —
      // this is the exact gap the architecture audit flagged in the old
      // investor portal (it wrote the new amount straight to the database
      // on the client's word alone). Closed here for both account types. ──
      if (url.pathname === '/verify-topup') {
        const { accountType, reference } = await request.json();
        if (!['customer', 'investor'].includes(accountType)) return json({ error: 'invalid_account_type' }, 400, headers);
        const already = await env.DB.prepare('SELECT 1 FROM processed_topups WHERE reference = ?').bind(reference).first();
        if (already) return json({ error: 'already_processed' }, 409, headers);
        const user = await verifyFirebaseIdToken(request, env);
        if (!user) return json({ error: 'unauthorized' }, 401, headers);
        const tableName = accountType === 'customer' ? 'customers' : 'investors';
        const account = await env.DB.prepare(`SELECT * FROM ${tableName} WHERE firebase_uid = ?`).bind(user.uid).first();
        if (!account) return json({ error: 'account_not_found' }, 404, headers);
        const verified = await verifyPaystackTransaction(reference, env);
        if (!verified) return json({ error: 'payment_not_verified' }, 400, headers);
        await env.DB.prepare('INSERT INTO processed_topups (reference) VALUES (?)').bind(reference).run();
        // Investor top-ups are invested capital, not withdrawable cash - they
        // must NOT also credit wallet_balance (the owner's explicit decision:
        // the dashboard already describes that balance as "your investment
        // returns", so crediting both here let an investor withdraw their own
        // principal as cash the moment they topped up). A wallet_transactions
        // row is still written so it shows in the investor's own history, but
        // with balance_after left at the unchanged real balance.
        let balanceAfter;
        if (accountType === 'investor') {
          await env.DB.prepare('UPDATE investors SET investment_amount = investment_amount + ? WHERE id = ?').bind(verified.amountKobo, account.id).run();
          balanceAfter = account.wallet_balance || 0;
          await env.DB.prepare(
            `INSERT INTO wallet_transactions (account_type, account_id, txn_type, amount, balance_after, reason, reference) VALUES ('investor', ?, 'topup', ?, ?, 'paystack topup (investment capital)', ?)`
          ).bind(account.id, verified.amountKobo, balanceAfter, reference).run();
        } else {
          balanceAfter = await applyLedgerEntry(env, {
            accountType, accountId: account.id, txnType: 'topup', amount: verified.amountKobo, reason: 'paystack topup', reference,
            tableName, balanceColumn: 'wallet_balance',
          });
        }
        return json({ ok: true, balanceAfter }, 200, headers);
      }

      // ── One-off RichPoints bonuses (review, newsletter signup, profile
      // completion). Flat amount per reason, awarded at most once per
      // customer per reason — checked against the ledger itself rather
      // than a separate "already claimed" column, so there's nothing to
      // get out of sync. ──
      if (url.pathname === '/earn') {
        const customer = await requireCustomer(request, env);
        if (!customer) return json({ error: 'unauthorized' }, 401, headers);
        const { reason } = await request.json();
        const amount = FLAT_BONUS_POINTS[reason];
        if (!amount) return json({ error: 'invalid_reason' }, 400, headers);
        const already = await env.DB.prepare(
          `SELECT 1 FROM wallet_transactions WHERE account_type = 'customer' AND account_id = ? AND txn_type = 'earn' AND reason = ?`
        ).bind(customer.id, reason).first();
        if (already) return json({ error: 'already_claimed' }, 409, headers);
        const balanceAfter = await applyLedgerEntry(env, { accountType: 'customer', accountId: customer.id, txnType: 'earn', amount, reason, tableName: 'customers', balanceColumn: 'points' });
        return json({ ok: true, balanceAfter }, 200, headers);
      }

      // ── Admin-only: manual wallet correction, refunds, payouts. `field`
      // and `mode` were added for admin.html's rebuild (it used to post
      // straight to this same /adjust action for every money-shaped field
      // — customer wallet/points, staff salary/points, rider points,
      // investor wallet — not only a customer's wallet_balance, so the
      // route needed a way to say WHICH column and whether `value` is an
      // absolute new total ('set', e.g. "set this customer's wallet to
      // ₦5,000") or a delta ('add', the original, still-default
      // behaviour). Each account type only allows the exact columns that
      // are genuinely money/points on it — vendors have neither here
      // (they're paid out via vendor_payouts through /payout below, not a
      // standing balance), so a vendor /adjust is always rejected. ──
      if (url.pathname === '/adjust') {
        const body = await request.json();
        const { accountType, accountId, reason } = body;
        const field = body.field || 'wallet_balance';
        // Admin can adjust anything in allowedFields below. staff.html
        // only ever needs to award rider StaffPoints (see awardRiderPoints
        // there) — logistics/exec roles only, and only that one field —
        // so that's the one case also allowed on a staff (not admin)
        // login, rather than widening this to "staff can do what admin
        // can."
        const admin = await requireAdmin(request, env);
        let authorized = !!admin;
        if (!authorized && accountType === 'rider' && field === 'points') {
          authorized = !!(await requireStaff(request, env, STAFF_LOGISTICS_ROLES));
        }
        if (!authorized) return json({ error: 'unauthorized' }, 401, headers);
        const tableByType = { customer: 'customers', vendor: 'vendors', staff: 'staff', rider: 'riders', investor: 'investors' };
        const allowedFields = { customer: ['wallet_balance', 'points'], staff: ['salary', 'points'], rider: ['points'], investor: ['wallet_balance'], vendor: [] };
        const tableName = tableByType[accountType];
        if (!tableName || !(allowedFields[accountType] || []).includes(field)) return json({ error: 'invalid_field' }, 400, headers);
        let amount;
        if (body.mode === 'set') {
          const row = await env.DB.prepare(`SELECT ${field} as v FROM ${tableName} WHERE id = ?`).bind(accountId).first();
          if (!row) return json({ error: 'account_not_found' }, 404, headers);
          amount = (body.value || 0) - row.v;
        } else {
          amount = body.amount != null ? body.amount : (body.value || 0);
        }
        const balanceAfter = await applyLedgerEntry(env, { accountType, accountId, txnType: 'adjust', amount, reason, tableName, balanceColumn: field });
        return json({ ok: true, balanceAfter }, 200, headers);
      }

      // ── Admin-only: approve or decline a staff/investor withdrawal
      // request. Riders have no withdrawal-request table in schema.sql
      // (only staff_withdrawals and investor_withdrawals exist) — admin
      // pays riders proactively via /payout instead, there's nothing for
      // a rider to request here. ──
      if (url.pathname === '/resolve-withdrawal') {
        if (!(await requireAdmin(request, env))) return json({ error: 'unauthorized' }, 401, headers);
        const { accountType, withdrawalId, approve } = await request.json();
        if (accountType === 'staff') {
          const w = await env.DB.prepare('SELECT * FROM staff_withdrawals WHERE id = ?').bind(withdrawalId).first();
          if (!w) return json({ error: 'not_found' }, 404, headers);
          if (approve) {
            const balanceAfter = await applyLedgerEntry(env, { accountType: 'staff', accountId: w.staff_id, txnType: 'payout', amount: -w.amount, reason: 'Withdrawal', reference: String(withdrawalId), tableName: 'staff', balanceColumn: 'salary' });
            await env.DB.batch([
              env.DB.prepare(`UPDATE staff_withdrawals SET status = 'paid', processed_at = datetime('now') WHERE id = ?`).bind(withdrawalId),
              env.DB.prepare(`INSERT INTO staff_salary_history (staff_id, amount, period) VALUES (?, ?, 'withdrawal')`).bind(w.staff_id, w.amount),
            ]);
            return json({ ok: true, balanceAfter }, 200, headers);
          }
          await env.DB.prepare(`UPDATE staff_withdrawals SET status = 'declined', processed_at = datetime('now') WHERE id = ?`).bind(withdrawalId).run();
          return json({ ok: true }, 200, headers);
        }
        if (accountType === 'investor') {
          const w = await env.DB.prepare('SELECT * FROM investor_withdrawals WHERE id = ?').bind(withdrawalId).first();
          if (!w) return json({ error: 'not_found' }, 404, headers);
          if (approve) {
            const balanceAfter = await applyLedgerEntry(env, { accountType: 'investor', accountId: w.investor_id, txnType: 'payout', amount: -w.amount, reason: 'Withdrawal to bank', reference: String(withdrawalId), tableName: 'investors', balanceColumn: 'wallet_balance' });
            await env.DB.prepare(`UPDATE investor_withdrawals SET status = 'paid' WHERE id = ?`).bind(withdrawalId).run();
            return json({ ok: true, balanceAfter }, 200, headers);
          }
          await env.DB.prepare(`UPDATE investor_withdrawals SET status = 'declined' WHERE id = ?`).bind(withdrawalId).run();
          return json({ ok: true }, 200, headers);
        }
        return json({ error: 'invalid_account_type' }, 400, headers);
      }

      // ── Admin-only: the three steps of resolving an investor's plan-switch
      // request (admin.html's Switch Requests panel). confirm_payment
      // re-verifies the top-up's Paystack ref itself — same helper
      // /verify-topup uses — rather than trusting the client's say-so;
      // approve then requires that confirmation before it will touch
      // investment_amount, mirroring /verify-topup's own dual write
      // (wallet_balance via the ledger, investment_amount via a direct
      // UPDATE) for an investor top-up. ──
      if (url.pathname === '/resolve-switch-request') {
        if (!(await requireAdmin(request, env))) return json({ error: 'unauthorized' }, 401, headers);
        const { requestId, action } = await request.json();
        const r = await env.DB.prepare('SELECT * FROM investor_switch_requests WHERE id = ?').bind(requestId).first();
        if (!r || r.status !== 'pending') return json({ error: 'not_found' }, 404, headers);
        if (action === 'confirm_payment') {
          if (!r.top_up_payment_ref) return json({ error: 'no_payment_ref' }, 400, headers);
          const already = await env.DB.prepare('SELECT 1 FROM processed_topups WHERE reference = ?').bind(r.top_up_payment_ref).first();
          if (already) return json({ error: 'already_processed' }, 409, headers);
          const verified = await verifyPaystackTransaction(r.top_up_payment_ref, env);
          if (!verified) return json({ error: 'payment_not_verified' }, 400, headers);
          await env.DB.prepare('UPDATE investor_switch_requests SET payment_confirmed = 1 WHERE id = ?').bind(requestId).run();
          return json({ ok: true }, 200, headers);
        }
        if (action === 'deny') {
          await env.DB.prepare(`UPDATE investor_switch_requests SET status = 'denied', resolved_at = datetime('now') WHERE id = ?`).bind(requestId).run();
          return json({ ok: true }, 200, headers);
        }
        if (action === 'approve') {
          const topUp = r.new_amount - r.current_amount;
          if (topUp > 0 && !r.payment_confirmed) return json({ error: 'payment_not_confirmed' }, 400, headers);
          if (topUp > 0) {
            await env.DB.prepare('INSERT INTO processed_topups (reference) VALUES (?)').bind(r.top_up_payment_ref).run();
            // Same fix as /verify-topup: this is capital, not withdrawable
            // cash, so it must not also credit wallet_balance.
            const investorRow = await env.DB.prepare('SELECT wallet_balance FROM investors WHERE id = ?').bind(r.investor_id).first();
            await env.DB.prepare(
              `INSERT INTO wallet_transactions (account_type, account_id, txn_type, amount, balance_after, reason, reference) VALUES ('investor', ?, 'topup', ?, ?, 'Plan switch top-up (investment capital)', ?)`
            ).bind(r.investor_id, topUp, (investorRow && investorRow.wallet_balance) || 0, r.top_up_payment_ref || ('switch-' + requestId)).run();
            await env.DB.prepare('UPDATE investors SET investment_amount = investment_amount + ? WHERE id = ?').bind(topUp, r.investor_id).run();
          }
          await env.DB.prepare('UPDATE investors SET plan_type = ? WHERE id = ?').bind(r.to_option, r.investor_id).run();
          await env.DB.prepare(`UPDATE investor_switch_requests SET status = 'approved', resolved_at = datetime('now') WHERE id = ?`).bind(requestId).run();
          return json({ ok: true }, 200, headers);
        }
        return json({ error: 'invalid_action' }, 400, headers);
      }

      // ── Staff: self-service withdrawal request (staff.html's own
      // requestStaffWithdrawal). This only ever INSERTS a pending
      // staff_withdrawals row — it does NOT touch staff.salary or write a
      // ledger entry itself; that only happens later, when an admin
      // approves it through the existing /resolve-withdrawal route above.
      // `amountNaira` is what the staff member actually typed (the UI
      // prompts "How much would you like to withdraw?" in ₦) — converted
      // to kobo HERE, server-side, before it ever touches the database,
      // since staff_withdrawals.amount (like every money column in
      // schema.sql) is kobo and /resolve-withdrawal later debits
      // staff.salary — also kobo — by this exact same stored amount. ──
      if (url.pathname === '/staff/request-withdrawal') {
        const staff = await requireStaff(request, env);
        if (!staff) return json({ error: 'unauthorized' }, 401, headers);
        const { amountNaira } = await request.json().catch(() => ({}));
        const amountKobo = Math.round(Number(amountNaira) * 100);
        if (!amountKobo || amountKobo <= 0) return json({ error: 'invalid_amount' }, 400, headers);
        const row = await env.DB.prepare('SELECT salary FROM staff WHERE id = ?').bind(staff.staffId).first();
        if (!row) return json({ error: 'account_not_found' }, 404, headers);
        const { results: priorPaid } = await env.DB.prepare(
          `SELECT COALESCE(SUM(amount), 0) as paid FROM staff_salary_history WHERE staff_id = ?`
        ).bind(staff.staffId).all();
        const { results: pendingWithdrawals } = await env.DB.prepare(
          `SELECT COALESCE(SUM(amount), 0) as pending FROM staff_withdrawals WHERE staff_id = ? AND status = 'pending'`
        ).bind(staff.staffId).all();
        const available = (row.salary || 0) - (priorPaid[0].paid || 0) - (pendingWithdrawals[0].pending || 0);
        if (amountKobo > available) return json({ error: 'insufficient_balance' }, 400, headers);
        const result = await env.DB.prepare(`INSERT INTO staff_withdrawals (staff_id, amount, status) VALUES (?, ?, 'pending')`).bind(staff.staffId, amountKobo).run();
        await env.DB.prepare(`INSERT INTO notifications (recipient_type, title, body, data) VALUES ('admin', 'Staff withdrawal request', ?, ?)`)
          .bind(`₦${(amountKobo / 100).toLocaleString()} requested`, JSON.stringify({ type: 'staff_withdrawal_request', staffId: staff.staffId, amount: amountKobo })).run();
        return json({ ok: true, id: result.meta && result.meta.last_row_id }, 201, headers);
      }

      // Investor's own withdrawal request. Unlike staff.salary's
      // lifetime-accrual semantics above, investors.wallet_balance is
      // already a real, current spendable balance (credited by
      // /verify-topup and debited by /resolve-withdrawal/applyLedgerEntry)
      // — so "available" here is simply that balance minus whatever this
      // investor already has pending, not an earned-minus-paid formula.
      if (url.pathname === '/investor/request-withdrawal') {
        const investor = await requireInvestor(request, env);
        if (!investor) return json({ error: 'unauthorized' }, 401, headers);
        const { amountNaira } = await request.json().catch(() => ({}));
        const amountKobo = Math.round(Number(amountNaira) * 100);
        if (!amountKobo || amountKobo <= 0) return json({ error: 'invalid_amount' }, 400, headers);
        const row = await env.DB.prepare('SELECT wallet_balance, name FROM investors WHERE id = ?').bind(investor.investorId).first();
        if (!row) return json({ error: 'account_not_found' }, 404, headers);
        const { results: pendingWithdrawals } = await env.DB.prepare(
          `SELECT COALESCE(SUM(amount), 0) as pending FROM investor_withdrawals WHERE investor_id = ? AND status = 'pending'`
        ).bind(investor.investorId).all();
        const available = (row.wallet_balance || 0) - (pendingWithdrawals[0].pending || 0);
        if (amountKobo > available) return json({ error: 'insufficient_balance' }, 400, headers);
        const result = await env.DB.prepare(`INSERT INTO investor_withdrawals (investor_id, amount, status) VALUES (?, ?, 'pending')`).bind(investor.investorId, amountKobo).run();
        await env.DB.prepare(`INSERT INTO notifications (recipient_type, title, body, data) VALUES ('admin', 'Investor withdrawal request', ?, ?)`)
          .bind(`${row.name || 'An investor'}: ₦${(amountKobo / 100).toLocaleString()} requested`, JSON.stringify({ type: 'investor_withdrawal_request', investorId: investor.investorId, amount: amountKobo })).run();
        return json({ ok: true, id: result.meta && result.meta.last_row_id }, 201, headers);
      }

      if (url.pathname === '/refund-order') {
        if (!(await requireAdmin(request, env))) return json({ error: 'unauthorized' }, 401, headers);
        const { orderId, reason } = await request.json();
        const order = await env.DB.prepare('SELECT * FROM orders WHERE id = ?').bind(orderId).first();
        if (!order) return json({ error: 'order_not_found' }, 404, headers);
        const balanceAfter = await applyLedgerEntry(env, { accountType: 'customer', accountId: order.customer_id, txnType: 'refund', amount: order.total, reason: reason || `refund for ${orderId}`, reference: orderId, tableName: 'customers', balanceColumn: 'wallet_balance' });
        await env.DB.prepare(`UPDATE orders SET delivery_stage = 'cancelled', cancelled_reason = ? WHERE id = ?`).bind(reason || 'refunded', orderId).run();
        return json({ ok: true, balanceAfter }, 200, headers);
      }

      if (url.pathname === '/payout') {
        const body = await request.json();
        const { accountType, accountId, amount, period } = body;
        // Same carve-out as /adjust above: staff.html's own Fleet/Riders
        // screen records rider payouts (finalizeRiderPayout), so logistics/
        // exec staff can do THAT one thing here without being admin —
        // every other accountType below still needs a real admin login.
        const admin = await requireAdmin(request, env);
        let authorized = !!admin;
        if (!authorized && accountType === 'rider') {
          authorized = !!(await requireStaff(request, env, STAFF_LOGISTICS_ROLES));
        }
        if (!authorized) return json({ error: 'unauthorized' }, 401, headers);
        const tableByType = { vendor: 'vendor_payouts', staff: null, rider: null, investor: 'investor_payouts' };
        // Staff/rider payouts are salary, tracked on their own tables instead of a ledger debit.
        if (accountType === 'staff') {
          await env.DB.prepare('INSERT INTO staff_salary_history (staff_id, amount, period) VALUES (?, ?, ?)').bind(accountId, amount, period || null).run();
        } else if (accountType === 'rider') {
          await env.DB.prepare('UPDATE riders SET total_paid = total_paid + ? WHERE id = ?').bind(amount, accountId).run();
          // KNOWN GAP: there is no rider_payouts table in schema.sql (only
          // vendor_payouts/investor_payouts), so a per-payout log with its
          // own description/expected-arrival-date/message, the way
          // staff.html's old rn_mall_rider_payouts collection worked,
          // isn't persisted anywhere queryable later — only the running
          // total_paid above. The rider still gets notified of THIS
          // payout's details below, same as the old Firebase write did.
          await env.DB.prepare(`INSERT INTO notifications (recipient_type, recipient_id, title, body, data) VALUES ('rider', ?, 'Payment recorded', ?, ?)`)
            .bind(accountId, body.message || `A payout of ₦${((amount || 0) / 100).toLocaleString()} was recorded.`,
              JSON.stringify({ type: 'payout', amount, period: period || null, description: body.description || null, expectedDate: body.expectedDate || null })).run();
        } else if (accountType === 'investor') {
          // investor_payouts has no period/paid_at column (unlike
          // vendor_payouts, which has both) — a pre-existing mismatch in
          // this route, fixed here as part of wiring up investor.html's
          // own payout history read (GET /investor/payouts on the data
          // worker), which depends on a write here actually succeeding.
          await env.DB.prepare(`INSERT INTO investor_payouts (investor_id, amount, status) VALUES (?, ?, 'paid')`).bind(accountId, amount).run();
          await env.DB.prepare(`INSERT INTO notifications (recipient_type, recipient_id, title, body, data) VALUES ('investor', ?, 'Payment recorded', ?, ?)`)
            .bind(accountId, body.message || `A payment of ₦${((amount || 0) / 100).toLocaleString()} was recorded for you.`,
              JSON.stringify({ type: 'payout', amount, description: body.description || null, expectedDate: body.expectedDate || null })).run();
        } else {
          const payoutTable = tableByType[accountType];
          if (!payoutTable) return json({ error: 'invalid_account_type' }, 400, headers);
          await env.DB.prepare(`INSERT INTO ${payoutTable} (${accountType}_id, amount, period, status, paid_at) VALUES (?, ?, ?, 'paid', datetime('now'))`).bind(accountId, amount, period || null).run();
        }
        // Lets the vendor's own Notifications feed show a recorded payout,
        // the same event the old Firebase write notified on. Staff/rider
        // payouts had no equivalent Firebase notification to preserve, so
        // this is scoped to vendor only.
        if (accountType === 'vendor') {
          await env.DB.prepare(`INSERT INTO notifications (recipient_type, recipient_id, title, body, data) VALUES ('vendor', ?, 'Payout recorded', ?, ?)`)
            .bind(accountId, `A payout of ₦${((amount || 0) / 100).toLocaleString()} was recorded${period ? ', ' + period : ''}.`, JSON.stringify({ type: 'payout', amount, period: period || null })).run();
        }
        return json({ ok: true }, 200, headers);
      }

      return json({ error: 'not_found' }, 404, headers);
    } catch (err) {
      const message = String(err && err.message || err);
      const status = message === 'insufficient_balance' ? 400 : 500;
      return json({ error: message === 'insufficient_balance' ? 'insufficient_balance' : 'server_error', message }, status, headers);
    }
  },

  // Runs every 10 minutes (see the [triggers] block in wrangler.wallet.toml)
  // to close out orders whose 30-minute payment hold (set in /spend) ran
  // out without ever being confirmed — the customer opened the Paystack
  // window and never finished. Nothing needs to be "given back": stock for
  // these orders was only ever held, never actually decremented, so
  // marking the order expired is the whole fix.
  async scheduled(event, env, ctx) {
    const { results: expired } = await env.DB.prepare(
      `SELECT id FROM orders WHERE payment_status = 'pending' AND hold_expires_at IS NOT NULL AND hold_expires_at < datetime('now')`
    ).all();
    for (const o of expired) {
      await env.DB.batch([
        env.DB.prepare(`UPDATE orders SET payment_status = 'expired', delivery_stage = 'cancelled', cancelled_reason = ? WHERE id = ?`)
          .bind('Payment was not completed within 30 minutes', o.id),
        env.DB.prepare(`INSERT INTO order_timeline (order_id, stage, note, created_by) VALUES (?, 'cancelled', ?, ?)`)
          .bind(o.id, 'Payment was not completed within 30 minutes — held stock released automatically', null),
      ]);
    }
  },
};
