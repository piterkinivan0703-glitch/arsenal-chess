/**
 * Идентичность игрока для рейтинга.
 *
 * Этап 4 хранил только ник; этап 5 добавляет стабильный playerId. Источники:
 *  1) client_player_id в queue_join/rated_queue_join (auth-слой будущего);
 *  2) persistent-сессия в localStorage (этап 5 UI: arsenal.playerId);
 *  3) фолбэк — детерминированный «аноним» по нику (как User.id в этапе 4).
 *
 * Сервер не доверяет клиенту id настолько, чтобы давать права: playerId —
 * только ключ рейтинга. Права — по токену комнаты.
 */

/** Максимальная длина клиентского идентификатора. */
export const MAX_PLAYER_ID_LENGTH = 64;

/**
 * Детерминированный id по нику (FNV-1a 32): один и тот же ник — один игрок.
 * Совпадает по смыслу с anonUserId из persistence.ts (этап 4).
 */
export function anonPlayerId(nickname: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < nickname.length; i++) {
    h ^= nickname.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return `anon_${(h >>> 0).toString(16).padStart(8, "0")}`;
}

/** Нормализует playerId из сообщения клиента; null — невалидный. */
export function normalizePlayerId(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_PLAYER_ID_LENGTH) return null;
  if (!/^[A-Za-z0-9_.:-]+$/.test(trimmed)) return null;
  return trimmed;
}

/** playerId по нику и необязательному? клиентскому id (приоритет — клиентский). */
export function resolvePlayerId(nickname: string, clientId?: string | null): string {
  const normalized = normalizePlayerId(clientId ?? undefined);
  if (normalized) return normalized;
  return anonPlayerId(nickname);
}
