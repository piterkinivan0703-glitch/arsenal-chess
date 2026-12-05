# Рейтинг «Арсенала» (Этап 5)

Рейтинг — отдельный режим, параллельный casual. Ни движок, ни каталог, ни
существующие протокол/комнаты/casual-матчмейкинг не изменены: этап только
добавляет изолированные сущности.

## 1. Пакет `@arsenal/rating` — Glicko-2

Почему Glicko-2, а не ELO: пул игроков на старте маленький, а Glicko-2
учитывает уверенность (RD) и волатильность, поэтому сходится за десяток партий
и не «замораживает» рейтинг новичков.

| Параметр | Значение |
| --- | --- |
| Стартовый рейтинг | 1500 |
| Стартовое RD | 350 |
| Волатильность | 0.06 |
| τ (tau) | 0.5 |
| ε (epsilon) | 1e-6 |
| Калибровка | первые 10 рейтинговых партий |

Калибровка: пока `ratedGamesCount < 10`, за партию RD уменьшается не более
чем на 12% и не опускается ниже 100. После 10 партий действует канонический
Glicko-2, и RD продолжает сходиться плавно (к 40-й партии изменение < 1).
Лига во время калибровки не показывается — вместо неё «Калибровка».

### Публичный API

```ts
import {
  newPlayer, updateRatings, updateRatingsPair, Glicko2Player,
  ratingToLeague, leagueProgress, playerLeague,
  startRatingPeriod, softResetRating, softResetAll,
} from "@arsenal/rating";

newPlayer();                                    // { rating: 1500, ratingDeviation: 350, … }
updateRatings([white, black], 1);               // 1 — победа белых, 0.5 — ничья, 0 — чёрные
updateRatingsPair([white, black], 0.5);         // + дельты whiteUpdate/blackUpdate для UI
startRatingPeriod(players, period?);            // массовый пересчёт RD «молчунов»
softResetRating(player, newPeriod);             // rating*0.7 + 1500*0.3; RD = max(RD, 100)
ratingToLeague(1500);                           // "gold"
leagueProgress(1500, 10);                       // { league, nextLeague, progress, toNext }
```

`updateRatings` не мутирует вход: возвращает двух новых игроков. Исход задаётся
с точки зрения белых. Класс `Glicko2Player` — иммутабельная обёртка с
`playPair`, `toJSON`, `calibrating`, `league`.

### Лиги

| Лига | Рейтинг | Иконка |
| --- | --- | --- |
| Бронза | < 1200 | ● |
| Серебро | 1200 – 1399.99 | ◆ |
| Золото | 1400 – 1599.99 | ✦ |
| Платина | 1600 – 1799.99 | ✧ |
| Алмаз | 1800 – 2099.99 | ◈ |
| Мастер | 2100+ | ✳ |

Границы включительно-нижние: 1200 → Серебро, 1400 → Золото, 2100 → Мастер.

## 2. Сервер

### Единая честная среда

В рейтинге только один лимит и одни часы: **вес 36, 5+3**. Клиент их не
передаёт — сервер проставляет сам. Армии в rated-партии — серверные пресеты
«Классика»: конструктор остаётся в casual, рейтинг не зависит от выбора фигур.

### Очередь `rated_queue`

Отдельная очередь (не смешивается с casual):

- окно поиска: 0–15 с — **±200**, 15–30 с — **±400**, 30–45 с — **±600**;
- внутри окна приоритет — **наименьшая разница RD** (при равенстве — разница
  рейтинга);
- на 45-й секунде — фолбэк на **бота уровня master** (UI помечает
  «Соперник: бот (калибровка)»);
- штраф поиска **2 минуты** после выхода из партии сдачей/дисконнектом;
  во время штрафа `queue_join` возвращает `status: "blocked"`.

### После партии

Сервер считает Glicko-2 обоих игроков, обновляет `User` (rating/RD/volatility/
ratedGamesCount/currentLeague/seasonId/lastRatingPeriod) и пишет `RatedGame`
(рейтинги до/после, replay, catalogVersion). Запись в БД — write-behind:
игровой цикл не ждёт Postgres. Каждому игроку в `game_over` уходит его
собственная дельта и дельта соперника:

```json
{ "type": "game_over", "reason": "resignation", "winner": "black",
  "rating": { "before": 1500, "after": 1337.7, "delta": -162.3, "newLeague": null },
  "ratings": { "white": {…}, "black": {…} }, "searchPenaltyMs": 120000 }
```

### Выход из партии

- явная сдача (`resign`) = поражение + штраф поиска 2 минуты;
- закрытие вкладки: грейс 60 секунд на реконнект, затем `disconnect` =
  поражение + штраф поиска 2 минуты;
- реванш (`rematch_request` обоих) = **новая** рейтинговая партия.

### Сезоны

- сезон живёт **2 месяца**; переход — автоматический (проверка `endDate` раз
  в минуту) или вручную админ-командой;
- мягкий сброс: `rating = rating*0.7 + 1500*0.3`, `RD = max(RD, 100)`;
- награда за лигу пишется в `User.seasonReward` (JSON: seasonId, league, title,
  banner, rating);
- `startRatingPeriod` поднимает RD тем, кто не играл в прошлом периоде.

### Админ-команды (`ADMIN_KEY`)

Заголовок `X-Admin-Key: <ADMIN_KEY>` или `Authorization: Bearer <ADMIN_KEY>`.
Без `ADMIN_KEY` в окружении админ-API отвечает 404.

```bash
# создать сезон
curl -X POST http://localhost:8787/admin/season/create \
  -H "X-Admin-Key: $ADMIN_KEY" -H 'content-type: application/json' \
  -d '{"name":"Сезон 2: Весна 2026","durationDays":60}'

# завершить сезон: сброс рейтингов, награды, открытие следующего
curl -X POST http://localhost:8787/admin/season/end \
  -H "X-Admin-Key: $ADMIN_KEY" -H 'content-type: application/json' \
  -d '{"seasonId":"season-1","next":{"name":"Сезон 2","durationDays":60}}'

# топ-100 (можно указать сезон и limit)
curl "http://localhost:8787/admin/leaderboard?seasonId=season-1&limit=100" \
  -H "X-Admin-Key: $ADMIN_KEY"

# список сезонов; массовый пересчёт RD
curl http://localhost:8787/admin/seasons -H "X-Admin-Key: $ADMIN_KEY"
curl -X POST http://localhost:8787/admin/rating/period -H "X-Admin-Key: $ADMIN_KEY" -d '{}'
```

### Переменные окружения (дополнение к этапу 4)

| Переменная | По умолчанию | Смысл |
| --- | --- | --- |
| `ADMIN_KEY` | — (админка выключена) | ключ админ-API |
| `SEASON_AUTO_ROLLOVER` | `1` | авто-переход сезона по `endDate` |
| `RATED_MATCH_TIMEOUT_MS` | `45000` | таймаут поиска до бота |

## 3. Приложение

Новые экраны (все — поверх существующего UI, стили аддитивные):

- **Menu** — карточка «Рейтинг», лига/рейтинг и прогресс-бар до следующей
  лиги, ссылки «Профиль» и «Лидерборд», плашка сезона (`SeasonBanner`).
- **RatedLobby** — таймер, кнопка отмены, индикатор окна ±200 → ±400 → ±600,
  ник, отсчёт штрафа поиска, пометка «Соперник: бот (калибровка)».
- **Profile** — карточка игрока (ник, лига/иконка/цвет, рейтинг, RD, винрейт,
  партии), SVG-график рейтинга (без библиотек), история 20 партий с
  «+12 / −8» и кнопкой «Смотреть реплей».
- **Leaderboard** — топ-100 сезона, вкладка «Друзья» (пока — соперники из
  последних партий), строка текущего игрока всегда видна.
- **ReplayViewer** — read-only доска, назад/вперёд/автовоспроизведение,
  скорость, кликабельная панель событий. Позиции пересобираются движком из
  `initialState` + `turns`; у старых записей без стартовой позиции
  показывается финальная доска и список ходов.
- **Game/OnlineGame** — лиги обоих игроков над доской, дельты рейтинга в
  финальном оверлее, «Сдаться» только через подтверждение
  «Сдача = поражение и потеря рейтинга».

Идентичность игрока — `playerId` в `localStorage` (`arsenal.playerId`),
ник — `arsenal.nickname`.

## 4. База данных

```bash
# применить миграцию этапа 5
npm run prisma:migrate -w @arsenal/server   # dev: prisma migrate dev
npm run prisma:deploy  -w @arsenal/server   # prod: prisma migrate deploy
npm run prisma:generate -w @arsenal/server  # клиент
```

Миграции (по порядку):

1. `packages/server/prisma/migrations/20261101000000_stage4_base/migration.sql` —
   базовая схема этапа 4: `User`, `Game`. В этапе 4 миграций в репозитории не
   было (таблицы создавал `prisma db push`), а миграция этапа 5 дописывает
   колонки в `User`, поэтому на чистой базе она без базы упала бы.
2. `packages/server/prisma/migrations/20261204090000_stage5_rating/migration.sql` —
   рейтинг: поля `glickoRating/glickoRD/glickoVolatility/ratedGamesCount/
   currentLeague/seasonId/lastRatingPeriod/seasonReward`, таблицы `Season` и
   `RatedGame` с индексами и FK.

Обе миграции прогнаны на реальном Postgres-движке (PGlite): чистая установка,
апгрейд базы с данными этапа 4 (старые строки получают дефолты 1500/350/0.06),
каскад FK `RatedGame → User`, JSONB-награда сезона.
