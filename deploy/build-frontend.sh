#!/usr/bin/env bash
# Сборка фронтенда «Арсенала» для Cloudflare Pages.
#
#   deploy/build-frontend.sh                        # wss://arsenal-worker.<sub>.workers.dev/ws
#   WS_URL=wss://arsenal-worker.abc.workers.dev/ws deploy/build-frontend.sh
#   WORKER_URL=https://arsenal-worker.abc.workers.dev deploy/build-frontend.sh
#
# Результат — packages/app/dist с _redirects (SPA: /join/КОД, /privacy, /terms)
# и вшитым VITE_WS_URL (клиент по умолчанию ходит на этот Worker).
set -euo pipefail

cd "$(dirname "$0")/.."

WORKER_URL="${WORKER_URL:-https://arsenal-worker.<subdomain>.workers.dev}"
WS_URL="${WS_URL:-${WORKER_URL/https:/wss:}/ws}"

echo "→ VITE_WS_URL=$WS_URL"
VITE_WS_URL="$WS_URL" npm run build -w @arsenal/app

cp deploy/redirects packages/app/dist/_redirects
echo "→ packages/app/dist готов (с _redirects). Деплой:"
echo "  npx wrangler pages deploy packages/app/dist --project-name arsenal-chess --branch main"
