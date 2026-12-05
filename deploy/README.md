# deploy/ — настройка живого окружения (Cloudflare)

Файлы для повторяемой настройки Cloudflare: конфиг Worker, сборка фронтенда
и SPA-редиректы для Pages. Секреты и реальные ID в Git не попадают:
`config.cf.json` (с `database_id`) и временные файлы секретов создаются
локально (см. `.gitignore`).

| Файл | Назначение |
| --- | --- |
| `config.example.cf.json` | Wrangler Config (JSON) для Worker: Durable Objects, D1-биндинг `arsenal-db`, `PUBLIC_URL` |
| `build-frontend.sh` | Сборка `packages/app/dist` с `VITE_WS_URL=wss://<worker>.workers.dev/ws` и `_redirects` для SPA |
| `redirects` | Шаблон `_redirects` для Cloudflare Pages: любой путь → `index.html` (`/join/КОД`, `/privacy`, `/terms`) |
