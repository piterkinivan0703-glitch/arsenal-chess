/** Безопасная работа с localStorage: приватный режим и квоты не должны ломать игру. */

import type { ArmyUnit, Color } from "@arsenal/rules-engine";

export const TUTORIAL_KEY = "tutorialCompleted";
export const TITLE_KEY = "playerTitle";

/** Онлайн (этап 4): прошлая комната, последняя армия и reconnect-сессия. */
export const LAST_ROOM_KEY = "lastRoomCode";
export const LAST_ARMY_KEY = "lastArmy";
export const ONLINE_SESSION_KEY = "onlineSession";

export interface StoredArmy {
  color: Color;
  units: ArmyUnit[];
}

export interface OnlineSessionData {
  roomId: string;
  code: string;
  token: string;
  color: Color;
}

/** Этап 5: стабильный рейтинговый id и ник игрока (переживают перезагрузку). */
export const PLAYER_ID_KEY = "arsenal.playerId";
/** Email-account session, separate from the existing online-game reconnect session. */
export const AUTH_SESSION_KEY = "arsenal.emailSession";
export const NICKNAME_KEY = "arsenal.nickname";
export const DEFAULT_TITLE = "Новичок";
export const TACTICIAN_TITLE = "Тактик";

export function readFlag(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function writeFlag(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    /* localStorage может быть недоступен — обучение просто покажется снова. */
  }
}

export const isTutorialCompleted = (): boolean => readFlag(TUTORIAL_KEY) === "true";

// ——— этап 5: идентичность рейтинга ———

function randomToken(length: number): string {
  const alphabet = "abcdefghijklmnopqrstuvwxyz0123456789";
  let out = "";
  try {
    const bytes = new Uint8Array(length);
    window.crypto.getRandomValues(bytes);
    for (const b of bytes) out += alphabet[b % alphabet.length];
  } catch {
    for (let i = 0; i < length; i++) out += alphabet[Math.floor(Math.random() * alphabet.length)];
  }
  return out;
}

/** playerId создаётся один раз и живёт в localStorage (рейтинг переживает F5). */
export function ensurePlayerId(): string {
  const existing = readFlag(PLAYER_ID_KEY);
  if (existing && /^[A-Za-z0-9_.:-]{1,64}$/.test(existing)) return existing;
  const created = `p_${randomToken(20)}`;
  writeFlag(PLAYER_ID_KEY, created);
  return created;
}

/**
 * Есть ли у игрока сохранённый ник. `readNickname()` возвращает "Игрок"
 * и когда ника нет, и когда игрок выбрал именно этот ник — по одному
 * значению их не различить, поэтому спрашиваем мембранно.
 */
export function hasNickname(): boolean {
  const nick = readFlag(NICKNAME_KEY);
  return nick !== null && nick.trim().length > 0;
}

export function readNickname(): string {
  const nick = readFlag(NICKNAME_KEY);
  return nick && nick.trim().length > 0 ? nick.trim().slice(0, 32) : "Игрок";
}

export function writeNickname(nickname: string): void {
  writeFlag(NICKNAME_KEY, nickname.trim().slice(0, 32));
}

export const readTitle = (): string => readFlag(TITLE_KEY) ?? DEFAULT_TITLE;

// ——— онлайн: прошлая комната / последняя армия / сессия реконнекта ———

export function readLastRoomCode(): string | null {
  const v = readFlag(LAST_ROOM_KEY);
  return v && /^\d{6}$/.test(v) ? v : null;
}

export function writeLastRoomCode(code: string): void {
  writeFlag(LAST_ROOM_KEY, code);
}

export function readLastArmy(): StoredArmy | null {
  const raw = readFlag(LAST_ARMY_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (
      typeof parsed === "object" &&
      parsed !== null &&
      "color" in parsed &&
      "units" in parsed &&
      Array.isArray((parsed as StoredArmy).units)
    ) {
      return parsed as StoredArmy;
    }
    return null;
  } catch {
    return null;
  }
}

export function writeLastArmy(army: StoredArmy): void {
  try {
    window.localStorage.setItem(LAST_ARMY_KEY, JSON.stringify(army));
  } catch {
    /* localStorage недоступен — быстрая реванш-комната просто не предзаполнится */
  }
}

export function readOnlineSession(): OnlineSessionData | null {
  const raw = readFlag(ONLINE_SESSION_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (
      typeof parsed === "object" &&
      parsed !== null &&
      "roomId" in parsed &&
      "token" in parsed &&
      "code" in parsed
    ) {
      const s = parsed as OnlineSessionData;
      if (s.color === "white" || s.color === "black") return s;
    }
    return null;
  } catch {
    return null;
  }
}

export function writeOnlineSession(session: OnlineSessionData): void {
  writeFlag(ONLINE_SESSION_KEY, JSON.stringify(session));
}

export function clearOnlineSession(): void {
  try {
    window.localStorage.removeItem(ONLINE_SESSION_KEY);
  } catch {
    /* игнорируем */
  }
}

// ——— этап 6: удаление аккаунта ———

/** Локальные ключи, которые относятся к аккаунту (не к настройкам устройства). */
export const ACCOUNT_KEYS = [
  PLAYER_ID_KEY,
  NICKNAME_KEY,
  TITLE_KEY,
  TUTORIAL_KEY,
  LAST_ROOM_KEY,
  LAST_ARMY_KEY,
  ONLINE_SESSION_KEY,
] as const;

/** Полная очистка локальных данных игрока перед удалением аккаунта. */
export function clearAccountData(): void {
  for (const key of ACCOUNT_KEYS) {
    try {
      window.localStorage.removeItem(key);
    } catch {
      /* localStorage недоступен — серверные данные всё равно удалены */
    }
  }
}

/** Ходы подтверждаются автоматически, если игрок не включил кнопку. */
export const CONFIRM_MOVE_KEY = 'confirmMoveEnabled';
export const isConfirmMoveEnabled = (): boolean => readFlag(CONFIRM_MOVE_KEY) === 'true';
export const setConfirmMoveEnabled = (value: boolean): void => writeFlag(CONFIRM_MOVE_KEY, String(value));
