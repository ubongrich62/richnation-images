# RichNation Mall — Worker API design (D1-backed rebuild)

This replaces direct-to-Firebase REST calls (`fbG`/`fbS`/`fbU`/`fbP`/`fbD`/`fbQueryOne`)
with real HTTP endpoints backed by D1. Firebase is now **auth-only** — every
Worker's job is to turn a Firebase ID token into "who is this, and what are
they allowed to do," then read/write D1 accordingly. No Firebase custom
claims, no Firebase security rules, no service-account JWT dance: that whole
layer goes away because D1 isn't reachable from the browser at all, so there's
nothing for a client to bypass.

## Auth model (every Worker shares this)

1. Front-end signs in with the Firebase Auth SDK as before (email/password or
   Google), gets an ID token (`user.getIdToken()`).
2. Every request to a Worker sends it as `Authorization: Bearer <idToken>`.
3. The Worker verifies the token itself — fetch Google's public JWKS
   (`https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com`),
   check the RS256 signature, `exp`, and that `aud`/`iss` match the Firebase
   project — no network call to Firebase needed beyond the (cacheable) key
   fetch. This yields `uid` and `email`, verified.
4. The Worker looks `uid` up in whichever D1 table is relevant
   (`customers`, `vendors`, `staff`, `riders`, `investors`, `admins`). Found
   a row → that's the role and permission level. Not found → 401. This one
   lookup *is* the authorization check; there's no separate claim to mint or
   refresh.
5. Public, unauthenticated endpoints (catalog browsing) skip all of this.

A small shared module (`verifyFirebaseToken(request, env)`) is written once
and imported by all five Workers.

## richnation-data-worker.js — catalog (public, cached)

| Route | Method | Auth | Notes |
|---|---|---|---|
| `/products` | GET | none | `?category=&page=&limit=` (default/max 24) — paginated `SELECT ... LIMIT ? OFFSET ?`, edge-cached 60s |
| `/products/:id` | GET | none | single product + images + reviews summary |
| `/categories` | GET | none | small, cached 5 min |
| `/vendor/products` | GET/POST/PATCH | vendor | vendor manages their own rows (`WHERE vendor_id = ?`) |
| `/admin/products/pending` | GET | admin | approval queue |
| `/admin/products/:id/approve` or `/reject` | POST | admin | sets `approval_status`, `visible` |

No more "D1 cache, Firebase fallback" — D1 *is* the data now, so the fallback
logic in the old worker goes away entirely. Still edge-cached the same way.

## richnation-wallet-worker.js — the only writer of money fields

Same hard rule as before, just against D1 instead of RTDB:

| Route | Method | Auth | What it does |
|---|---|---|---|
| `/spend` | POST | customer | places an order: re-derives the total server-side from `products`/`order_items` it's given (never trusts a client-supplied total), debits wallet or records payment method, writes `orders`+`order_items`+`wallet_transactions` in one D1 transaction |
| `/earn` | POST | internal (called by other routes, not public) | credits RichPoints/referral bonuses |
| `/verify-payment` | POST | customer | takes a Paystack reference, calls Paystack's `/transaction/verify/:reference` server-side, checks `processed_payments` for replay, only then marks the order paid |
| `/verify-topup` | POST | customer/investor | same Paystack-verification pattern for wallet/investment top-ups — closes the gap the audit found in the old investor portal |
| `/refund-order` | POST | admin | reverses a payment, writes a `refund` ledger row |
| `/adjust` | POST | admin (`X-Admin-Key`) | manual wallet correction, logged with a reason |
| `/payout` | POST | admin | vendor/staff/rider/investor payout, writes `*_payouts` + ledger row |

`ADMIN_KEY` and `PAYSTACK_SECRET_KEY` stay Worker secrets exactly as before.
`FIREBASE_SERVICE_ACCOUNT` is **no longer needed** — this Worker never talks
to Firebase at all now, only to D1 (via its binding) and Paystack.

## richnation-push-worker.js — FCM

Unchanged in shape: `POST /` sends a push. The only difference is where it
looks up tokens to notify — `customer_push_tokens`/`rider_push_tokens`/
`admin_push_tokens` tables instead of RTDB collections — and it still prunes
dead tokens on send failure.

## richnation-storage-worker.js — R2 uploads

No change needed. It never touched Firebase or RTDB in the first place.

## richnation-storage-migration-worker.js

Retired — there's no legacy Firebase Storage data to migrate in a from-scratch
rebuild. Delete it rather than port it, unless old files genuinely need
recovering later.

## What gets simpler by dropping Firebase custom claims

The old `/set-role-claim` / `/set-admin-claim` endpoints, the token
force-refresh after login, and `firebase-database.rules.json` entirely go
away. A role is now just "a row exists for this uid in this table" — checked
by a D1 query the Worker already has to run anyway. One less moving part, one
less thing that can silently drift out of sync with the data it's supposed to
protect.
