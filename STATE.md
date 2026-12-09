# STATE — MD-08-FIRESTORE-SERVER (API)

> Living snapshot of every workflow in this package. Read this before changing code; update it after.
> Status values: `done` · `partial` · `broken` · `blocked` · `not started`.

- **Last updated:** 2026-12-08
- **Role in system:** REST + Socket.io API for the meat shop "Tiệm Thịt Heo Nhà". Consumed by
  `MD-08-FIRESTORE-ADMIN` (admin dashboard) and `MD-08-FIRESTORE-STORE` (customer store). See their `STATE.md`.
- **Stack:** Node >= 20, Express 5, Socket.io 4, Prisma 6 → Neon Postgres (Singapore), JWT, Gemini, Cloudinary, VNPay sandbox.
- **Entry points:** `server.js` (HTTP + sockets + intervals) → `app.js` (middleware + route mounting).

## Repo state

- Git branch `main`, last commit `c32b3a7` "Allow store CORS headers and align order status labels."
- **Large uncommitted change set (~56 files, +5.8k/-5.5k):** migration MongoDB/Mongoose → Prisma/Postgres,
  meat-shop domain (origins, packages), rate limits, cost-price hiding, deploy configs.
  Untracked: `prisma/`, `sql/`, `config/prisma.js`, `utils/orderPricing.js`, `utils/serialize.js`,
  `middlewares/rateLimit.js`, `middlewares/hideCostPrice.js`, `Dockerfile`, `fly.toml`, `railway.toml`,
  `render.yaml`, `DEPLOY.md`, `.env.example`, `scripts/setup-free-postgres.sh`.
- `controllers/staff.controller.js` deleted (replaced by `staffManagement.controller.js`).
- 2026-11-05 security pass (uncommitted): Mongo leftovers removed with `git rm` (`models/`, `config/db.js`,
  5 Mongo scripts); deps `mongoose`, `socket.io-client`, `uuid`, `crypto` removed; `nodemailer` → 10.5;
  `overrides.deepmerge-ts` = ^8 (Prisma CLI advisory). `npm audit`: **0 vulnerabilities**.
- All `.js` files pass `node --check`. No automated tests in repo (auth smoke test was run ad hoc, see change log).

## Run / env

```bash
npm install          # runs prisma generate
npm run dev          # nodemon; local PORT from .env = 5001
npm run db:push      # sync prisma/schema.prisma to Neon
npm run db:studio
```

Required env: `DATABASE_URL`, `JWT_SECRET`, `PORT`. Optional: `CORS_ORIGINS`, `SERVER_URL`, `SHIPPING_FEE` (default 20000),
`GEMINI_API_KEY`, `USE_CLOUDINARY` + `CLOUDINARY_*`, `EMAIL_USER`/`EMAIL_PASS`,
`VNP_TMN_CODE`/`VNP_HASH_SECRET` (+ optional `VNP_URL`, `VNP_RETURN_URL`, `VNP_IPN_URL`, `VNP_SANDBOX`),
`DEV_EXPOSE_OTP` (default on outside production, off in production). `.env` is gitignored; see `.env.example`.

## Workflows

### 1. Database (Prisma / Neon) — `partial`
- Schema: `prisma/schema.prisma` (mirrors `sql/schema.sql`). Client: `config/prisma.js`.
- Neon project `firestore-md08` live; provisioning script `scripts/setup-free-postgres.sh`.
- Mongo leftovers removed 2026-11-05. Still present but **not mounted**: `controllers/brand.controller.js`,
  `controllers/size.controller.js`, `routes/brand.routes.js`, `routes/size.routes.js` (they have uncommitted edits, so kept).
- Next: commit the migration; delete the brand/size files if no longer wanted.

### 2. Deploy — `done`
- **Live:** Fly.io app `md08-firestore-api` (region `sin`) → `https://md08-firestore-api.fly.dev`
  (`GET /health` → ok/db up). Secrets include `DATABASE_URL`, `JWT_SECRET`, `SERVER_URL`, `CORS_ORIGINS`.
- Store/Admin Vercel production env points at this Fly URL (redeployed 2026-12-08).
- Local `.env.local` in Store/Admin also uses the Fly URL (ngrok no longer required).

### 3. Customer auth — `partial`
- Routes `routes/auth.routes.js` → `controllers/auth.controller.js`; JWT verified by `middlewares/authMiddleware.js`.
- **Two token kinds:**
  - Full (7d): password login, `verify-otp`, `qr-login` with password, `set-password`.
  - Guest (1d, `scope: "guest"`): phone-only `POST /api/auth/guest` and `qr-login` without password.
    `fresh: true` only when that login created the account.
- `authMiddleware` **rejects guest tokens by default** (403 `GUEST_NOT_ALLOWED`). `authMiddleware.allowGuest` is used only on:
  `POST /api/orders`, `/cash-order`, `/vnpay-order`, `/api/payments/vnpay-order`, `GET /api/orders/my-orders` and
  `/:id` (guests only see orders created after the token was issued), `POST /api/user/set-password` (fresh guests only).
  Cart uses `optionalAuth` (guest allowed). Socket.io handshake rejects guest tokens.
- `qr-login`: new phone + password → full account; existing passwordless phone + password → **409**
  `PASSWORDLESS_ACCOUNT_EXISTS` (prevents claiming someone else's account).
- `register` / forgot-password OTP: returned/logged only when `DEV_EXPOSE_OTP` (default: not in production).
  In production, registration and forgot-password cannot complete until an SMS provider exists; customers use QR login.
- Gap: a returning passwordless customer cannot upgrade to a password account (no verified channel). Needs SMS OTP or
  an admin "set customer password" action.

### 4. Admin / staff auth & roles — `done`
- `routes/admin.routes.js`: register, login, send-otp, reset-password, change-password.
- JWT `role`: `admin` | `staff`. Middlewares: `authAdmin`, `authAdminOrStaff`, `adminOnly`, `staffOnly`.
- Staff lifecycle `pending → active | disabled` via `routes/staff.routes.js` (admin only).

### 5. Catalog — `done`
- Products: `routes/product.routes.js` (list, search, newest, related, detail, create/update with multi-upload,
  soft delete, featured toggle, restock). Variations = weight packages (`ProductVariation.packageName`).
- Taxonomy: `/api/categories`, `/api/origins` (pig source), `/api/packages` (weights), `/api/description-fields`.
- `middlewares/hideCostPrice.js` strips `import_price` from all `/api` JSON unless caller is admin/staff.

### 6. Cart — `done`
- `routes/cart.routes.js` with `optionalAuth`; items keyed by `(productId, packageName)`.

### 7. Orders — `partial`
- `POST /api/orders/cash-order` (store uses this), `POST /api/orders/vnpay-order`, `GET /my-orders`, `GET /:id`.
- Pricing is server-side (`utils/orderPricing.js`): client prices ignored, stock checked per variation.
- Status machine `config/orderStatuses.js`: `pending → confirmed → delivered` (`PUT /:id/status`, admin/staff).
- `PUT /:id/cancel` always returns 400 "not supported". Store's order type still lists `cancelled`.

### 8. Payments (VNPay) — `blocked`
- `config/vnPayConfig.js` reads `VNP_*` env vars; return/IPN default to `SERVER_URL/api/payments/vnpay-{return,ipn}`.
  Without `VNP_TMN_CODE`/`VNP_HASH_SECRET`, `createPaymentUrl` returns "chưa được cấu hình" and callbacks fail verification.
- The old sandbox secret is in public git history (2 commits) → **must be rotated** in the VNPay merchant portal.
- Callback signatures verified with HMAC-SHA512 + `timingSafeEqual` (`services/vnpay.service.js`). Store has no VNPay UI yet.

### 9. Chat (bot + human support) — `partial`
- Current: `/api/chat-support/*` (`chatSupportService.js`, rooms, participants) + Socket.io events in `server.js`
  (`joinChatSupportRoom`, `typing`, …). Sockets require a JWT in handshake.
- Gemini bot: `services/geminiService.js` (needs `GEMINI_API_KEY`).
- Legacy APIs still mounted: `/api/chat` and `/api/chat-new` (Admin dashboard falls back to `/api/chat/admin/*`).
- Background jobs: offline checker (30s), room auto-close after 30 min inactivity (every 5 min).
- Next: pick one chat API, remove the other two.

### 10. Admin data: customers, statistics, reviews — `done`
- `/api/admin/users` (list, detail, lock/unlock, delete). `/api/admin/statistics/{products,orders,inventory,...}`.
- `/api/comments` (product reviews, admin moderation). `/api/notifications`, `/api/wishlists`, `/api/addresses`.

### 11. Uploads — `done`
- `middlewares/upload.js`: Cloudinary when `NODE_ENV=production` or `USE_CLOUDINARY=true`, else `tmp/uploads` served at `/uploads`.

### 12. Security / hardening — `partial`
- `helmet`, CORS allow-list `config/corsOrigins.js` (localhost, LAN, `*.vercel.app`, ngrok, Capacitor, `CORS_ORIGINS`),
  rate limits `middlewares/rateLimit.js`, 5xx bodies sanitized in production, `trust proxy` on Fly.
- Guest-token scoping (workflow 3), secrets out of code (workflow 8), `npm audit` clean.
- Manual follow-ups: rotate VNPay secret; set a new long random `JWT_SECRET` on deploy (invalidates any token issued
  under the old phone-only flow); repos `zzbalita/MD-08-FIRESTORE-SERVER` and `-ADMIN` are **public**.

## Open issues (priority order)
1. Rotate the VNPay sandbox secret; set `VNP_*` and a fresh `JWT_SECRET` as deploy secrets.
2. Deploy the API (workflow 2) — blocks Admin and Store in production.
3. Commit the Prisma migration + security pass.
4. SMS provider (or admin tool) so passwordless customers can register / set a password.
5. Consolidate the three chat APIs.
6. Decide on order cancellation (implement or drop `cancelled` from clients).

## Change log
- 2026-11-04 — State file created from code audit.
- 2026-11-05 — Security pass: guest-scoped tokens + takeover fixes, VNPay to env, OTP hidden in production,
  Mongo code/deps removed, `npm audit` 25 → 0. Ad-hoc auth smoke test (11 cases, dev + production) passed.
- 2026-11-24 — Temporary public host via ngrok (`https://tinisha-nonwashable-castiel.ngrok-free.dev`); Fly/Railway still need interactive login.
- 2026-12-08 — Fly permanent deploy live; CORS/SERVER_URL set; Store+Admin pointed at Fly on Vercel.
