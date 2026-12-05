import type { ArsenalClient } from "./network";

/**
 * Минимальный контракт клиента для рейтинговых экранов: настоящий
 * ArsenalClient или тестовая заглушка. Позволяет рисовать Profile,
 * Leaderboard и RatedLobby без WebSocket в тестах.
 */
export type ArenaClientLike = Pick<
  ArsenalClient,
  | "connect"
  | "close"
  | "getStatus"
  | "onStatus"
  | "onMessage"
  | "queueCancel"
  | "ratedQueueJoin"
  | "requestProfile"
  | "requestLeaderboard"
  | "requestRatingHistory"
>;
