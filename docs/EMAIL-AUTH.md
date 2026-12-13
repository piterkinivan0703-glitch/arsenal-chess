# Email authentication (Cloudflare Worker)

Email login is optional. Guest play continues to work without an email. The account panel is available from the Profile screen; a successful verification stores a long-lived opaque session ID in the current browser's local storage.

## Required Cloudflare configuration

1. Create production and preview KV namespaces:
   ```sh
   cd packages/worker
   npx wrangler kv namespace create AUTH_KV
   npx wrangler kv namespace create AUTH_KV --preview
   ```
2. Replace the placeholder `id` and `preview_id` in `wrangler.toml` with the returned IDs.
3. Set the Resend API key and sender address:
   ```sh
   npx wrangler secret put RESEND_API_KEY
   ```
   The temporary test sender and only permitted recipient are `piterkinivan0703@gmail.com`. This free-tier restriction must be removed after a sending domain is verified in Resend.
4. Apply the D1 migration:
   ```sh
   npx wrangler d1 migrations apply arsenal-db --remote
   ```

`AUTH_KV` stores five-minute verification codes, per-email hourly limits and temporary verification-attempt blocks. Durable sessions live in D1 (`sessions`) and expire after one year. Never commit the Resend key. In production, `/auth/*` uses `VITE_API_URL` when set, otherwise it derives the HTTP origin from `VITE_WS_URL` (the usual Cloudflare Pages configuration). In local development with neither variable set, Vite proxies `/auth/*` to port 8787; set `ARSENAL_API_TARGET` when using another local Worker URL.

## Endpoints

- `POST /auth/request-code` — `{ "email": "player@example.com" }`; sends a six-digit code. Maximum three requests per address per hour.
- `POST /auth/verify-code` — `{ "email": "player@example.com", "code": "123456" }`; returns `userId`, `email`, `rating`, `gamesPlayed`, `armies` and `sessionId`. Five incorrect attempts invalidate the code. A new email creates a user with rating 1000 and no games.
- `GET /auth/me` — pass the session ID as `x-session-id`, `Authorization: Bearer ...`, or `?sessionId=...`; returns the account profile.
- `POST /auth/change-email` — requires `{ "userId": "...", "email": "new@example.com" }` and the session header. Sends a verification code to the new address. Email changes are allowed once every seven days, measured from account creation or the previous email change; the address changes only after code verification.
- `PUT /auth/armies` — session-authenticated army sync used by first-login migration and subsequent builder saves.
- `POST /auth/logout` — removes the current D1 session.
