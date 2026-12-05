/**
 * Косметика «Арсенала» (этап 6).
 *
 * ВАЖНО: косметика НЕ влияет на геймплей и НЕ продаётся за реальные деньги.
 * Единственная валюта — «золото», которое начисляется за партии и вход.
 */

export type CosmeticType = 'board_skin' | 'figure_skin' | 'capture_effect' | 'emoji_pack';

export type CosmeticRarity = 'common' | 'rare' | 'epic' | 'legendary';

export const COSMETIC_TYPES: readonly CosmeticType[] = [
  'board_skin',
  'figure_skin',
  'capture_effect',
  'emoji_pack',
] as const;

/** Палитра доски: цвета полей и акцент (подсветка последнего хода). */
export interface BoardPalette {
  light: string;
  dark: string;
  accent: string;
  border: string;
}

/** Набор фигур: classic — текущие силуэты, neon — контурное свечение. */
export type FigureSet = 'classic' | 'neon';

/** Анимация взятия: частицы / вспышка / волна. */
export type CaptureEffect = 'particles' | 'flash' | 'wave';

export interface CosmeticItem {
  id: string;
  type: CosmeticType;
  /** Название для RU-интерфейса. */
  name: string;
  /** Название для EN-интерфейса. */
  nameEn: string;
  /** Цена в золоте (earn-only). */
  price: number;
  rarity: CosmeticRarity;
  /** Короткое описание для карточки (RU). */
  description: string;
  /** Короткое описание для карточки (EN). */
  descriptionEn: string;
  /** Превью: для доски — два цвета, для фигур — «classic»/«neon», для эффекта — тип, для эмодзи — список. */
  board?: BoardPalette;
  figures?: FigureSet;
  effect?: CaptureEffect;
  emojis?: readonly string[];
}

/** Экипировка игрока: не больше одного предмета каждого типа. */
export type Equipped = Partial<Record<CosmeticType, string>>;

/** Аккаунт косметики: золото + купленное + экипированное. */
export interface CosmeticAccount {
  playerId: string;
  gold: number;
  /** id купленных предметов (без дублей). */
  owned: string[];
  equipped: Equipped;
  /** Дата последнего ежедневного бонуса, UTC `YYYY-MM-DD`; null — ещё не получал. */
  lastDailyBonus: string | null;
}

export type GameOutcome = 'win' | 'loss' | 'draw';

export type CosmeticErrorCode =
  | 'UNKNOWN_ITEM'
  | 'NOT_OWNED'
  | 'ALREADY_OWNED'
  | 'NOT_ENOUGH_GOLD'
  | 'BAD_ACCOUNT'
  | 'BAD_REQUEST';

/** Результат операции: всегда возвращаем аккаунт (даже при ошибке) для UI. */
export type CosmeticResult =
  | { ok: true; account: CosmeticAccount; item: CosmeticItem }
  | { ok: false; account: CosmeticAccount; code: CosmeticErrorCode; message: string };

export interface DailyBonusResult {
  account: CosmeticAccount;
  /** 0 — бонус сегодня уже получен. */
  amount: number;
}

export interface GameRewardResult {
  account: CosmeticAccount;
  amount: number;
}
