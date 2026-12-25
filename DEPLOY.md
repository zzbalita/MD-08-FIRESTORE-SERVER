# Cloud deploy — MD-08 FireStore API

## Already stable (database)
Neon Postgres is live via `DATABASE_URL` in `.env` (Singapore).

### Order notification history

Apply the read receipt table before deploying the API, then publish both frontends.
The store uses existing notification records. Each staff or admin reader starts with
their eligible orders unread. Rolling back the apps can leave this table in place.

```sh
npx prisma db execute --schema prisma/schema.prisma --file sql/add_order_reads.sql
npx prisma generate
```

### Optional usable weight and package pricing

For an existing finance table, add the nullable weight column before releasing the API.

```sh
npx prisma db execute --schema prisma/schema.prisma --file sql/add_usable_weight.sql
npx prisma generate
```

Deploy the API before the admin and store builds. Confirm product prices are per kilogram.
Use package labels such as 500g or 1.5 kg. Non-weight labels keep their listed price.
Existing orders keep their recorded amounts. Open carts use current prices on reload.

### Staff revenue by delivery date

Before deploying the delivery-date API to an existing database, apply the
additive schema change against the intended `DATABASE_URL` from the server root.

```sh
npx prisma db execute --schema prisma/schema.prisma --file sql/add_order_delivery_time.sql
npx prisma generate
```

The previous API can keep running during this change. Deploy the API before
the admin dashboard. Orders delivered before the update use their last update
time as an estimate. New deliveries record the completion timestamp directly.

### Admin finance and whole-pig purchasing

Apply the migration before the updated API, then publish ADMIN. The product
cost column remains for rollback. New products no longer require a manual cost.

```sh
npx prisma db execute --schema prisma/schema.prisma --file sql/add_finance_entries.sql
npx prisma generate
node --test test/*.test.js
```

Record the daily pig count and combined live weight at the purchase price
per kg. Add slaughter and inbound transport once. Labor, tax and other
expenses use their recorded dates. Delivered revenue includes shipping
charged to the customer.

If stock remains, record one closing value at cost per day, including days
without new purchases. No entry means zero remaining. The following day
opens with that value. The simplified report does not adjust catalog stock.
Apply the SQL migration above even on databases provisioned with Prisma
to enforce the unique daily closing entry.

## API host — pick one

### A) Fly.io (best free always-on option)
Configs ready: `Dockerfile`, `fly.toml`, `/health`

```bash
cd MD-08-FIRESTORE-SERVER
flyctl auth login
flyctl apps create md08-firestore-api
flyctl secrets set DATABASE_URL="$(grep DATABASE_URL .env | cut -d= -f2-)" JWT_SECRET="$(grep JWT_SECRET .env | cut -d= -f2-)" NODE_ENV=production
flyctl deploy
flyctl status
```

Public URL looks like: `https://md08-firestore-api.fly.dev`

Then set Admin `REACT_APP_API_URL` and Store `VITE_API_URL` to that URL, and:
```bash
flyctl secrets set CORS_ORIGINS="https://your-admin.vercel.app,http://localhost:3000,http://localhost:5173"
```

### B) Railway
Your Railway trial has **expired**. After you pick a plan on https://railway.app:

```bash
railway login
railway init -n md08-firestore-api
railway variables set DATABASE_URL="…" JWT_SECRET="…" NODE_ENV=production PORT=5001
railway up
railway domain
```

### C) Render (Starter plan for always-on)
Use `render.yaml` → New Blueprint in https://dashboard.render.com  
Free web services **sleep** after idle — not ideal for “stable”.

## Health check
`GET /health` → `{ "ok": true, "db": "up" }`
