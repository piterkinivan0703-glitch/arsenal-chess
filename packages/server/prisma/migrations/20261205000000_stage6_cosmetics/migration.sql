-- Миграция этапа 6: косметический магазин (без pay-to-win).
-- Сгенерирована вручную по Prisma-схеме (schema.prisma), как и миграции
-- этапов 4–5: окружение без binaries.prisma.sh не может запустить schema-engine.
-- SQL выверен по документированным правилам Prisma для Postgres:
-- @default(cuid()) — значение генерирует клиент (в SQL колонка обязательная),
-- @default(100) → DEFAULT 100, @@unique → UNIQUE INDEX, onDelete: Cascade → CASCADE.

-- ——— User: золото и ежедневный бонус ———
ALTER TABLE "User" ADD COLUMN "gold" INTEGER NOT NULL DEFAULT 100;
ALTER TABLE "User" ADD COLUMN "lastDailyBonus" TIMESTAMP(3);

-- ——— CosmeticItem: статичный каталог ———
CREATE TABLE "CosmeticItem" (
    "id" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "price" INTEGER NOT NULL,
    "rarity" TEXT NOT NULL,

    CONSTRAINT "CosmeticItem_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "CosmeticItem_type_idx" ON "CosmeticItem"("type");

-- ——— UserCosmetic: купленное и экипированное ———
CREATE TABLE "UserCosmetic" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "equipped" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "UserCosmetic_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "UserCosmetic_userId_itemId_key" ON "UserCosmetic"("userId", "itemId");
CREATE INDEX "UserCosmetic_userId_idx" ON "UserCosmetic"("userId");
CREATE INDEX "UserCosmetic_itemId_idx" ON "UserCosmetic"("itemId");

ALTER TABLE "UserCosmetic" ADD CONSTRAINT "UserCosmetic_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "UserCosmetic" ADD CONSTRAINT "UserCosmetic_itemId_fkey"
    FOREIGN KEY ("itemId") REFERENCES "CosmeticItem"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ——— Сиды каталога (цены 50..300 золота, earn-only) ———
INSERT INTO "CosmeticItem" ("id", "type", "name", "price", "rarity") VALUES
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
    ('emoji-gold',       'emoji_pack',     'Золотые эмодзи',     180,  'epic')
ON CONFLICT ("id") DO NOTHING;
