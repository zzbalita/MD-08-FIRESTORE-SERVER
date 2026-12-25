# Cloud deploy — MD-08 FireStore API

## Already stable (database)
Neon Postgres is live via `DATABASE_URL` in `.env` (Singapore).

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
