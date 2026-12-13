/**
 * Новые наборы фигур: НЕ перекраска, а другие силуэты.
 *
 * Здесь живёт карта силуэтов по фигуре и палитре. Пакет намеренно без
 * зависимостей: его импортируют и каталог косметики (`@arsenal/cosmetics`),
 * и рендер (`packages/app/src/Glyph.tsx`), без циклических импортов.
 *
 * Геометрия: `viewBox 0 0 64 64`, стартовая зона рисунка — y ∈ [6, 58],
 * чтобы фигура влезала в клетку 40×40 и не липла к краям пьедестала.
 */

/** Формы, доступные новым наборам (11 фигур, как в игре). */
export type ShapeId =
  | 'pawn'
  | 'knight'
  | 'shieldbearer'
  | 'commander'
  | 'striker'
  | 'archer'
  | 'priest'
  | 'iceMage'
  | 'dragon'
  | 'egg'
  | 'manaCrystal';

/** Наборы с собственными формами (classic/neon рисуются старым путём). */
export type ShapeSet = 'fantasy' | 'robots' | 'undead' | 'royal' | 'ninja' | 'pirates' | 'animals';

export const SHAPE_SETS: readonly ShapeSet[] = [
  'fantasy',
  'robots',
  'undead',
  'royal',
  'ninja',
  'pirates',
  'animals',
] as const;

export const SHAPE_IDS: readonly ShapeId[] = [
  'pawn',
  'knight',
  'shieldbearer',
  'commander',
  'striker',
  'archer',
  'priest',
  'iceMage',
  'dragon',
  'egg',
  'manaCrystal',
] as const;

/**
 * Геометрия одной фигуры набора.
 *
 * - `body` — основной силуэт (заливается металлом/градиентом набора);
 * - `detail` — линии поверх (глаза, швы, канты; `fill:none`, stroke);
 * - `glow` — акцентные элементы (сюрикен, линза, пламя; светятся);
 * - `dark` — тёмные элементы (визоры, глазницы, черепа).
 */
export interface ShapeGeometry {
  body: string;
  detail?: string[];
  glow?: string[];
  dark?: string[];
}

/** Геометрия набора: все 11 фигур обязательны. */
export type ShapeSetGeometry = Record<ShapeId, ShapeGeometry>;
