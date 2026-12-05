# Этап 5 — отчёт: рейтинг Glicko-2, лиги, сезоны

Ветка: `arena/9c5c9767-arsenal-chess` (от `99331ea`, v0.4).
Итог: **13 коммитов, 463 теста зелёные, `npm run typecheck` и `npm run build` чистые.**
Рейтинг — отдельный режим, параллельный casual; движок, каталог, существующий UI,
протокол и casual-матчмейкинг не переписаны (только расширены).

---

## 1. Дерево новых файлов

```
packages/rating/                       ← новый workspace @arsenal/rating (0 зависимостей)
├── package.json
├── tsconfig.json                      (composite, strict)
└── src/
    ├── types.ts                       Glicko2PlayerData, League, RatingUpdate
    ├── player.ts                      class Glicko2Player: newPlayer/startRatingPeriod/
    │                                  playPair/toJSON/calibrating/league
    ├── glicko2.ts                     updateRatings([a,b], outcome), updateRatingsPair
    ├── leagues.ts                     LEAGUES, ratingToLeague, leagueProgress,
    │                                  SEASON_REWARDS, seasonRewardFor
    ├── seasons.ts                     startRatingPeriod, softResetRating, softResetAll
    ├── index.ts                       публичный API пакета
    ├── glicko2.test.ts                38 тестов
    └── seasons.test.ts                12 тестов

packages/server/prisma/
├── schema.prisma                      + поля рейтинга в User, Season, RatedGame
└── migrations/
    ├── migration_lock.toml
    ├── 20261101000000_stage4_base/migration.sql     ← база этапа 4 (User, Game)
    └── 20261204090000_stage5_rating/migration.sql   ← рейтинг (поля, Season, RatedGame)

packages/server/src/
├── playerId.ts                        валидация стабильного playerId / anon_<хеш>
├── ratingQueue.ts                     rated_queue: ±200→±400→±600, RD-приоритет, 45 с
├── ratingService.ts                   Glicko-2 после партии, сезоны, лидерборд, история
├── admin.ts                           /admin/season/*, /admin/leaderboard, /admin/rating/period
├── season.test.ts                     8 тестов (сезоны, награды, сброс)
├── ratingQueue.test.ts                16 тестов
├── ratingService.test.ts              16 тестов
├── rated.integration.test.ts          10 тестов (реальный WS-сервер)
└── admin.test.ts                      13 тестов (реальный HTTP)

packages/app/src/
├── RatedLobby.tsx                     поиск: таймер, окно ±200/400/600, штраф, бот
├── Profile.tsx                        карточка, SVG-график, история, реплеи
├── Leaderboard.tsx                    топ-100 + «Друзья» + залипающая строка «вы»
├── ReplayViewer.tsx                   read-only доска, шаги, автоплей, лог
├── SeasonBanner.tsx                   плашка сезона (название, дата, награда)
├── ratedTypes.ts                      ArenaClientLike — контракт для тестов
├── rated.test.ts                      17 тестов (редьюсер, график, реплей, баннер)
└── screens.test.ts                    6 тестов (SSR-рендер экранов, лидерборд)

docs/RATING.md                         полное описание рейтинга
docs/STAGE5-REPORT.md                  этот отчёт
```

Изменены (аддитивно): `App.tsx`, `Game.tsx`, `Menu.tsx`, `OnlineGame.tsx`,
`RoomLobby.tsx`, `network.ts`, `storage.ts`, `style.css`, `room.ts`,
`roomManager.ts`, `wsServer.ts`, `protocol.ts`, `persistence.ts`, `config.ts`,
`prisma/schema.prisma`, `README.md`, `docs/DECISIONS.md` (D23–D33).

---

## 2. Команда запуска

```bash
npm ci                                   # зависимости (один раз)

# сервер: ws://localhost:8787/ws, админка на /admin/*
ADMIN_KEY=dev-admin npm run dev:server

# клиент: http://localhost:5173
npm run dev

# тесты / типы / сборка
npm test          # 463 теста
npm run typecheck # tsc -b, strict
npm run build     # tsc -b + vite build
```

Переменные окружения этапа 5: `ADMIN_KEY` (без него админка → 404),
`SEASON_AUTO_ROLLOVER` (по умолчанию 1), `RATED_MATCH_TIMEOUT_MS` (45 000),
`RECONNECT_GRACE_MS` (60 000; удобно уменьшить для ручной проверки дисконнекта,
напр. `RECONNECT_GRACE_MS=3000`).

На проде с Postgres:

```bash
cd packages/server
DATABASE_URL="postgresql://…" npm run prisma:deploy   # применить миграции
npm run prisma:generate                               # клиент
npm run start                                         # собранный сервер
```

---

## 3. SQL-миграция

Файлы:

- `packages/server/prisma/migrations/20261101000000_stage4_base/migration.sql`
- `packages/server/prisma/migrations/20261204090000_stage5_rating/migration.sql`

Порядок важен: миграция этапа 5 дописывает колонки в `User`, поэтому сначала
нужна база этапа 4. В этапе 4 миграций в репозитории не было (таблицы создавал
`prisma db push`) — базовая миграция добавлена на этом этапе, иначе
`prisma migrate deploy` на чистой базе упал бы.

### `20261101000000_stage4_base`

```sql
CREATE TABLE "User" (
    "id" TEXT NOT NULL,
    "email" TEXT,
    "nickname" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "Game" (
    "id" TEXT NOT NULL,
    "whiteId" TEXT NOT NULL,
    "blackId" TEXT NOT NULL,
    "result" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "replay" JSONB NOT NULL,
    "catalogVersion" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Game_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "User_email_key" ON "User"("email");
CREATE INDEX "Game_whiteId_idx" ON "Game"("whiteId");
CREATE INDEX "Game_blackId_idx" ON "Game"("blackId");

ALTER TABLE "Game" ADD CONSTRAINT "Game_whiteId_fkey"
  FOREIGN KEY ("whiteId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Game" ADD CONSTRAINT "Game_blackId_fkey"
  FOREIGN KEY ("blackId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
```

### `20261204090000_stage5_rating`

```sql
-- User: поля рейтинга
ALTER TABLE "User" ADD COLUMN "glickoRating"     DOUBLE PRECISION NOT NULL DEFAULT 1500;
ALTER TABLE "User" ADD COLUMN "glickoRD"         DOUBLE PRECISION NOT NULL DEFAULT 350;
ALTER TABLE "User" ADD COLUMN "glickoVolatility" DOUBLE PRECISION NOT NULL DEFAULT 0.06;
ALTER TABLE "User" ADD COLUMN "ratedGamesCount"  INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "User" ADD COLUMN "currentLeague"    TEXT;
ALTER TABLE "User" ADD COLUMN "seasonId"         TEXT NOT NULL DEFAULT '';
ALTER TABLE "User" ADD COLUMN "lastRatingPeriod" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "User" ADD COLUMN "seasonReward"     JSONB;

-- Season
CREATE TABLE "Season" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "startDate" TIMESTAMP(3) NOT NULL,
    "endDate" TIMESTAMP(3) NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Season_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "Season_active_idx" ON "Season"("active");

-- RatedGame
CREATE TABLE "RatedGame" (
    "id" TEXT NOT NULL,
    "whiteId" TEXT NOT NULL,
    "blackId" TEXT NOT NULL,
    "result" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "whiteRatingBefore" DOUBLE PRECISION NOT NULL,
    "blackRatingBefore" DOUBLE PRECISION NOT NULL,
    "whiteRatingAfter"  DOUBLE PRECISION NOT NULL,
    "blackRatingAfter"  DOUBLE PRECISION NOT NULL,
    "replay" JSONB NOT NULL,
    "catalogVersion" TEXT NOT NULL,
    "seasonId" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "RatedGame_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "RatedGame_seasonId_createdAt_idx" ON "RatedGame"("seasonId", "createdAt");
CREATE INDEX "RatedGame_whiteId_createdAt_idx"  ON "RatedGame"("whiteId", "createdAt");
CREATE INDEX "RatedGame_blackId_createdAt_idx"  ON "RatedGame"("blackId", "createdAt");
CREATE INDEX "RatedGame_result_idx"             ON "RatedGame"("result");

ALTER TABLE "RatedGame" ADD CONSTRAINT "RatedGame_whiteId_fkey"
  FOREIGN KEY ("whiteId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "RatedGame" ADD CONSTRAINT "RatedGame_blackId_fkey"
  FOREIGN KEY ("blackId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
```

> Проверено на реальном Postgres-движке (PGlite, WASM-сборка Postgres):
> — чистая база: обе миграции применяются по порядку;
> — апгрейд базы с данными этапа 4: старые пользователи получают
>   `1500 / 350 / 0.06 / 0 / '' / 0`;
> — FK `RatedGame → User` отклоняет несуществующего игрока;
> — `seasonReward` пишется/читается как JSONB с кириллицей и эмодзи.
> Prisma CLI (`prisma validate/migrate`) в окружении агента недоступен
> (нет доступа к binaries.prisma.sh), поэтому SQL выверен вручную и проверен
> этим прогоном.

---

## 4. Ручная проверка рейтинга (чеклист)

**Подготовка.** Два браузера (обычный + инкогнито) → `http://localhost:5173`.
Сервер: `ADMIN_KEY=dev-admin npm run dev:server`.

1. **Меню → «Рейтинг».** В меню карточка «Рейтинг», рядом с «Игра с друзьями»;
   в шапке — лига/рейтинг с прогресс-баром и плашка сезона с датой окончания.
   У нового игрока — «Калибровка: ещё 10 партий до лиги».
2. **Поиск.** Оба браузера нажимают «Рейтинг» → «Найти партию».
   В лобби видны: 5+3, окно ±200, таймер 45 с, кнопка «Отменить поиск».
   ⏱ На 15-й секунде окно становится ±400, на 30-й — ±600 (чипы в лобби).
3. **Матч.** Через ~1–2 с оба попадают в партию. Над доской — лиги и рейтинги
   обоих игроков. Вес 36, часы 5+3 — единая среда, изменить нельзя.
4. **Сдача.** «Сдаться» → модалка «Сдача = поражение и потеря рейтинга» →
   «Подтвердить». В финальном оверлее у обоих: **+X / −X** и рейтинг до/после.
5. **Профиль.** «Профиль и история»: карточка (ник, лига, рейтинг, RD, винрейт,
   партии), SVG-график рейтинга, в истории партия с «▶ Смотреть реплей».
6. **Реплей.** Открыть реплей: 64 клетки, кнопки ⏮ ◀ ▶ ▶, «Воспроизвести»,
   скорость 0.5–4×, панель событий. Доска read-only (ходит только сервер).
7. **Лидерборд.** «Лидерборд» в меню: топ сезона, вкладка «Друзья»
   (соперники из последних партий), ваша строка видна всегда, в том числе
   вне топ-100 (залипает внизу).
8. **Реванш.** «Реванш» в финале (обе стороны) → **новая** рейтинговая партия,
   снова дельты в финале, в истории две отдельные записи.
9. **Выход из партии.** Закрыть вкладку соперника. По умолчанию грейс 60 с →
   затем `game_over: disconnect`, поражение, рейтинг списан. Для быстрой
   проверки: `RECONNECT_GRACE_MS=3000 npm run dev:server` — грейс 3 с.
10. **Штраф поиска.** Вернуться в «Рейтинг» → «Найти партию» сразу после
    поражения: «Поиск недоступен ещё N с» (2 минуты), кнопка заблокирована.
11. **Порог лиги.** Довести рейтинг через 1200 / 1400 / 1600 / 1800 / 2100 —
    лига в меню, профиле и лидерборде меняется на нужную.
12. **Сезон (админка).**
    ```bash
    # создать сезон
    curl -X POST localhost:8787/admin/season/create \
      -H 'X-Admin-Key: dev-admin' -H 'content-type: application/json' \
      -d '{"name":"Сезон 2: Весна 2026","durationDays":60}'
    # закрыть сезон: мягкий сброс + награды + следующий сезон
    curl -X POST localhost:8787/admin/season/end \
      -H 'X-Admin-Key: dev-admin' -H 'content-type: application/json' \
      -d '{"seasonId":"season-1","next":{"durationDays":60}}'
    # топ-100
    curl 'localhost:8787/admin/leaderboard?limit=100' -H 'X-Admin-Key: dev-admin'
    ```
    После закрытия: рейтинг = `rating*0.7 + 1500*0.3`, `RD ≥ 100`, в профиле —
    блок «Награда прошлого сезона», в меню — новый сезон.
    Без заголовка ключа: `401`. Если `ADMIN_KEY` не задан: `404`.
13. **Ошибки.** Второй игрок не найден за 45 с → бот уровня master,
    в лобби «Соперник: бот (калибровка)»; результат идёт в рейтинг.

**Автоматически то же самое проверяют тесты:**
`packages/server/src/rated.integration.test.ts` (10 сценариев на реальном WS),
`ratingQueue.test.ts` (окна/приоритет/бот), `season.test.ts` (сброс/награды),
`packages/app/src/rated.test.ts` (редьюсер/график/реплей),
`screens.test.ts` (SSR-рендер экранов).

---

## 5. Что важно знать

| Решение | Почему |
| --- | --- |
| Glicko-2, не ELO | маленький пул на старте: RD/волатильность дают честную сходимость |
| Калибровка 10 партий | RD не «схлопывается» за первые партии, лига скрыта |
| Сервер задаёт 5+3 и вес 36 | единая честная среда, рейтинг не зависит от настроек |
| `rated_queue` отдельно | casual и комнаты для друзей не тронуты |
| Write-behind в Postgres | игровой цикл не ждёт БД; без `DATABASE_URL` — память |
| `initialState` в реплее | без него вьюер показывал только финальную доску |
| `seasonReward` в `User` | косметика сезона переживает сброс |

Подробности — `docs/RATING.md`, решения — `docs/DECISIONS.md` (D23–D33).
