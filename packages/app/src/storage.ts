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
