/**
 * Косметика «Арсенала» (этап 6).
 *
 * ВАЖНО: косметика НЕ влияет на геймплей и НЕ продаётся за реальные деньги.
 * Единственная валюта — «золото», которое начисляется за партии и вход.
 */

export type CosmeticType =
  | 'board_skin'
  | 'figure_skin'
  | 'color_theme'
  | 'site_theme'
  | 'capture_effect'
  | 'emoji_pack'; // Legacy protocol slot; no catalog items.

export type CosmeticRarity = 'common' | 'rare' | 'epic' | 'legendary';

export const COSMETIC_TYPES: readonly CosmeticType[] = [
  'board_skin',
  'figure_skin',
  'color_theme',
  'site_theme',
  'capture_effect',
] as const;

/** Палитра доски: цвета полей и акцент (подсветка последнего хода). */
export interface BoardPalette {
  light: string;
  dark: string;
  accent: string;
  border: string;
}

/**
 * Набор фигур. `classic`, `neon` — прежние силуэты (перекраска/свечение);
 * fantasy…animals — НОВЫЕ формы (см. `./figures`), у них своя геометрия,
 * а палитра армии по-прежнему задаётся `figurePalette`.
 */
export type FigureSet =
  /** Текущие силуэты (по умолчанию, бесплатный). */
  | 'classic'
  /** Контурное свечение. */
  | 'neon'
  /** Фэнтези: драконы, маги — золото и изумруд. */
  | 'fantasy'
  /** Роботы/мехи: сталь и плазменный синий. */
  | 'robots'
  /** Зомби/нежить: болотный металл, ядовитая зелень. */
  | 'undead'
  /** Королевская стража: полированное серебро и багрянец. */
  | 'royal'
  /** Ниндзя: тёмная сталь и алый шнур. */
  | 'ninja'
  /** Пираты: бронза и морская бирюза. */
  | 'pirates'
  /** Животные: тёплый янтарь и охра. */
  | 'animals';

/** Палитра набора фигур: в каждой теме армии читаются по-своему. */
export interface FigurePalette {
  /** Слева: тёплый металл «Янтаря». */
  amber: FigureShades;
  /** Справа: холодный металл «Циана». */
  cyan: FigureShades;
}

/** Оттенки одного набора для одной армии (градиент тела и самоцвета). */
export interface FigureShades {
  bodyStart: string;
  bodyEnd: string;
  gemStart: string;
  gemMiddle: string;
  gemEnd: string;
  glow: string;
}

/**
 * Глобальная тема сайта: перекрашивает ВЕСЬ интерфейс (фон, панели, кнопки,
 * текст, границы) через CSS-переменные на `<html data-theme>`. Доска при этом
 * не перекрашивается — для неё есть отдельные доски-скины и цветовые темы.
 */
export interface SiteTheme {
  /** Базовый фон страницы. */
  bgPrimary: string;
  /** Панели, карточки, вторичные поверхности. */
  bgSecondary: string;
  /** Основной текст. */
  textPrimary: string;
  /** Подписи, подсказки, вторичный текст. */
  textSecondary: string;
  /** Акценты: кнопки, ссылки, рамки активного. */
  accent: string;
  /** Границы, разделители. */
  border: string;
  /** Схема браузера (meta color-scheme / системные контролы). */
  mode: 'dark' | 'light';
}

/**
 * Цветовая тема: перекрашивает стороны (светлые/тёмные клетки и подсветку).
 * Бесплатная категория — темы не продаются и доступны сразу.
 */
export interface ColorTheme {
  /** Светлая клетка «Янтаря»/базовая светлая. */
  light: string;
  dark: string;
  accent: string;
  border: string;
  /** Цвет армии «Янтарь» (светлая сторона). */
  amber: string;
  /** Цвет армии «Циан» (тёмная сторона). */
  cyan: string;
}

/** Анимация взятия: частицы / вспышка / волна. */
export type CaptureEffect = 'particles' | 'flash' | 'wave' | 'lightning' | 'fire' | 'ice' | 'burst';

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
  /** Палитра набора фигур (для figure_skin). */
  figurePalette?: FigurePalette;
  /**
   * Геометрия набора: какой рендер SVG форм использовать.
   * `undefined` — прежние силуэты (classic/neon).
   */
  shapes?: 'fantasy' | 'robots' | 'undead' | 'royal' | 'ninja' | 'pirates' | 'animals';
  theme?: ColorTheme;
  /** Глобальная тема интерфейса (для site_theme). */
  siteTheme?: SiteTheme;
  effect?: CaptureEffect;
  /**
   * Бесплатный предмет: доступен без покупки и не списывает золото.
   * Используется цветовыми темами (и базовыми наборами фигур).
   */
  free?: boolean;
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
  /** Покупки, ожидающие подтверждения сервера. */
  pendingPurchases?: Array<{ itemId: string; timestamp: number }>;
  /** Не подтверждённые сервером начисления с устойчивыми идентификаторами. */
  pendingBonuses?: Array<{ id: string; gold: number }>;
  /** Идентификаторы начислений, уже учтённых сервером. */
  processedBonusIds?: Record<string, string>;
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
