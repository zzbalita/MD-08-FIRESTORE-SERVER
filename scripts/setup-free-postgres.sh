#!/usr/bin/env bash
# Provision a free Neon Postgres + push Prisma schema
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

ENV_FILE="$ROOT/.env"
PROJECT_NAME="${NEON_PROJECT_NAME:-firestore-md08}"
ORG_ID="${NEON_ORG_ID:-org-fancy-silence-17998530}"
REGION_ID="${NEON_REGION_ID:-aws-ap-southeast-1}"

echo "==> FireStore free Postgres setup (Neon)"
echo ""

if ! command -v npx >/dev/null 2>&1; then
  echo "❌ npx not found. Install Node.js first."
  exit 1
fi

echo "==> Checking Neon login..."
if ! npx --yes neonctl@latest me >/dev/null 2>&1; then
  echo "Open the browser to log in to Neon (free, no card)..."
  npx --yes neonctl@latest auth
fi

echo ""
echo "==> Looking for project: $PROJECT_NAME (org: $ORG_ID)"
EXISTING="$(npx --yes neonctl@latest projects list --org-id "$ORG_ID" --output json)"
PROJECT_ID="$(node -e "
const data = JSON.parse(process.argv[1]);
const list = Array.isArray(data) ? data : (data.projects || []);
const hit = list.find(p => (p.name || p.project?.name) === process.argv[2]);
process.stdout.write(hit?.id || hit?.project?.id || '');
" "$EXISTING" "$PROJECT_NAME")"

if [ -z "$PROJECT_ID" ]; then
  echo "==> Creating Neon project..."
  CREATE_OUT="$(npx --yes neonctl@latest projects create \
    --name "$PROJECT_NAME" \
    --org-id "$ORG_ID" \
    --region-id "$REGION_ID" \
    --pg-version 16 \
    --output json)"
  PROJECT_ID="$(node -e "
const data = JSON.parse(process.argv[1]);
const id = data.project?.id || data.id || '';
if (!id) { console.error(process.argv[1]); process.exit(1); }
process.stdout.write(id);
" "$CREATE_OUT")"
  echo "Created project id: $PROJECT_ID"
else
  echo "Using existing project id: $PROJECT_ID"
fi

echo ""
echo "==> Fetching pooled connection string..."
CONN="$(npx --yes neonctl@latest connection-string \
  --project-id "$PROJECT_ID" \
  --org-id "$ORG_ID" \
  --database-name neondb \
  --role-name neondb_owner \
  --pooled)"

if [ -z "$CONN" ]; then
  echo "❌ Failed to get Neon connection string"
  exit 1
fi

case "$CONN" in
  *sslmode=*) ;;
  *) CONN="${CONN}$([ "${CONN#*\?}" != "$CONN" ] && echo '&' || echo '?')sslmode=require" ;;
esac

echo "==> Writing DATABASE_URL to .env"
if [ -f "$ENV_FILE" ]; then
  if grep -q '^DATABASE_URL=' "$ENV_FILE"; then
    if sed --version >/dev/null 2>&1; then
      sed -i "s|^DATABASE_URL=.*|DATABASE_URL=\"$CONN\"|" "$ENV_FILE"
    else
      sed -i '' "s|^DATABASE_URL=.*|DATABASE_URL=\"$CONN\"|" "$ENV_FILE"
    fi
  else
    printf '\nDATABASE_URL="%s"\n' "$CONN" >> "$ENV_FILE"
  fi
else
  printf 'DATABASE_URL="%s"\n' "$CONN" > "$ENV_FILE"
fi

echo "==> Pushing Prisma schema to Neon..."
npx prisma db push
npx prisma generate

echo ""
echo "✅ Done. Free Neon Postgres is ready."
echo "   Project: $PROJECT_NAME ($PROJECT_ID)"
echo "   Region:  $REGION_ID (Singapore)"
echo "   Browse:  npm run db:studio"
echo ""
echo "Note: Express still uses Mongo until you migrate controllers to Prisma."
echo "      Use: const { prisma } = require('./config/prisma')"
