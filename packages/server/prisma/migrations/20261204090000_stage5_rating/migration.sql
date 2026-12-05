-- Миграция этапа 5: рейтинг Glicko-2, сезоны, рейтинговые партии.
-- Сгенерирована вручную по Prisma-схеме (schema.prisma) — эквивалент
-- `prisma migrate diff --from-migrations --to-schema-datamodel --script`:
-- окружение агента без доступа к binaries.prisma.sh не может скачать
-- schema-engine, поэтому SQL выверен по документированным правилам Prisma
-- (Postgres): scalar list @default, Json?, индексы @@index, FK с каскадом по
-- умолчанию (Restrict) и ON DELETE/UPDATE CASCADE для обязательных связей.

-- ——— User: поля рейтинга ———
ALTER TABLE "User" ADD COLUMN     "glickoRating" DOUBLE PRECISION NOT NULL DEFAULT 1500;
ALTER TABLE "User" ADD COLUMN     "glickoRD" DOUBLE PRECISION NOT NULL DEFAULT 350;
ALTER TABLE "User" ADD COLUMN     "glickoVolatility" DOUBLE PRECISION NOT NULL DEFAULT 0.06;
ALTER TABLE "User" ADD COLUMN     "ratedGamesCount" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "User" ADD COLUMN     "currentLeague" TEXT;
ALTER TABLE "User" ADD COLUMN     "seasonId" TEXT NOT NULL DEFAULT '';
ALTER TABLE "User" ADD COLUMN     "lastRatingPeriod" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "User" ADD COLUMN     "seasonReward" JSONB;

-- ——— Season ———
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

-- ——— RatedGame ———
CREATE TABLE "RatedGame" (
    "id" TEXT NOT NULL,
    "whiteId" TEXT NOT NULL,
    "blackId" TEXT NOT NULL,
    "result" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "whiteRatingBefore" DOUBLE PRECISION NOT NULL,
    "blackRatingBefore" DOUBLE PRECISION NOT NULL,
    "whiteRatingAfter" DOUBLE PRECISION NOT NULL,
    "blackRatingAfter" DOUBLE PRECISION NOT NULL,
    "replay" JSONB NOT NULL,
    "catalogVersion" TEXT NOT NULL,
    "seasonId" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RatedGame_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "RatedGame_seasonId_createdAt_idx" ON "RatedGame"("seasonId", "createdAt");
CREATE INDEX "RatedGame_result_idx" ON "RatedGame"("result");
CREATE INDEX "RatedGame_whiteId_createdAt_idx" ON "RatedGame"("whiteId", "createdAt");
CREATE INDEX "RatedGame_blackId_createdAt_idx" ON "RatedGame"("blackId", "createdAt");

ALTER TABLE "RatedGame" ADD CONSTRAINT "RatedGame_whiteId_fkey" FOREIGN KEY ("whiteId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "RatedGame" ADD CONSTRAINT "RatedGame_blackId_fkey" FOREIGN KEY ("blackId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
