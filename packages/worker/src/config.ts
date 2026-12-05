import type { Env } from "./env";

/** Контроль времени: базовое время на партию (сек) + инкремент после хода (сек). */
export interface TimeControl {
  baseSec: number;
  incSec: number;
}

/** Пресеты времени для лобби и матчмейкинга. */
export const TIME_CONTROLS: TimeControl[] = [
  { baseSec: 180, incSec: 2 },
  { baseSec: 300, incSec: 0 },
  { baseSec: 600, incSec: 5 },
  { baseSec: 900, incSec: 10 },
];

export const DEFAULT_TIME_CONTROL: TimeControl = { baseSec: 300, incSec: 0 };

/**
 * Дефолтный dev-секрет (только если JWT_SECRET не задан в env).
 * Единый для всех DO-инстансов в dev/test; на проде задаётся через
 * `wrangler secret put JWT_SECRET`.
 */
export const DEV_JWT_SECRET = "arsenal-dev-secret-change-in-prod";

export interface WorkerConfig {
  /** Секрет HMAC для токенов реконнекта (JWT_SECRET). */
  jwtSecret: string;
  /** Разрешённые Origin через запятую; null — принимать любые (разработка). */
  allowedOrigins: string[] | null;
  /** Срок вслепую на выбор армии: 60 секунд. */
  armyPhaseMs: number;
  /** Грейс реконнекта после обрыва: 60 секунд, затем тех. поражение. */
  graceMs: number;
  /** Период рассылки clock_sync: 5 секунд + после каждого хода. */
  clockSyncMs: number;
  /** Таймаут поиска в очереди casual: 45 секунд, затем бот. */
  matchTimeoutMs: number;
  /** Время жизни комнаты после завершения/опустения. */
  roomTtlMs: number;
  /** Лимит веса армии по умолчанию (ползунок конструктора: 24/36/50). */
  defaultWeightLimit: number;
  /** Ключ админ-API (ADMIN_KEY). null — админка отключена (404). */
  adminKey: string | null;
  /** Таймаут поиска рейтинговой партии до фолбэка на бота, мс (45 с). */
  ratedMatchTimeoutMs: number;
  /** Автоматический переход сезона по истечении endDate. */
  seasonAutoRollover: boolean;
}

export function defaultConfig(): WorkerConfig {
  return {
    jwtSecret: DEV_JWT_SECRET,
    allowedOrigins: null,
    armyPhaseMs: 60_000,
    graceMs: 60_000,
    clockSyncMs: 5_000,
    matchTimeoutMs: 45_000,
    roomTtlMs: 10 * 60_000,
    defaultWeightLimit: 24,
    adminKey: null,
    ratedMatchTimeoutMs: 45_000,
    seasonAutoRollover: true,
  };
}

function parseIntEnv(value: string | undefined, fallback: number, min: number, max: number): number {
  if (value === undefined || value.trim() === "") return fallback;
  const n = Number.parseInt(value, 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

export function parseEnv(env: Partial<Env>, base: WorkerConfig = defaultConfig()): WorkerConfig {
  const originsRaw = env.ALLOWED_ORIGINS;
  const allowedOrigins =
    originsRaw === undefined || originsRaw.trim() === ""
      ? null
      : originsRaw
          .split(",")
          .map((s) => s.trim())
          .filter((s) => s.length > 0);
  return {
    ...base,
    jwtSecret:
      env.JWT_SECRET && env.JWT_SECRET.trim() !== "" ? env.JWT_SECRET.trim() : base.jwtSecret,
    allowedOrigins,
    adminKey: env.ADMIN_KEY && env.ADMIN_KEY.trim() !== "" ? env.ADMIN_KEY.trim() : null,
    armyPhaseMs: parseIntEnv(env.ARMY_PHASE_MS, base.armyPhaseMs, 10, 600_000),
    matchTimeoutMs: parseIntEnv(env.MATCH_TIMEOUT_MS, base.matchTimeoutMs, 10, 600_000),
    clockSyncMs: parseIntEnv(env.CLOCK_SYNC_MS, base.clockSyncMs, 10, 600_000),
    roomTtlMs: parseIntEnv(env.ROOM_TTL_MS, base.roomTtlMs, 10, 3_600_000),
    ratedMatchTimeoutMs: parseIntEnv(
      env.RATED_MATCH_TIMEOUT_MS,
      base.ratedMatchTimeoutMs,
      10,
      600_000,
    ),
    graceMs: parseIntEnv(env.RECONNECT_GRACE_MS, base.graceMs, 0, 3_600_000),
    seasonAutoRollover:
      env.SEASON_AUTO_ROLLOVER === undefined
        ? base.seasonAutoRollover
        : !["0", "false", "no", "off"].includes(env.SEASON_AUTO_ROLLOVER.trim().toLowerCase()),
  };
}

/** Нормализация control времени из сообщения клиента (защита от мусора). */
export function normalizeTimeControl(input: unknown): TimeControl {
  const obj =
    typeof input === "object" && input !== null ? (input as Record<string, unknown>) : {};
  const baseSec =
    typeof obj.baseSec === "number" && Number.isInteger(obj.baseSec)
      ? Math.min(7200, Math.max(1, obj.baseSec))
      : DEFAULT_TIME_CONTROL.baseSec;
  const incSec =
    typeof obj.incSec === "number" && Number.isInteger(obj.incSec)
      ? Math.min(120, Math.max(0, obj.incSec))
      : DEFAULT_TIME_CONTROL.incSec;
  return { baseSec, incSec };
}

/** Лимит веса армии: целое 16..50 (ползунки конструктора 24/36/50). */
export function clampWeightLimit(input: unknown, fallback: number): number {
  if (typeof input === "number" && Number.isInteger(input)) {
    return Math.min(50, Math.max(16, input));
  }
  return Math.min(50, Math.max(16, fallback));
}
