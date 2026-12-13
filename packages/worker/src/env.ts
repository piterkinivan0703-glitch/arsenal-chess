import type { RoomDO } from "./do/RoomDO";
import type { MatchmakingQueueDO } from "./do/MatchmakingQueueDO";
import type { SessionDO } from "./do/SessionDO";

export interface Env {
  DB: D1Database;
  AUTH_KV?: KVNamespace;
  RESEND_API_KEY?: string;
  AUTH_EMAIL_ALLOW_ALL?: string;
  AUTH_EMAIL_FROM?: string;
  ROOM_DO: DurableObjectNamespace<RoomDO>;
  MATCHMAKING_DO: DurableObjectNamespace<MatchmakingQueueDO>;
  SESSION_DO: DurableObjectNamespace<SessionDO>;

  // Секреты и переменные окружения (wrangler.toml [vars] / wrangler secret put)
  JWT_SECRET?: string;
  ADMIN_KEY?: string;
  ALLOWED_ORIGINS?: string;
  SEASON_AUTO_ROLLOVER?: string;
  RATED_MATCH_TIMEOUT_MS?: string;
  RECONNECT_GRACE_MS?: string;
  ARMY_PHASE_MS?: string;
  MATCH_TIMEOUT_MS?: string;
  CLOCK_SYNC_MS?: string;
  ROOM_TTL_MS?: string;
  /** Диагностика WS в `wrangler tail`: "0" полностью выключает логи. */
  WS_DEBUG?: string;
}
