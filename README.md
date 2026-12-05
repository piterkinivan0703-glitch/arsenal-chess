# Арсенал — шахматы-конструктор (Этап 7: Cloudflare Workers + D1 + Pages)

Пошаговая детерминированная игра 1 на 1 на доске 8×8: игроки собирают армии
из фигур со способностями, победа — мат командиру. Полная информация,
случайности в партиях нет.

На этапе 7 сервер перенесён на **Cloudflare Workers + Durable Objects (SQLite +
WebSocket Hibernation) + D1 + Cloudflare Pages** для бесплатного постоянного
хостинга без привязки банковской карты:

- **HTTP-роутер Worker** (`packages/worker`): `GET /healthz`,
  `GET /api/leaderboard`, `POST|GET /admin/*` (по `ADMIN_KEY`), всё остальное —
  WebSocket-апгрейд (`/ws` и `/ws/room/:code`).
- **`RoomDO`**: 1 комната = 1 SQLite-backed Durable Object с WebSocket
  Hibernation API (`acceptWebSocket`), будильниками (`alarm`) вместо `setTimeout`
  (таймер армии, серверные часы, бот, грейс 60 с, TTL) и сериализацией в
  `ctx.storage`.
- **`MatchmakingQueueDO`**: отдельные экземпляры `casual` и `rated`
  (`±200 → ±400 → ±600 → bot`, 45 с), будильник для тиков окна и таймаутов.
- **`SessionDO`**: удержание клиентского `/ws`-сокета с WebSocket Hibernation,
  HMAC reconnect-токены через Web Crypto API, профили, лидерборд и косметика.
- **D1 (`arsenal-db`)**: таблицы `User`, `Game`, `Season`, `RatedGame`,
  `CosmeticItem`, `UserCosmetic`; запись партий и пересчёт рейтинга вынесены
  в `ctx.waitUntil` и не блокируют игровой цикл.
- **Фронтенд на Cloudflare Pages** (`packages/app`): сборка `dist` с поддержкой
  `VITE_WS_URL=wss://<worker>.workers.dev/ws`.

## Структура

- `packages/catalog` — данные фигур MVP (JSON + TS-типы + ручной валидатор),
  версия каталога `2.0-mvp`.
- `packages/rules-engine` — чистый TypeScript-движок без runtime-зависимостей.
- `packages/bot` — ИИ: 5 уровней (`novice` … `grandmaster`).
- `packages/rating` — Glicko-2 (без зависимостей), калибровка 10 партий,
  лиги, сезонный мягкий сброс.
- `packages/cosmetics` — каталог косметики, экономика и слияние аккаунтов.
- `packages/app` — React-интерфейс (Vite → `dist`, поддержка `VITE_WS_URL`,
  прокси `/ws` на `localhost:8787` в dev).
- `packages/worker` — Cloudflare Worker + Durable Objects + D1 + миграции
  (`migrations/0001_initial.sql`) + тесты на Miniflare (`@cloudflare/vitest-pool-workers`).
- `packages/server` — legacy Node + `ws` + Prisma сервер (оставлен как
  справочник, исключён из root `workspaces` и `tsconfig.json`).
- `scripts/deploy-cloudflare.mjs` — идемпотентная настройка живого
  окружения Cloudflare (D1 → миграции → Worker → секреты → Pages → smoke).
- `deploy/` — JSON-конфиг Wrangler для живого окружения, шаблон `_redirects`
  для Pages (SPA `/join/КОД`, `/privacy`, `/terms`) и сборка фронтенда.
- `docs/RULES.md`, `docs/RATING.md`, `docs/DECISIONS.md` — спецификации.

## Запуск и тесты

Требуется Node 20+.

```bash
npm install
npm run typecheck   # строгая проверка типов (tsc -b)
npm test            # все тесты (Vitest), включая Miniflare-тесты Worker + DO + D1
npm run build       # сборка типов/проектов + vite build (packages/app/dist)

# локальный онлайн (два терминала):
npm run db:migrate:local -w @arsenal/worker   # применить D1-миграцию локально
npm run dev:worker                            # Worker + DO + D1 на ws://localhost:8787/ws
npm run dev                                   # Vite UI на http://localhost:5173
```

### Переменные и секреты Worker (`packages/worker/wrangler.toml`)

| Переменная / секрет | По умолчанию | Смысл |
| --- | --- | --- |
| `DB` | binding `arsenal-db` | база Cloudflare D1 |
| `JWT_SECRET` | dev-значение (обязателен в prod) | секрет HMAC-SHA256 для reconnect-токенов (Web Crypto) |
| `ADMIN_KEY` | — (админка отключена, 404) | ключ админ-API (`/admin/*`) |
| `ALLOWED_ORIGINS` | — (все) | список разрешённых Origin через запятую; `*.pages.dev` принимается всегда (preview/alias-деплои этого же сайта), отсутствие Origin (нативные клиенты) — тоже |
| `PUBLIC_URL` | — (ссылка строится клиентом) | адрес сайта на Pages, например `https://arsenal-chess.pages.dev`: из него собираются ссылки-приглашения `https://<site>/join/КОД` |
| `SEASON_AUTO_ROLLOVER` | `1` | авто-переход сезона по `endDate` |
| `RATED_MATCH_TIMEOUT_MS` | `45000` | таймаут rated-поиска до бота `master` |
| `MATCH_TIMEOUT_MS` | `45000` | таймаут casual-поиска до бота |
| `RECONNECT_GRACE_MS` | `60000` | грейс-период при обрыве связи |
| `ARMY_PHASE_MS` | `60000` | таймер фазы расстановки армии |
| `CLOCK_SYNC_MS` | `5000` | интервал `clock_sync` во время партии |

Фронтенд (`packages/app`): `VITE_WS_URL=wss://<worker>.workers.dev/ws`
задаётся при сборке для Cloudflare Pages (можно также переопределять через
`localStorage.serverUrl` или `?server=wss://…`).

## Деплой на Cloudflare (Free Tier, без карты)

Используются `new_sqlite_classes` для Durable Objects (доступны на Free-плане
без привязки карты) + D1 + Cloudflare Pages.

### Быстрый путь (рекомендуется): один скрипт

```bash
npx wrangler login                              # браузер: Google/GitHub/email

node scripts/deploy-cloudflare.mjs preflight     # проверка без изменений
node scripts/deploy-cloudflare.mjs all           # деплой целиком
# или по шагам, если что-то упало:
# d1 → migrate → deploy-worker → secrets → build-frontend → pages → smoke
```

Скрипт (`scripts/deploy-cloudflare.mjs`) делает то же, что ручные шаги ниже,
но закрывает типовые ловушки деплоя:

| Ловушка ручного деплоя | Что делает скрипт |
| --- | --- |
| `database_id = "0000…"` остался заглушкой → деплой и `d1 migrations apply` валятся | `d1` создаёт базу (или берёт существующую) и пишет реальный UUID в `deploy/config.cf.json` |
| `wrangler secret put` ждёт stdin и падает в неинтерактивном терминале | `secrets` генерирует `JWT_SECRET`/`ADMIN_KEY` и загружает их одним `wrangler secret bulk` |
| секреты ставят до первого деплоя → Wrangler создаёт пустой draft Worker | `deploy-worker` идёт раньше `secrets` |
| `wrangler pages deploy` берёт текущую git-ветку (`arena/…`) → деплой в **Preview**, production-URL не обновляется | всегда `--branch main` |
| `/join/123456` открывает 404 (SPA) | в `dist` копируется `_redirects` (`/* → /index.html 200`) |
| после смены проекта Pages ссылки-приглашения ведут на `arsenal.app` | Worker получает `PUBLIC_URL`, ссылка = `https://<site>/join/КОД`; без него клиент строит её из своего адреса |
| WebSocket рвётся по `ALLOWED_ORIGINS` на preview/alias URL | `*.pages.dev` всегда разрешён (см. таблицу переменных выше) |

`deploy/deploy-state.json` (сгенерированные секреты и URL) и
`deploy/config.cf.json` (реальный `database_id`) — локальные, в `.gitignore`.

Для CI без браузера: создайте API-токен Cloudflare (Workers + D1 + Pages:
Edit) и запустите `CLOUDFLARE_API_TOKEN=… node scripts/deploy-cloudflare.mjs all`.

### Ручной путь (как в исходной инструкции, но без ловушек)

```bash
# 1. Авторизация в Cloudflare (интерактивно, в браузере)
npx wrangler login

# 2. Создать D1-базу и вставить её database_id (UUID) в
#    packages/worker/wrangler.toml → database_id
npx wrangler d1 create arsenal-db --location weur

# 3. Применить SQL-миграцию к удалённой D1
npm run db:migrate:remote -w @arsenal/worker

# 4. Задеплоить Worker (до секретов!) → https://arsenal-worker.<subdomain>.workers.dev
npm run deploy:worker

# 5. Задать секреты (значения придумайте случайными, в Wrangler их вводит stdin):
#    JWT_SECRET — обязательно; ADMIN_KEY — если нужна админка;
#    ALLOWED_ORIGINS — https://arsenal-chess.<аккаунт>.pages.dev
node -e "console.log(crypto.randomBytes(32).toString('base64url'))"   # генератор
npx wrangler secret put JWT_SECRET --config packages/worker/wrangler.toml
npx wrangler secret put ADMIN_KEY --config packages/worker/wrangler.toml
npx wrangler secret put ALLOWED_ORIGINS --config packages/worker/wrangler.toml

# 6. Собрать фронтенд с адресом Worker'а и задеплоить на Pages.
#    --branch main обязателен: имя ветки сессии (arena/…) уводит деплой в Preview.
VITE_WS_URL="wss://arsenal-worker.<subdomain>.workers.dev/ws" npm run build -w @arsenal/app
cp deploy/redirects packages/app/dist/_redirects
npx wrangler pages project create arsenal-chess --production-branch main
npx wrangler pages deploy packages/app/dist --project-name arsenal-chess --branch main
```

`deploy/build-frontend.sh` делает шаг 6 сборки одной командой
(`WS_URL=wss://arsenal-worker.<subdomain>.workers.dev/ws deploy/build-frontend.sh`).

## Live smoke test (`workers.dev`)

```bash
# URL берутся из deploy/deploy-state.json (его пишет `all`); можно задать явно:
WORKER_URL=https://arsenal-worker.<sub>.workers.dev \
SITE_URL=https://arsenal-chess.pages.dev \
node scripts/deploy-cloudflare.mjs smoke
```

Скрипт проверяет `/healthz`, `/api/leaderboard`, `index.html` сайта,
`/join/123456` (SPA-редиректы) и WebSocket-апгрейд до `SessionDO`.

Ручной чек-лист после деплоя:

1. Проверить HTTP-эндпоинты:
   - `curl https://arsenal-worker.<subdomain>.workers.dev/healthz` → `arsenal-worker ok`
   - `curl https://arsenal-worker.<subdomain>.workers.dev/api/leaderboard` → `{"ok":true,"top":[...],"season":{...}}`
2. Открыть задеплоенный сайт на `*.pages.dev` в двух браузерах (обычный + инкогнито).
3. Клиент A: «Игра с друзьями» → «Создать комнату» (`room_ready` с 6-значным кодом).
4. Клиент B: «Войти по коду» → ввод кода (`room_ready` обоим).
5. Оба отправляют армии → одновременное `army_reveal` + `state_snapshot`.
6. Сделать по ходу белых и чёрных → `state_snapshot` синхронизируется обоим.
7. Закрыть вкладку A и открыть снова → `reconnect` по токену из `localStorage.onlineSession` → партия продолжается с сохранением позиции и часов.
8. В «Рейтинг» сыграть партию / сдаться → в финале приходят дельты Glicko-2, запись появляется в `/api/leaderboard` и профиле.

## Бесплатные лимиты Cloudflare (Free Tier) и запас прочности

- **Workers**: 100 000 запросов/день, до 10 мс CPU на запрос. WS-фреймы внутри открытого сокета DO считаются эффективнее благодаря WebSocket Hibernation.
- **Durable Objects (SQLite)**: 100 000 запросов/день (чтения/записи в DO), 400 000 GB-s/месяц. Благодаря `acceptWebSocket` (hibernation) спящие между ходами комнаты и сессии **не потребляют GB-s**.
- **D1**: 5 000 000 чтений строк/день, 100 000 записей строк/день, 5 ГБ хранилища (все партии, рейтинги, сезоны, косметика).
- **Cloudflare Pages**: неограниченный трафик и 500 сборок/месяц.
- **Когда хватает**: до ~500–2 000 активных партий в день (ограничивающий фактор — суточная квота 100k DO-запросов / 100k D1-записей; на один матч из ~40 ходов уходит ~90–150 DO-событий и ~5–10 записей в D1). При росте нагрузки достаточно включить платный Workers Paid ($5/мес).

## Бот

```ts
import { getBotMove } from "@arsenal/bot";

const move = getBotMove(state, "tactician", 900); // { casts, move } | null
if (move) applyTurn(state, move);
```

| Уровень | Стратегия | Бюджет хода |
| --- | --- | --- |
| `novice` | случайный ход с предпочтением взятий | 300 мс |
| `casual` | жадный перебор на 1 полуход по материалу | 500 мс |
| `tactician` | alpha-beta, глубина 3 | 900 мс |
| `master` | alpha-beta, глубина 4, взятия и шахи первыми | 1600 мс |
| `grandmaster` | итеративное углубление до 5 в пределах времени | 2400 мс |

В интерфейсе бот считает в Web Worker (`packages/app/src/bot.worker.ts`),
поэтому доска не подвисает даже на гроссмейстере.

## Обучение

8 шагов на реальных позициях (`createTestState`) и валидаторах движка: мат,
ход конём, взятие с шахом, мана, КД, каст + ход, задание конструктора и
финальная задача «заморозь защитника — мат драконом». Прогресс хранится в
`localStorage` (`tutorialCompleted`), награда — титул «Тактик»
(`playerTitle`). Повторное прохождение — в настройках.

## Пример использования API

```ts
import {
  createGame, applyTurn, listCasts, listMoves, getStatus, hashState,
} from "@arsenal/rules-engine";

const state = createGame(
  {
    white: [
      { type: "commander", square: "e1" },
      { type: "striker", square: "c2" },
      // ...ещё фигуры: всего 8–16, только ранги 1–2
    ],
    black: [
      { type: "commander", square: "e8" },
      // ...ранги 7–8
    ],
  },
  { weightLimit: 20 },
);
// createGame уже применил начало хода белых: state.mana.white === 2 (без кристалла)

const casts = listCasts(state);          // доступные способности (мана/КД/заморозка учтены)
const moves = listMoves(state, casts.slice(0, 1)); // ходы после выбранного каста

const result = applyTurn(state, {
  casts: [],                             // 0–2 активаций
  move: { pieceId: "w3", to: "a3" },     // ровно одно перемещение
});
if (result.ok) {
  console.log(result.events);            // manaGain, cast, capture, check, gameEnd...
  console.log(getStatus(result.state));  // { status: "ongoing", winner: null }
  console.log(hashState(result.state));  // детерминированный хеш для реплеев/повторов
} else {
  console.error(result.error.code, result.error.message); // типизированная ошибка, состояние не изменилось
}
```

Ключевые свойства движка:

- `applyTurn` атомарен: невалидный каст или командир под боем в конце хода
  отклоняют весь ход, исходное состояние не меняется и не мутируется.
- Мат/пат определяются перебором до 2 кастов + ход (`enumerateLegalTurns`),
  поэтому спасение кастом (убить/заморозить атакующего) учитывается.
- Хеш позиции включает ману обеих сторон, все КД, щиты и заморозки —
  одинаковая доска при разной мане не считается повторением.
- Случайности в движке нет; RNG (сидированный mulberry32) живёт только
  в тестовых хелперах фаззинга.
