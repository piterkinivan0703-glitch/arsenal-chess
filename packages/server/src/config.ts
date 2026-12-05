import { randomBytes } from "node:crypto";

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

export interface ServerConfig {
  port: number;
  host: string;
  /** Секрет HMAC для токенов реконнекта (JWT_SECRET). */
  jwtSecret: string;
  /** Разрешённые Origin через запятую; null — принимать любые (разработка). */
  allowedOrigins: string[] | null;
  /** Срок вслепую на выбор армии (сценарий 2): 60 секунд. */
  armyPhaseMs: number;
  /** Грейс реконнекта после обрыва (сценарий 5): 60 секунд, затем тех. поражение. */
  graceMs: number;
  /** Период «тика» сервера: часы, дедлайны армии, TTL комнат. */
  tickMs: number;
  /** Период рассылки clock_sync (сценарий 5): 5 секунд + после каждого хода. */
  clockSyncMs: number;
  /** Период проверки живости соединений. */
  heartbeatMs: number;
  /** Нет активности от клиента дольше этого — соединение считается мёртвым. */
  heartbeatTimeoutMs: number;
  /** Таймаут поиска в очереди casual: 45 секунд, затем бот. */
  matchTimeoutMs: number;
  /** Время жизни комнаты после завершения/опустения. */
  roomTtlMs: number;
  /** Лимит веса армии по умолчанию (ползунок конструктора: 24/36/50). */
  defaultWeightLimit: number;
  /** Строка подключения Postgres; null — хранение только в памяти. */
  databaseUrl: string | null;
  /**
   * Этап 5: ключ админ-API (ADMIN_KEY). null/пусто — админка отключена
   * (404), чтобы её нельзя было случайно открыть на проде.
   */
  adminKey: string | null;
  /** Таймаут поиска рейтинговой партии до фолбэка на бота, мс (45 с). */
  ratedMatchTimeoutMs: number;
  /**
   * Автоматический переход сезона, когда истёк endDate (раз в 2 месяца).
   * По умолчанию включён; на старте сезон можно также закрыть админ-командой.
   */
  seasonAutoRollover: boolean;
}

export function defaultConfig(): ServerConfig {
  return {
    port: 8787,
    host: "0.0.0.0",
    // Без явного секрета генерируем случайный: токены живут до рестарта.
    jwtSecret: randomBytes(32).toString("hex"),
    allowedOrigins: null,
    armyPhaseMs: 60_000,
    graceMs: 60_000,
    tickMs: 250,
    clockSyncMs: 5_000,
    heartbeatMs: 15_000,
    heartbeatTimeoutMs: 30_000,
    matchTimeoutMs: 45_000,
    roomTtlMs: 10 * 60_000,
    defaultWeightLimit: 24,
    databaseUrl: null,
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

/**
 * Разбор переменных окружения: PORT, HOST, DATABASE_URL, JWT_SECRET,
 * ALLOWED_ORIGINS, ADMIN_KEY, RATED_MATCH_TIMEOUT_MS, SEASON_AUTO_ROLLOVER,
 * RECONNECT_GRACE_MS. Остальные параметры имеют разумные значения по
 * умолчанию и переопределяются программно (ServerConfig) — в тестах.
 */
export function parseEnv(
  env: NodeJS.ProcessEnv,
  base: ServerConfig = defaultConfig(),
): ServerConfig {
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
    port: parseIntEnv(env.PORT, base.port, 1, 65_535),
    host: env.HOST && env.HOST.trim() !== "" ? env.HOST.trim() : base.host,
    jwtSecret:
      env.JWT_SECRET && env.JWT_SECRET.trim() !== "" ? env.JWT_SECRET.trim() : base.jwtSecret,
    allowedOrigins,
    databaseUrl:
      env.DATABASE_URL && env.DATABASE_URL.trim() !== "" ? env.DATABASE_URL.trim() : null,
    adminKey: env.ADMIN_KEY && env.ADMIN_KEY.trim() !== "" ? env.ADMIN_KEY.trim() : null,
    ratedMatchTimeoutMs: parseIntEnv(env.RATED_MATCH_TIMEOUT_MS, base.ratedMatchTimeoutMs, 100, 600_000),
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