import {
  COSMETIC_ITEMS,
  DAILY_BONUS_GOLD,
  GAME_GOLD_REWARDS,
  STARTING_GOLD,
  getCosmeticItem,
  isFreeItem,
} from './catalog';
import type {
  BoardPalette,
  CaptureEffect,
  ColorTheme,
  CosmeticAccount,
  CosmeticErrorCode,
  CosmeticItem,
  CosmeticResult,
  CosmeticType,
  DailyBonusResult,
  Equipped,
  FigurePalette,
  FigureSet,
  GameOutcome,
  GameRewardResult,
  SiteTheme,
} from './types';
import { COSMETIC_TYPES } from './types';

/** Верхняя граница золота: защита от переполнения и мусорных значений. */
export const MAX_GOLD = 1_000_000;

const ID_RE = /^[A-Za-z0-9_.:-]{1,64}$/;
/** Вычисляемые базовые слоты, доступные без покупки. */
export const DEFAULT_EQUIPPED: Readonly<Equipped> = {
  board_skin: 'board-graphite',
  figure_skin: 'figures-classic',
  site_theme: 'site-default',
};

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

/** UTC-день в формате YYYY-MM-DD (единый «сброс» ежедневного бонуса). */
export function utcDay(nowMs: number = Date.now()): string {
  return new Date(nowMs).toISOString().slice(0, 10);
}

export function createAccount(playerId: string, gold: number = STARTING_GOLD): CosmeticAccount {
  return {
    playerId,
    gold: clampGold(gold),
    owned: [],
    equipped: { ...DEFAULT_EQUIPPED },
    lastDailyBonus: null,
  };
}

export function clampGold(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(MAX_GOLD, Math.max(0, Math.floor(value)));
}

/**
 * Владение предметом. Бесплатные (цветовые темы, базовые наборы) доступны
 * сразу и в `owned` не нуждаются — их не покупают.
 */
export function owns(account: CosmeticAccount, itemId: string): boolean {
  const item = getCosmeticItem(itemId);
  if (item && isFreeItem(item)) return true;
  return account.owned.includes(itemId);
}

/** Экипированный предмет данного типа (или undefined). */
export function equippedOf(account: CosmeticAccount, type: CosmeticType): CosmeticItem | undefined {
  const id = account.equipped[type];
  if (!id) return undefined;
  const item = getCosmeticItem(id);
  return item && item.type === type && owns(account, id) ? item : undefined;
}

export function goldForOutcome(outcome: GameOutcome): number {
  return GAME_GOLD_REWARDS[outcome];
}

/** Награда за партию: победа +10, поражение +3, ничья +5. */
export function awardGameGold(
  account: CosmeticAccount,
  outcome: GameOutcome,
  _nowMs: number = Date.now(),
): GameRewardResult {
  const amount = goldForOutcome(outcome);
  return {
    account: { ...account, gold: clampGold(account.gold + amount) },
    amount,
  };
}

/** Ежедневный бонус +20: не чаще одного раза в UTC-день. */
export function claimDailyBonus(
  account: CosmeticAccount,
  nowMs: number = Date.now(),
): DailyBonusResult {
  const today = utcDay(nowMs);
  if (account.lastDailyBonus === today) return { account, amount: 0 };
  return {
    account: {
      ...account,
      gold: clampGold(account.gold + DAILY_BONUS_GOLD),
      lastDailyBonus: today,
    },
    amount: DAILY_BONUS_GOLD,
  };
}

function fail(
  account: CosmeticAccount,
  code: CosmeticErrorCode,
  message: string,
): CosmeticResult {
  return { ok: false, account, code, message };
}

/** Платная покупка ожидает серверного подтверждения; баланс и owned не меняются. */
export function buyItem(account: CosmeticAccount, itemId: string, timestamp: number = Date.now()): CosmeticResult {
  const item = getCosmeticItem(itemId);
  if (!item) return fail(account, 'UNKNOWN_ITEM', `Неизвестный предмет: ${itemId}`);
  // Бесплатные предметы не покупаются: их просто экипируют.
  if (isFreeItem(item)) {
    return fail(account, 'ALREADY_OWNED', 'Этот предмет бесплатный — экипируйте его.');
  }
  if (owns(account, item.id) || account.pendingPurchases?.some(p => p.itemId === item.id)) {
    return fail(account, 'ALREADY_OWNED', 'Этот предмет уже куплен или ожидает подтверждения.');
  }
  if (account.gold < item.price) {
    return fail(account, 'NOT_ENOUGH_GOLD', 'Недостаточно золота.');
  }
  return {
    ok: true,
    item,
    account: {
      ...account,
      pendingPurchases: [...(account.pendingPurchases ?? []), { itemId: item.id, timestamp }],
    },
  };
}

/** Экипировка: только купленный предмет, по одному на тип. */
export function equipItem(account: CosmeticAccount, itemId: string): CosmeticResult {
  const item = getCosmeticItem(itemId);
  if (!item) return fail(account, 'UNKNOWN_ITEM', `Неизвестный предмет: ${itemId}`);
  if (!owns(account, item.id)) {
    return fail(account, 'NOT_OWNED', 'Сначала купите предмет.');
  }
  return {
    ok: true,
    item,
    account: { ...account, equipped: { ...account.equipped, [item.type]: item.id } },
  };
}

/** Снять косметику типа (возврат к базовому виду). */
export function unequipItem(account: CosmeticAccount, type: CosmeticType): CosmeticAccount {
  const equipped: Equipped = { ...account.equipped };
  delete equipped[type];
  const fallback = DEFAULT_EQUIPPED[type];
  if (fallback) equipped[type] = fallback;
  return { ...account, equipped };
}

/**
 * Нормализация аккаунта из localStorage/сети: выбрасываем неизвестные id,
 * дубли, чужие типы и невалидное золото. Никогда не бросает.
 */
export function normalizeAccount(
  raw: unknown,
  fallbackPlayerId?: string,
  options: { defaults?: boolean } = {},
): CosmeticAccount | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const playerId =
    typeof obj.playerId === 'string' && ID_RE.test(obj.playerId)
      ? obj.playerId
      : fallbackPlayerId && ID_RE.test(fallbackPlayerId)
        ? fallbackPlayerId
        : null;
  if (!playerId) return null;

  const gold = typeof obj.gold === 'number' ? clampGold(obj.gold) : STARTING_GOLD;

  const owned: string[] = [];
  if (Array.isArray(obj.owned)) {
    for (const value of obj.owned) {
      if (typeof value !== 'string' || owned.includes(value)) continue;
      const item = getCosmeticItem(value);
      if (item) owned.push(item.id);
    }
  }

  const equipped: Equipped = {};
  if (typeof obj.equipped === 'object' && obj.equipped !== null && !Array.isArray(obj.equipped)) {
    for (const type of COSMETIC_TYPES) {
      const value = (obj.equipped as Record<string, unknown>)[type];
      if (typeof value !== 'string') continue;
      const item = getCosmeticItem(value);
      // Бесплатные предметы доступны без записи в `owned`.
      if (!item || item.type !== type) continue;
      if (!owned.includes(value) && !isFreeItem(item)) continue;
      equipped[type] = item.id;
    }
  }

  if (options.defaults !== false) {
    for (const [type, id] of Object.entries(DEFAULT_EQUIPPED)) {
      const slot = type as CosmeticType;
      if (!equipped[slot]) equipped[slot] = id;
    }
  }

  const lastDailyBonus =
    typeof obj.lastDailyBonus === 'string' && DAY_RE.test(obj.lastDailyBonus)
      ? obj.lastDailyBonus
      : null;

  const pendingPurchases: NonNullable<CosmeticAccount['pendingPurchases']> = [];
  if (Array.isArray(obj.pendingPurchases)) for (const v of obj.pendingPurchases) {
    if (v && typeof v === 'object' && typeof v.itemId === 'string' && ID_RE.test(v.itemId) &&
        typeof v.timestamp === 'number' && Number.isSafeInteger(v.timestamp) && v.timestamp >= 0 &&
        !pendingPurchases.some(x => x.itemId === v.itemId)) pendingPurchases.push({itemId:v.itemId, timestamp:v.timestamp});
  }
  const pendingBonuses: NonNullable<CosmeticAccount['pendingBonuses']> = [];
  if (Array.isArray(obj.pendingBonuses)) for (const v of obj.pendingBonuses) {
    if (v && typeof v === 'object' && typeof v.id === 'string' && /^__bonus:(daily-\d{4}-\d{2}-\d{2}|game-[A-Za-z0-9_-]{1,80})$/.test(v.id) &&
        Number.isSafeInteger(v.gold) && (v.id.startsWith('__bonus:daily-') ? v.gold === DAILY_BONUS_GOLD : Object.values(GAME_GOLD_REWARDS).includes(v.gold)) &&
        !pendingBonuses.some(x => x.id === v.id)) pendingBonuses.push({id:v.id, gold:v.gold});
  }
  return { playerId, gold, owned, equipped, lastDailyBonus,
    ...(Array.isArray(obj.pendingPurchases) ? {pendingPurchases} : {}),
    ...(Array.isArray(obj.pendingBonuses) ? {pendingBonuses} : {}) };
}

/**
 * Слияние локального и серверного аккаунтов (офлайн-прогресс не теряется):
 * золото — серверное, покупки — объединение, экипировка — приоритет `local`,
 * бонус — более поздняя дата.
 */
export function mergeAccounts(server: CosmeticAccount, local: CosmeticAccount): CosmeticAccount {
  const owned = [...server.owned];
  for (const id of local.owned) if (!owned.includes(id)) owned.push(id);
  const equipped: Equipped = { ...server.equipped };
  for (const type of COSMETIC_TYPES) {
    const candidate = local.equipped[type];
    if (!candidate) continue;
    const item = getCosmeticItem(candidate);
    if (item && item.type === type && (owned.includes(candidate) || isFreeItem(item))) {
      // Пустая локальная коллекция на новом устройстве не должна затирать
      // купленный серверный выбор автоматически созданным дефолтом.
      const serverId = equipped[type];
      const serverItem = serverId ? getCosmeticItem(serverId) : undefined;
      if (candidate === DEFAULT_EQUIPPED[type] && serverItem && serverItem.type === type &&
          !isFreeItem(serverItem) && server.owned.includes(serverItem.id) &&
          !local.owned.includes(serverItem.id)) continue;
      equipped[type] = candidate;
    }
  }
  const lastDailyBonus =
    (server.lastDailyBonus ?? '') >= (local.lastDailyBonus ?? '')
      ? server.lastDailyBonus
      : local.lastDailyBonus;
  return normalizeAccount({
    playerId: server.playerId,
    gold: server.gold,
    owned,
    equipped,
    lastDailyBonus,
  })!;
}

/** Косметика, которую понимает экран партии (Game.tsx). */
export interface GameCosmetics {
  board: BoardPalette | null;
  boardId: string | null;
  figures: FigureSet;
  figureId: string | null;
  /** Палитра набора фигур (null — стандартные металлы армий). */
  figurePalette: FigurePalette | null;
  /** Геометрия набора фигур (null — классические силуэты). */
  figureShapes: string | null;
  /** Экипированная цветовая тема (бесплатная категория). */
  theme: ColorTheme | null;
  themeId: string | null;
  effect: CaptureEffect;
  effectId: string | null;
}

export const DEFAULT_GAME_COSMETICS: GameCosmetics = {
  board: null,
  boardId: null,
  figures: 'classic',
  figureId: null,
  figurePalette: null,
  figureShapes: null,
  theme: null,
  themeId: null,
  effect: 'particles',
  effectId: null,
};

/** Превращает аккаунт в набор скинов для доски/фигур/эффекта взятия. */
export function gameCosmetics(account: CosmeticAccount | null): GameCosmetics {
  if (!account) return DEFAULT_GAME_COSMETICS;
  const board = equippedOf(account, 'board_skin');
  const figures = equippedOf(account, 'figure_skin');
  const theme = equippedOf(account, 'color_theme');
  const effect = equippedOf(account, 'capture_effect');
  return {
    board: board?.board ?? null,
    boardId: board?.id ?? null,
    figures: figures?.figures ?? 'classic',
    figureId: figures?.id ?? null,
    figurePalette: figures?.figurePalette ?? null,
    figureShapes: figures?.shapes ?? null,
    theme: theme?.theme ?? null,
    themeId: theme?.id ?? null,
    effect: effect?.effect ?? 'particles',
    effectId: effect?.id ?? null,
  };
}

/**
 * Экипированная глобальная тема сайта (или null — оформление по умолчанию).
 * Бесплатные темы доступны без покупки.
 */
export function equippedSiteTheme(account: CosmeticAccount | null): CosmeticItem | null {
  if (!account) return null;
  return equippedOf(account, 'site_theme') ?? null;
}

/** CSS-переменные глобальной темы: применяются на <html data-theme>. */
export function siteThemeVars(theme: SiteTheme): Record<string, string> {
  return {
    '--bg-primary': theme.bgPrimary,
    '--bg-secondary': theme.bgSecondary,
    '--text-primary': theme.textPrimary,
    '--text-secondary': theme.textSecondary,
    '--accent': theme.accent,
    '--border': theme.border,
  };
}

/** Сколько предметов каждого типа продаётся (для вкладок «Коллекции»). */
export function catalogCounts(): Record<CosmeticType, number> {
  const counts: Record<CosmeticType, number> = {
    board_skin: 0,
    figure_skin: 0,
    color_theme: 0,
    site_theme: 0,
    capture_effect: 0,
    emoji_pack: 0,
  };
  for (const item of COSMETIC_ITEMS) counts[item.type] += 1;
  return counts;
}
