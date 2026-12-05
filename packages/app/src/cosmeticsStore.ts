/**
 * Локальный аккаунт косметики (localStorage).
 *
 * Игрок может зарабатывать золото офлайн (бот, хотсит), поэтому клиент —
 * источник истины для офлайн-прогресса. При подключении он синхронизируется
 * с сервером (mergeAccounts: золото max, покупки union).
 */

import {
  createAccount,
  normalizeAccount,
} from '@arsenal/cosmetics';
import type { CosmeticAccount } from '@arsenal/cosmetics';
import { readFlag, writeFlag } from './storage';

export const COSMETICS_KEY = 'arsenal.cosmetics.v1';

/** Аккаунт игрока; повреждённые данные не ломают игру. */
export function loadCosmeticAccount(playerId: string): CosmeticAccount {
  const raw = readFlag(COSMETICS_KEY);
  if (!raw) return createAccount(playerId);
  try {
    const parsed = JSON.parse(raw) as unknown;
    return normalizeAccount(parsed, playerId) ?? createAccount(playerId);
  } catch {
    return createAccount(playerId);
  }
}

export function saveCosmeticAccount(account: CosmeticAccount): void {
  try {
    writeFlag(COSMETICS_KEY, JSON.stringify(account));
  } catch {
    /* приватный режим — прогресс живёт до перезагрузки */
  }
}

export function clearCosmeticAccount(): void {
  try {
    window.localStorage.removeItem(COSMETICS_KEY);
  } catch {
    /* localStorage недоступен */
  }
}
