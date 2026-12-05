-- D1 (SQLite) миграция «Арсенала» (Этап 7: перенос схемы Prisma Postgres на Cloudflare D1).
-- Таблицы: User, Game, Season, RatedGame, CosmeticItem, UserCosmetic.

CREATE TABLE IF NOT EXISTS "User" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "email" TEXT,
    "nickname" TEXT NOT NULL,
    "createdAt" TEXT NOT NULL DEFAULT (datetime('now')),
    "glickoRating" REAL NOT NULL DEFAULT 1500,
    "glickoRD" REAL NOT NULL DEFAULT 350,
    "glickoVolatility" REAL NOT NULL DEFAULT 0.06,
    "ratedGamesCount" INTEGER NOT NULL DEFAULT 0,
    "currentLeague" TEXT,
    "seasonId" TEXT NOT NULL DEFAULT '',
    "lastRatingPeriod" INTEGER NOT NULL DEFAULT 0,
    "seasonReward" TEXT,
    "gold" INTEGER NOT NULL DEFAULT 100,
    "lastDailyBonus" TEXT
);

CREATE UNIQUE INDEX IF NOT EXISTS "User_email_key" ON "User"("email");

CREATE TABLE IF NOT EXISTS "Game" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "whiteId" TEXT NOT NULL,
    "blackId" TEXT NOT NULL,
    "result" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "replay" TEXT NOT NULL,
    "catalogVersion" TEXT NOT NULL,
    "createdAt" TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY ("whiteId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    FOREIGN KEY ("blackId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "Game_whiteId_idx" ON "Game"("whiteId");
CREATE INDEX IF NOT EXISTS "Game_blackId_idx" ON "Game"("blackId");

CREATE TABLE IF NOT EXISTS "Season" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "startDate" TEXT NOT NULL,
    "endDate" TEXT NOT NULL,
    "active" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS "Season_active_idx" ON "Season"("active");

CREATE TABLE IF NOT EXISTS "RatedGame" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "whiteId" TEXT NOT NULL,
    "blackId" TEXT NOT NULL,
    "result" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "whiteRatingBefore" REAL NOT NULL,
    "blackRatingBefore" REAL NOT NULL,
    "whiteRatingAfter" REAL NOT NULL,
    "blackRatingAfter" REAL NOT NULL,
    "replay" TEXT NOT NULL,
    "catalogVersion" TEXT NOT NULL,
    "seasonId" TEXT NOT NULL DEFAULT '',
    "createdAt" TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY ("whiteId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    FOREIGN KEY ("blackId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "RatedGame_seasonId_createdAt_idx" ON "RatedGame"("seasonId", "createdAt");
CREATE INDEX IF NOT EXISTS "RatedGame_result_idx" ON "RatedGame"("result");
CREATE INDEX IF NOT EXISTS "RatedGame_whiteId_createdAt_idx" ON "RatedGame"("whiteId", "createdAt");
CREATE INDEX IF NOT EXISTS "RatedGame_blackId_createdAt_idx" ON "RatedGame"("blackId", "createdAt");

CREATE TABLE IF NOT EXISTS "CosmeticItem" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "type" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "price" INTEGER NOT NULL,
    "rarity" TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS "CosmeticItem_type_idx" ON "CosmeticItem"("type");

CREATE TABLE IF NOT EXISTS "UserCosmetic" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "equipped" INTEGER NOT NULL DEFAULT 0,
    FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    FOREIGN KEY ("itemId") REFERENCES "CosmeticItem"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "UserCosmetic_userId_itemId_key" ON "UserCosmetic"("userId", "itemId");
CREATE INDEX IF NOT EXISTS "UserCosmetic_userId_idx" ON "UserCosmetic"("userId");
CREATE INDEX IF NOT EXISTS "UserCosmetic_itemId_idx" ON "UserCosmetic"("itemId");

-- Сиды статичного каталога косметики (цены 50..300 золота, earn-only)
INSERT OR IGNORE INTO "CosmeticItem" ("id", "type", "name", "price", "rarity") VALUES
    ('board-graphite',   'board_skin',     'Графит',              50,  'common'),
    ('board-marble',     'board_skin',     'Мрамор',             150,  'rare'),
    ('board-neon',       'board_skin',     'Неон',               300,  'epic'),
    ('figures-classic',  'figure_skin',    'Классические фигуры', 50,  'common'),
    ('figures-neon',     'figure_skin',    'Неоновые фигуры',    200,  'rare'),
    ('effect-particles', 'capture_effect', 'Частицы',             50,  'common'),
    ('effect-flash',     'capture_effect', 'Вспышка',            120,  'rare'),
    ('effect-wave',      'capture_effect', 'Волна',              250,  'epic'),
    ('emoji-classic',    'emoji_pack',     'Классические эмодзи', 50,  'common'),
    ('emoji-war',        'emoji_pack',     'Боевые эмодзи',      100,  'rare'),
    ('emoji-gold',       'emoji_pack',     'Золотые эмодзи',     180,  'epic');
