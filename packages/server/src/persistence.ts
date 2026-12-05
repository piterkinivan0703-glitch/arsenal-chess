import type { CosmeticAccount } from "@arsenal/cosmetics";
import type { ServerConfig } from "./config";
import type { SeasonInfo } from "./ratingService";

/** Данные завершённой партии для реплея (снимок с Room). */
export interface FinishedGameInfo {
  roomId: string;
  result: "white" | "black" | "draw";
  reason: string;
  catalogVersion: string | null;
  /** Все ходы партии (касты + перемещения) — детерминированный реплей. */
  replay: unknown[];
  /** Стартовая позиция (этап 5): нужна для пошагового воспроизведения. */
  initialStateJson?: string | null;
  finalStateJson: string | null;
  names: { white: string; black: string };
}

/** Рейтинговая партия для Postgres (RatedGame) — этап 5. */
export interface RatedGameSnapshot {
  id: string;
  roomId: string;
  whiteId: string;
  blackId: string;
  result: "white" | "black" | "draw";
  reason: string;
  whiteRatingBefore: number;
  blackRatingBefore: number;
  whiteRatingAfter: number;
  blackRatingAfter: number;
  /** { turns, finalState } — тот же формат, что у Game.replay. */
  replay: unknown;
  catalogVersion: string;
  seasonId: string;
  createdAt: string;
}

/** Рейтинги игрока для User (write-behind). */
export interface PlayerRatingSnapshot {
  playerId: string;
  nickname: string;
  rating: number;
  ratingDeviation: number;
  volatility: number;
  ratedGamesCount: number;
  currentLeague: string | null;
  seasonId: string;
  lastRatingPeriod: number;
  /** Награда за сезонный сброс: { seasonId, league, title, banner, rating }. */
  seasonReward?: unknown;
}

export interface Persistence {
  enabled: boolean;
  /** Никогда не бросает и не блокирует игровой цикл: fire-and-forget. */
  recordGame(info: FinishedGameInfo): void;
  /** Записать рейтинговую партию (RatedGame). Fire-and-forget. */
  recordRatedGame(snapshot: RatedGameSnapshot): void;
  /** Записать рейтинг игрока (User). Fire-and-forget. */
  savePlayerRating(snapshot: PlayerRatingSnapshot): void;
  /** Записать сезон (Season). Fire-and-forget. */
  saveSeason(season: SeasonInfo): void;
  /** Этап 6: сохранить золото, покупки и экипировку (User + UserCosmetic). */
  saveCosmetics(account: CosmeticAccount): void;
  /** Этап 6: удалить User и все связанные данные (право на забвение). */
  deletePlayerData(playerId: string): void;
  close(): Promise<void>;
}

const noopPersistence: Persistence = {
  enabled: false,
  recordGame: () => {},
  recordRatedGame: () => {},
  savePlayerRating: () => {},
  saveSeason: () => {},
  saveCosmetics: () => {},
  deletePlayerData: () => {},
  close: async () => {},
};

/**
 * Postgres через Prisma — пользователи, завершённые партии (реплеи), сезоны
 * и рейтинговые партии (этап 5).
 *
 * Требования этапа:
 * - Не блокировать сервер на БД во время хода: запись происходит только при
 *   game_over, асинхронно, ошибки гасятся (партия в памяти живёт дальше).
 * - Движок не зависит от БД: слой полностью опционален. Без DATABASE_URL (или
 *   без сгенерированного @prisma/client) включается no-op.
 *
 * @prisma/client подключается динамически по недетерминированному строковому
 * спецификатору, поэтому пакет не обязателен для компиляции и тестов.
 */
export function createPersistence(
  config: ServerConfig,
  log: (line: string) => void = () => {},
): Persistence {
  if (!config.databaseUrl) return noopPersistence;

  interface PrismaLike {
    $connect(): Promise<void>;
    $disconnect(): Promise<void>;
    user: {
      upsert(args: unknown): Promise<unknown>;
      updateMany(args: unknown): Promise<unknown>;
      deleteMany(args: unknown): Promise<unknown>;
    };
    game: {
      create(args: unknown): Promise<unknown>;
      deleteMany(args: unknown): Promise<unknown>;
    };
    ratedGame: {
      create(args: unknown): Promise<unknown>;
      deleteMany(args: unknown): Promise<unknown>;
    };
    season: {
      upsert(args: unknown): Promise<unknown>;
    };
    userCosmetic: {
      upsert(args: unknown): Promise<unknown>;
      updateMany(args: unknown): Promise<unknown>;
      deleteMany(args: unknown): Promise<unknown>;
    };
  }

  let client: PrismaLike | null = null;
  let initFailed = false;
  let warned = false;

  const warnOnce = (e: unknown): void => {
    if (warned) return;
    warned = true;
    log(`[persistence] отключена: ${e instanceof Error ? e.message : String(e)}`);
  };

  /** Детерминированный «анонимный» id по нику: один и тот же ник — один User. */
  const anonUserId = (name: string): string => {
    let h = 0x811c9dc5;
    for (let i = 0; i < name.length; i++) {
      h ^= name.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    return `anon_${(h >>> 0).toString(16).padStart(8, "0")}`;
  };

  /** Общая инициализация клиента; один раз, с гашением ошибок. */
  const ensureClient = async (): Promise<PrismaLike> => {
    if (client) return client;
    // Недетерминированный спецификатор: нет compile-time зависимости.
    const specifier = ["@prisma", "client"].join("/");
    const mod = (await import(specifier)) as { PrismaClient?: new () => PrismaLike };
    if (!mod.PrismaClient) {
      throw new Error("@prisma/client не инициализирован (нужен prisma generate)");
    }
    client = new mod.PrismaClient();
    await client.$connect();
    return client;
  };

  const run = (task: (db: PrismaLike) => Promise<void>, label: string): void => {
    if (initFailed) return;
    void (async () => {
      try {
        const db = await ensureClient();
        await task(db);
        if (label) log(label);
      } catch (e) {
        initFailed = true;
        client = null;
        warnOnce(e);
      }
    })();
  };

  return {
    enabled: true,
    recordGame(info: FinishedGameInfo): void {
      run(async (db) => {
        const whiteId = anonUserId(info.names.white);
        const blackId = anonUserId(info.names.black);
        await db.user.upsert({
          create: { id: whiteId, nickname: info.names.white },
          update: { nickname: info.names.white },
          where: { id: whiteId },
        });
        await db.user.upsert({
          create: { id: blackId, nickname: info.names.black },
          update: { nickname: info.names.black },
          where: { id: blackId },
        });
        await db.game.create({
          data: {
            id: `${info.roomId}_${Date.now()}`,
            whiteId,
            blackId,
            result: info.result,
            reason: info.reason,
            replay: {
              turns: info.replay,
              initialState: info.initialStateJson ?? null,
              finalState: info.finalStateJson,
            },
            catalogVersion: info.catalogVersion ?? "unknown",
          },
        });
      }, `[persistence] партия ${info.roomId} сохранена (${info.reason})`);
    },
    recordRatedGame(snapshot: RatedGameSnapshot): void {
      run(async (db) => {
        // Игроки должны существовать: upsert по стабильному playerId.
        for (const [id, nickname] of [
          [snapshot.whiteId, ""],
          [snapshot.blackId, ""],
        ] as const) {
          await db.user.upsert({
            create: { id, nickname: nickname || "Игрок" },
            update: {},
            where: { id },
          });
        }
        await db.ratedGame.create({
          data: {
            id: snapshot.id,
            whiteId: snapshot.whiteId,
            blackId: snapshot.blackId,
            result: snapshot.result,
            reason: snapshot.reason,
            whiteRatingBefore: snapshot.whiteRatingBefore,
            blackRatingBefore: snapshot.blackRatingBefore,
            whiteRatingAfter: snapshot.whiteRatingAfter,
            blackRatingAfter: snapshot.blackRatingAfter,
            replay: snapshot.replay,
            catalogVersion: snapshot.catalogVersion,
            seasonId: snapshot.seasonId,
            createdAt: new Date(snapshot.createdAt),
          },
        });
      }, `[persistence] рейтинговая партия ${snapshot.roomId} сохранена (${snapshot.reason})`);
    },
    savePlayerRating(snapshot: PlayerRatingSnapshot): void {
      run(async (db) => {
        const data = {
          nickname: snapshot.nickname,
          glickoRating: snapshot.rating,
          glickoRD: snapshot.ratingDeviation,
          glickoVolatility: snapshot.volatility,
          ratedGamesCount: snapshot.ratedGamesCount,
          currentLeague: snapshot.currentLeague,
          seasonId: snapshot.seasonId,
          lastRatingPeriod: snapshot.lastRatingPeriod,
          ...(snapshot.seasonReward !== undefined ? { seasonReward: snapshot.seasonReward } : {}),
        };
        await db.user.upsert({
          create: { id: snapshot.playerId, ...data },
          update: data,
          where: { id: snapshot.playerId },
        });
      }, "");
    },
    saveSeason(season: SeasonInfo): void {
      run(async (db) => {
        await db.season.upsert({
          create: {
            id: season.id,
            name: season.name,
            startDate: new Date(season.startDate),
            endDate: new Date(season.endDate),
            active: season.active,
          },
          update: {
            name: season.name,
            startDate: new Date(season.startDate),
            endDate: new Date(season.endDate),
            active: season.active,
          },
          where: { id: season.id },
        });
      }, `[persistence] сезон ${season.id} сохранён (active=${season.active})`);
    },
    saveCosmetics(account: CosmeticAccount): void {
      run(async (db) => {
        const data = {
          gold: account.gold,
          lastDailyBonus: account.lastDailyBonus
            ? new Date(`${account.lastDailyBonus}T00:00:00.000Z`)
            : null,
        };
        await db.user.upsert({
          create: { id: account.playerId, nickname: "Игрок", ...data },
          update: data,
          where: { id: account.playerId },
        });
        // Сначала снимаем экипировку, затем выставляем актуальную.
        await db.userCosmetic.updateMany({
          where: { userId: account.playerId },
          data: { equipped: false },
        });
        const equippedIds = new Set(
          Object.values(account.equipped).filter((id): id is string => typeof id === "string"),
        );
        for (const itemId of account.owned) {
          await db.userCosmetic.upsert({
            where: { userId_itemId: { userId: account.playerId, itemId } },
            create: { userId: account.playerId, itemId, equipped: equippedIds.has(itemId) },
            update: { equipped: equippedIds.has(itemId) },
          });
        }
        await db.userCosmetic.deleteMany({
          where: {
            userId: account.playerId,
            itemId: { notIn: account.owned.length > 0 ? account.owned : ["__none__"] },
          },
        });
      }, `[persistence] косметика ${account.playerId} сохранена (${account.owned.length} предметов)`);
    },
    deletePlayerData(playerId: string): void {
      run(async (db) => {
        // Сначала зависимые записи (FK Restrict в схеме), затем сам User.
        // UserCosmetic удаляется каскадом, но дублируем явно — миграции старых БД.
        await db.ratedGame.deleteMany({
          where: { OR: [{ whiteId: playerId }, { blackId: playerId }] },
        });
        await db.game.deleteMany({
          where: { OR: [{ whiteId: playerId }, { blackId: playerId }] },
        });
        await db.userCosmetic.deleteMany({ where: { userId: playerId } });
        await db.user.deleteMany({ where: { id: playerId } });
      }, `[persistence] аккаунт ${playerId} удалён (User + партии + косметика)`);
    },
    async close(): Promise<void> {
      try {
        await client?.$disconnect();
      } catch {
        // Игнорируем: закрытие не должно ронять процесс.
      }
      client = null;
    },
  };
}
