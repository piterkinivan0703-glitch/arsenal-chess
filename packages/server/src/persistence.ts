import type { ServerConfig } from "./config";

/** Данные завершённой партии для реплея (снимок с Room). */
export interface FinishedGameInfo {
  roomId: string;
  result: "white" | "black" | "draw";
  reason: string;
  catalogVersion: string | null;
  /** Все ходы партии (касты + перемещения) — детерминированный реплей. */
  replay: unknown[];
  finalStateJson: string | null;
  names: { white: string; black: string };
}

export interface Persistence {
  enabled: boolean;
  /** Никогда не бросает и не блокирует игровой цикл: fire-and-forget. */
  recordGame(info: FinishedGameInfo): void;
  close(): Promise<void>;
}

const noopPersistence: Persistence = {
  enabled: false,
  recordGame: () => {},
  close: async () => {},
};

/**
 * Postgres через Prisma — ТОЛЬКО пользователи и завершённые партии (реплеи).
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
    };
    game: {
      create(args: unknown): Promise<unknown>;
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

  return {
    enabled: true,
    recordGame(info: FinishedGameInfo): void {
      if (initFailed) return;
      void (async () => {
        try {
          if (!client) {
            // Недетерминированный спецификатор: нет compile-time зависимости.
            const specifier = ["@prisma", "client"].join("/");
            const mod = (await import(specifier)) as { PrismaClient?: new () => PrismaLike };
            if (!mod.PrismaClient) throw new Error("@prisma/client не инициализирован (нужен prisma generate)");
            client = new mod.PrismaClient();
            await client.$connect();
          }
          const whiteId = anonUserId(info.names.white);
          const blackId = anonUserId(info.names.black);
          await client.user.upsert({
            create: { id: whiteId, nickname: info.names.white },
            update: { nickname: info.names.white },
            where: { id: whiteId },
          });
          await client.user.upsert({
            create: { id: blackId, nickname: info.names.black },
            update: { nickname: info.names.black },
            where: { id: blackId },
          });
          await client.game.create({
            data: {
              id: `${info.roomId}_${Date.now()}`,
              whiteId,
              blackId,
              result: info.result,
              reason: info.reason,
              replay: {
                turns: info.replay,
                finalState: info.finalStateJson,
              },
              catalogVersion: info.catalogVersion ?? "unknown",
            },
          });
          log(`[persistence] партия ${info.roomId} сохранена (${info.reason})`);
        } catch (e) {
          initFailed = true;
          client = null;
          warnOnce(e);
        }
      })();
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