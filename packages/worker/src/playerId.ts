export const MAX_PLAYER_ID_LENGTH = 64;

export function anonPlayerId(nickname: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < nickname.length; i++) {
    h ^= nickname.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return `anon_${(h >>> 0).toString(16).padStart(8, "0")}`;
}

export function normalizePlayerId(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_PLAYER_ID_LENGTH) return null;
  if (!/^[A-Za-z0-9_.:-]+$/.test(trimmed)) return null;
  return trimmed;
}

export function resolvePlayerId(nickname: string, clientId?: string | null): string {
  const normalized = normalizePlayerId(clientId ?? undefined);
  if (normalized) return normalized;
  return anonPlayerId(nickname);
}
