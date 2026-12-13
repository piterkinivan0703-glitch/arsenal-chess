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
3. Set the Resend API key:
   ```sh
   npx wrangler secret put RESEND_API_KEY
   ```
   During the temporary testing restriction, the sender and only allowed recipient are `piterkinivan0703@gmail.com`.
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

## Восстановление email-аутентификации

После верификации домена в Resend:

1. `packages/app/src/Profile.tsx`: раскомментировать импорт и секцию с кнопкой «Войти через email».
2. `packages/app/src/EmailAccount.tsx`: вернуть `EmailAccountDisabled` в default export вместо временного пустого компонента.
3. `packages/worker/src/index.ts`: раскомментировать импорт `handleAuthRequest` и ветку маршрутов `/auth/*`.
4. `packages/worker/src/auth.ts`: обработчики сохранены; временное ограничение на единственный адрес снимается переменной `AUTH_EMAIL_ALLOW_ALL = "true"`.
5. В Cloudflare Worker установить `AUTH_EMAIL_ALLOW_ALL = "true"`, чтобы разрешить любые email.
6. Установить `AUTH_EMAIL_FROM = "auth@твой-домен.ru"` (адрес домена, верифицированного в Resend).
7. Выполнить `npm run deploy:worker`, затем `npm run build` и деплой `packages/app/dist` на Pages.

Тесты email-аутентификации временно помечены `.skip`; после восстановления их нужно включить.
