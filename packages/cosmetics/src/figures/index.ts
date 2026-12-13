/**
 * Геометрия новых наборов фигур.
 *
 * Каждый набор — 11 собственных силуэтов (не перекраска классики): другая
 * форма корпуса, детали и акценты. Стиль держим «гранёным» (полигоны и
 * дуги), чтобы при 40×40 фигура читалась без гравировки.
 */

import type { ShapeSet, ShapeSetGeometry } from './types';

export type { ShapeGeometry, ShapeId, ShapeSet, ShapeSetGeometry } from './types';
export { SHAPE_IDS, SHAPE_SETS } from './types';

export const FANTASY_SHAPES: ShapeSetGeometry = {
  pawn: {
    body: 'M32 14 L39 24 L36 38 L45 48 L46 54 L18 54 L19 48 L28 38 L25 24 Z',
    detail: ['M28 30 H36', 'M24 51 H40'],
    glow: ['M32 8 L34 14 L28 14 Z', 'M16 20 L20 16 L22 22 Z'],
  },
  knight: {
    body: 'M18 50 L26 38 L38 32 L40 20 L50 10 L58 18 L52 26 L50 36 L40 44 L34 50 Z',
    detail: ['M46 20 L54 16', 'M28 44 L34 40'],
    glow: ['M18 36 L28 26 L24 36 Z'],
    dark: ['M41 23 L47 21 L45 26 Z'],
  },
  shieldbearer: {
    body: 'M20 10 L44 10 L48 14 L48 32 L32 54 L16 32 L16 14 Z',
    detail: ['M22 26 H42', 'M32 16 V44', 'M24 38 L32 26 L40 38'],
    glow: ['M26 18 L30 18 L30 22 L26 22 Z'],
  },
  commander: {
    body: 'M16 52 L20 34 L9 18 L21 24 L32 6 L43 24 L55 18 L44 34 L48 52 Z',
    detail: ['M22 44 H42', 'M19 49 H45'],
    glow: ['M32 18 L36 26 L28 26 Z', 'M20 40 L44 40 L44 34 L20 34 Z'],
  },
  striker: {
    body: 'M32 6 L58 20 L56 42 L32 58 L8 42 L10 20 Z',
    detail: ['M32 16 L46 24 V36 L32 46 L18 36 V24 Z'],
    glow: ['M32 22 L40 28 L32 38 L24 28 Z', 'M8 20 L16 24 L10 28 Z'],
  },
  archer: {
    body: 'M28 8 L46 24 L42 32 L52 48 L30 56 L24 48 L28 30 L22 24 Z',
    detail: ['M30 16 L40 24', 'M30 34 L42 48'],
    glow: ['M48 12 L58 8 L56 18 L52 22 Z'],
  },
  priest: {
    body: 'M32 6 L40 28 L36 46 L54 54 L10 54 L28 46 L24 28 Z',
    detail: ['M32 16 V38', 'M20 50 H44'],
    glow: ['M36 24 C40 28 40 32 36 34', 'M26 20 L32 14 L32 22 Z'],
  },
  iceMage: {
    body: 'M32 6 L38 16 L48 14 L46 26 L56 32 L46 38 L48 50 L36 48 L32 58 L28 48 L16 50 L18 38 L8 32 L18 26 L16 14 L26 16 Z',
    detail: ['M32 20 V44', 'M20 32 H44'],
    glow: ['M32 26 L36 32 L32 38 L28 32 Z'],
  },
  dragon: {
    body: 'M14 50 L24 42 L32 26 L46 20 L58 26 L46 32 L40 42 L46 50 L34 46 L20 54 Z',
    detail: ['M46 26 L54 26', 'M30 34 L20 40'],
    glow: ['M24 42 L28 38 L26 46 Z'],
    dark: ['M50 22 L54 24 L50 26 Z'],
  },
  egg: {
    body: 'M32 8 C40 8 48 26 48 36 C48 46 40 54 32 54 C24 54 16 46 16 36 C16 26 24 8 32 8 Z',
    detail: ['M24 32 C26 30 30 32 32 30', 'M32 42 C35 39 38 41 40 38'],
    glow: ['M32 44 C36 44 38 40 38 36 C38 30 32 20 32 20 C32 20 26 30 26 36 C26 40 28 44 32 44 Z'],
  },
  manaCrystal: {
    body: 'M32 6 L38 20 L54 26 L40 38 L44 54 L32 46 L20 54 L24 38 L10 26 L26 20 Z',
    detail: ['M32 14 V44', 'M26 20 L32 26 L38 20'],
    glow: ['M32 26 L36 34 L32 42 L28 34 Z'],
  },
};

export const ROBOTS_SHAPES: ShapeSetGeometry = {
  pawn: {
    body: 'M22 22 H42 V40 H48 V54 H16 V40 H22 Z',
    detail: ['M22 30 H42', 'M20 52 V54 H44 V52'],
    glow: ['M31 16 H33 V22 H31 Z', 'M24 44 H40 V48 H24 Z'],
    dark: ['M24 24 H28 V28 H24 Z', 'M36 24 H40 V28 H36 Z'],
  },
  knight: {
    body: 'M16 52 V34 L26 34 V24 H42 V18 H56 V34 L48 40 V52 Z',
    detail: ['M28 40 H44', 'M48 24 H54'],
    glow: ['M34 8 L38 14 L32 16 Z', 'M20 44 H26 V50 H20 Z'],
    dark: ['M46 28 H52 V32 H46 Z'],
  },
  shieldbearer: {
    body: 'M18 12 H46 L50 16 V34 L32 50 L14 34 V16 Z',
    detail: ['M18 26 H46', 'M32 16 V44'],
    glow: ['M26 18 H38 V22 H26 Z', 'M30 28 H34 V40 H30 Z'],
    dark: ['M22 44 H42 V48 H22 Z'],
  },
  commander: {
    body: 'M14 52 V26 L24 26 V16 H40 V10 H56 V26 L46 34 V52 Z',
    detail: ['M20 40 H52', 'M16 48 H54'],
    glow: ['M32 6 V12', 'M24 18 H40 V22 H24 Z'],
    dark: ['M28 28 H36 V34 H28 Z'],
  },
  striker: {
    body: 'M32 8 L54 16 L58 40 L32 56 L6 40 L10 16 Z',
    detail: ['M32 18 L46 24 V36 L32 44 L18 36 V24 Z'],
    glow: ['M32 24 L38 30 L32 38 L26 30 Z', 'M48 14 L54 18 L50 22 Z'],
  },
  archer: {
    body: 'M20 52 V36 L28 32 V18 H36 V28 H52 V38 L40 44 V52 Z',
    detail: ['M28 40 H44', 'M36 22 H48'],
    glow: ['M44 12 L56 8 L54 20 L48 24 Z', 'M24 44 H30 V50 H24 Z'],
    dark: ['M32 34 H38 V38 H32 Z'],
  },
  priest: {
    body: 'M26 50 V26 H38 V18 H44 V26 H52 V50 Z',
    detail: ['M30 34 H48', 'M26 46 H52'],
    glow: ['M32 10 V20', 'M28 14 H36', 'M30 30 H36 V36 H30 Z'],
  },
  iceMage: {
    body: 'M32 6 L38 16 L48 14 L48 28 L56 32 L48 38 L50 52 L36 48 L32 58 L28 48 L14 52 L16 38 L8 32 L16 28 L16 14 L26 16 Z',
    detail: ['M32 20 V44', 'M22 32 H42'],
    glow: ['M32 28 C36 28 38 32 36 36 L32 40 L28 36 C26 32 28 28 32 28 Z'],
  },
  dragon: {
    body: 'M12 52 V28 L24 28 V20 H38 V14 L56 20 L44 28 V36 L52 44 V52 H40 V44 H26 V52 Z',
    detail: ['M28 36 H42', 'M46 24 H52'],
    glow: ['M20 20 L26 14 L26 24 Z', 'M38 40 L44 40 L44 46 L38 46 Z'],
    dark: ['M44 32 H50 V36 H44 Z'],
  },
  egg: {
    body: 'M32 8 H44 V14 H50 V34 H46 V50 H18 V44 H14 V22 H20 V14 H28 Z',
    detail: ['M20 26 H44', 'M24 40 H40'],
    glow: ['M26 30 H38 V36 H26 Z'],
    dark: ['M24 16 H28 V20 H24 Z', 'M36 16 H40 V20 H36 Z'],
  },
  manaCrystal: {
    body: 'M32 6 L40 18 L54 24 L44 36 L48 54 L32 46 L16 54 L20 36 L10 24 L24 18 Z',
    detail: ['M32 14 V44', 'M24 18 L32 26 L40 18'],
    glow: ['M32 26 L38 34 L32 42 L26 34 Z'],
  },
};

export const UNDEAD_SHAPES: ShapeSetGeometry = {
  pawn: {
    body: 'M32 12 C40 12 44 20 42 28 L38 36 L44 48 L46 54 L18 54 L20 48 L26 36 L22 28 C20 20 24 12 32 12 Z',
    detail: ['M26 24 H38', 'M28 48 H36', 'M22 52 H42'],
    dark: ['M26 16 H30 V20 H26 Z', 'M34 16 H38 V20 H34 Z', 'M30 26 H34 V30 H30 Z'],
  },
  knight: {
    body: 'M16 52 L22 42 L20 28 L34 20 L44 8 L52 14 L46 26 L48 34 L38 40 L34 52 Z',
    detail: ['M40 16 L46 12', 'M28 36 H40'],
    dark: ['M42 20 H48 V24 H42 Z', 'M26 44 H32 V48 H26 Z'],
    glow: ['M20 24 L28 20 L24 28 Z'],
  },
  shieldbearer: {
    body: 'M18 10 L44 10 L50 14 V32 L32 52 L14 32 V14 Z',
    detail: ['M22 24 H42', 'M32 14 V42'],
    dark: ['M26 18 H30 V22 H26 Z', 'M34 18 H38 V22 H34 Z'],
    glow: ['M28 32 L32 26 L36 32 Z'],
  },
  commander: {
    body: 'M32 12 C40 12 44 22 42 30 L46 40 L42 54 L22 54 L18 40 L22 30 C20 22 24 12 32 12 Z',
    detail: ['M24 44 H40', 'M20 50 H44'],
    dark: ['M26 18 H30 V22 H26 Z', 'M34 18 H38 V22 H34 Z', 'M29 26 H35 V32 H29 Z'],
    glow: ['M32 4 L36 12 L28 12 Z'],
  },
  striker: {
    body: 'M32 8 L56 22 L52 44 L32 56 L12 44 L8 22 Z',
    detail: ['M32 16 L44 26 L40 38 L32 42 L24 38 L20 26 Z'],
    dark: ['M28 24 H36 V30 H28 Z'],
    glow: ['M32 30 L36 34 L32 38 L28 34 Z'],
  },
  archer: {
    body: 'M30 8 L42 20 L40 30 L52 44 L32 54 L24 46 L26 32 L18 24 Z',
    detail: ['M32 18 L38 24', 'M30 36 L40 44'],
    dark: ['M36 24 H40 V28 H36 Z'],
    glow: ['M50 12 L58 8 L56 18 Z'],
  },
  priest: {
    body: 'M30 10 C34 10 36 14 36 18 L38 30 L48 44 L40 54 L24 54 L16 44 L26 30 L28 18 C28 14 30 10 30 10 Z',
    detail: ['M26 40 H38', 'M22 50 H42'],
    dark: ['M22 24 H26 V28 H22 Z', 'M34 24 H38 V28 H34 Z', 'M29 34 H33 V40 H29 Z'],
    glow: ['M34 8 V18', 'M30 13 H38'],
  },
  iceMage: {
    body: 'M32 6 L40 16 L50 14 L48 30 L56 36 L46 44 L48 54 L34 50 L32 58 L30 50 L16 54 L18 44 L8 36 L16 30 L14 14 L24 16 Z',
    detail: ['M32 20 V46', 'M20 34 H44'],
    dark: ['M26 22 H30 V26 H26 Z', 'M34 22 H38 V26 H34 Z'],
    glow: ['M32 28 L36 36 L32 42 L28 36 Z'],
  },
  dragon: {
    body: 'M14 52 L18 40 L28 34 L34 20 L46 12 L58 16 L50 26 L50 36 L40 42 L38 52 L32 46 L28 52 Z',
    detail: ['M44 20 L52 18', 'M30 40 L38 36'],
    dark: ['M48 16 H52 V20 H48 Z', 'M40 30 H46 V34 H40 Z'],
    glow: ['M22 38 L28 32 L26 42 Z'],
  },
  egg: {
    body: 'M32 8 C42 8 48 24 48 36 C48 46 40 54 32 54 C24 54 16 46 16 36 C16 24 22 8 32 8 Z',
    detail: ['M24 30 L30 26 L36 32 L42 28', 'M26 44 L32 40 L38 44'],
    dark: ['M28 22 H32 V26 H28 Z'],
    glow: ['M32 42 C36 40 38 36 36 32 L32 24 L28 32 C26 36 28 40 32 42 Z'],
  },
  manaCrystal: {
    body: 'M32 6 L40 18 L54 24 L46 36 L48 54 L32 46 L16 54 L18 36 L10 24 L24 18 Z',
    detail: ['M32 14 V44', 'M24 18 L32 26 L40 18'],
    dark: ['M28 30 H36 V36 H28 Z'],
    glow: ['M32 34 L36 40 L32 44 L28 40 Z'],
  },
};

export const ROYAL_SHAPES: ShapeSetGeometry = {
  pawn: {
    body: 'M24 22 H40 V42 H46 V52 H18 V42 H24 Z',
    detail: ['M24 32 H40', 'M20 50 H44'],
    glow: ['M22 18 H42 V22 H22 Z'],
  },
  knight: {
    body: 'M16 52 V36 L26 30 V20 H40 V14 L48 18 V30 L44 36 V52 Z',
    detail: ['M30 40 H42', 'M44 22 H50'],
    glow: ['M34 8 L38 14 L42 8 Z'],
  },
  shieldbearer: {
    body: 'M18 10 L46 10 L52 14 V32 L32 54 L12 32 V14 Z',
    detail: ['M22 24 H42', 'M32 14 V44', 'M24 40 L40 24'],
    glow: ['M28 18 H36 V22 H28 Z'],
  },
  commander: {
    body: 'M14 52 V28 L22 28 V18 H30 V10 H34 V18 H42 V28 H50 V52 Z',
    detail: ['M20 40 H44', 'M24 48 H40'],
    glow: ['M30 14 H34 V20 H30 Z'],
  },
  striker: {
    body: 'M30 8 H34 V18 L46 26 V44 L32 54 L18 44 V26 L30 18 Z',
    detail: ['M26 34 H38', 'M22 46 H42'],
    glow: ['M32 24 L38 30 V38 L32 44 L26 38 V30 Z'],
  },
  archer: {
    body: 'M28 10 L40 16 L38 26 L48 34 L52 52 H24 L26 36 L20 26 L24 16 Z',
    detail: ['M28 32 H44', 'M30 44 H46'],
    glow: ['M46 10 L54 8 L52 16 Z'],
  },
  priest: {
    body: 'M32 8 L38 24 L36 44 L50 52 H14 L28 44 L26 24 Z',
    detail: ['M32 16 V40', 'M22 48 H42'],
    glow: ['M36 20 L40 26 L36 30 L32 26 Z'],
  },
  iceMage: {
    body: 'M32 6 L36 18 L48 12 L44 26 L56 32 L44 38 L48 52 L34 48 L32 58 L30 48 L16 52 L20 38 L8 32 L20 26 L16 12 L28 18 Z',
    detail: ['M32 20 V44', 'M20 32 H44'],
    glow: ['M32 24 L34 32 L32 40 L30 32 Z'],
  },
  dragon: {
    body: 'M14 52 L20 38 L30 32 L34 18 L46 14 L58 22 L48 28 L44 38 L42 52 L32 46 L26 52 Z',
    detail: ['M46 24 L54 24', 'M28 38 L36 34'],
    glow: ['M20 34 L26 28 L24 40 Z'],
  },
  egg: {
    body: 'M32 8 C42 8 48 24 48 36 C48 46 40 54 32 54 C24 54 16 46 16 36 C16 24 22 8 32 8 Z',
    detail: ['M24 34 C28 30 36 30 40 34'],
    glow: ['M28 22 H36 V28 H28 Z'],
  },
  manaCrystal: {
    body: 'M32 6 L38 18 L52 22 L44 32 L48 50 L32 44 L16 50 L20 32 L12 22 L26 18 Z',
    detail: ['M32 14 V44', 'M24 20 L32 26 L40 20'],
    glow: ['M32 26 L36 32 L32 38 L28 32 Z'],
  },
};

export const NINJA_SHAPES: ShapeSetGeometry = {
  pawn: {
    body: 'M26 20 H38 V38 H42 V50 H22 V38 H26 Z',
    detail: ['M26 30 H38', 'M24 46 H40'],
    dark: ['M26 22 H38 V28 H26 Z'],
    glow: ['M31 8 H33 V14 H31 Z'],
  },
  knight: {
    body: 'M16 50 V32 L26 26 V16 H40 V10 L48 14 V26 L44 32 V50 Z',
    detail: ['M28 38 H42', 'M44 20 H50'],
    dark: ['M36 22 H46 V28 H36 Z'],
    glow: ['M20 16 L24 12 L24 20 Z'],
  },
  shieldbearer: {
    body: 'M18 12 H46 L48 16 V32 L32 50 L16 32 V16 Z',
    detail: ['M20 26 H44', 'M32 16 V42'],
    dark: ['M24 18 H40 V24 H24 Z'],
    glow: ['M30 30 L34 30 L32 36 Z'],
  },
  commander: {
    body: 'M32 8 L38 18 L46 16 L42 30 L46 44 L42 52 H22 L18 44 L22 30 L18 16 L26 18 Z',
    detail: ['M24 40 H40', 'M22 48 H42'],
    dark: ['M26 22 H38 V28 H26 Z'],
    glow: ['M32 12 V16'],
  },
  striker: {
    body: 'M32 8 L52 18 V40 L32 56 L12 40 V18 Z',
    detail: ['M32 16 L44 24 V36 L32 42 L20 36 V24 Z'],
    dark: ['M28 26 H36 V32 H28 Z'],
    glow: ['M32 32 L35 36 L32 40 L29 36 Z'],
  },
  archer: {
    body: 'M28 10 L40 18 L38 28 L48 36 L50 52 H26 L28 38 L22 28 L22 18 Z',
    detail: ['M30 34 H42', 'M28 46 H46'],
    dark: ['M30 20 H38 V26 H30 Z'],
    glow: ['M46 14 L56 18 L52 26 L46 24 Z'],
  },
  priest: {
    body: 'M32 8 L38 22 L38 42 L48 52 H16 L26 42 L26 22 Z',
    detail: ['M32 16 V38', 'M24 48 H40'],
    dark: ['M28 24 H36 V30 H28 Z'],
    glow: ['M32 32 L34 36 L32 40 L30 36 Z'],
  },
  iceMage: {
    body: 'M32 6 L38 16 L48 12 L46 26 L56 34 L46 40 L48 54 L34 48 L32 58 L30 48 L16 54 L18 40 L8 34 L18 26 L16 12 L26 16 Z',
    detail: ['M32 20 V46', 'M20 34 H44'],
    dark: ['M26 22 H38 V28 H26 Z'],
    glow: ['M32 30 L35 36 L32 42 L29 36 Z'],
  },
  dragon: {
    body: 'M14 52 L18 40 L30 34 L34 20 L46 14 L58 20 L48 26 L46 36 L40 44 L38 52 L32 46 L26 52 Z',
    detail: ['M44 22 L52 22', 'M30 40 L38 36'],
    dark: ['M48 18 H54 V22 H48 Z'],
    glow: ['M22 38 L28 32 L26 42 Z'],
  },
  egg: {
    body: 'M32 8 C42 8 48 24 48 36 C48 46 40 54 32 54 C24 54 16 46 16 36 C16 24 22 8 32 8 Z',
    detail: ['M22 30 L28 34 L34 28 L42 32'],
    dark: ['M26 20 H38 V24 H26 Z'],
    glow: ['M32 42 C36 40 38 36 36 32 L32 24 L28 32 C26 36 28 40 32 42 Z'],
  },
  manaCrystal: {
    body: 'M32 6 L38 18 L52 22 L44 34 L48 52 L32 44 L16 52 L20 34 L12 22 L26 18 Z',
    detail: ['M32 14 V44', 'M24 20 L32 26 L40 20'],
    dark: ['M28 30 H36 V34 H28 Z'],
    glow: ['M32 34 L36 40 L32 44 L28 40 Z'],
  },
};

export const PIRATES_SHAPES: ShapeSetGeometry = {
  pawn: {
    body: 'M24 20 H40 V38 H46 V52 H18 V38 H24 Z',
    detail: ['M24 30 H40', 'M20 48 H44'],
    glow: ['M22 16 H42 V20 H22 Z'],
    dark: ['M26 22 H30 V26 H26 Z', 'M34 22 H38 V26 H34 Z'],
  },
  knight: {
    body: 'M16 52 V34 L26 28 V18 H40 V12 L50 18 V30 L44 36 V52 Z',
    detail: ['M28 40 H42', 'M42 24 H50'],
    glow: ['M32 8 L36 14 L32 18 Z'],
    dark: ['M36 24 H44 V28 H36 Z'],
  },
  shieldbearer: {
    body: 'M18 12 H46 L50 16 V32 L32 52 L14 32 V16 Z',
    detail: ['M20 26 H44', 'M32 16 V44'],
    glow: ['M30 22 L34 22 L34 26 L30 26 Z'],
    dark: ['M24 32 H40 V36 H24 Z'],
  },
  commander: {
    body: 'M14 52 L20 34 L10 22 L22 26 L32 8 L42 26 L54 22 L44 34 L50 52 Z',
    detail: ['M22 44 H42', 'M20 48 H44'],
    dark: ['M26 38 H38 V42 H26 Z'],
    glow: ['M32 24 L36 30 L32 36 L28 30 Z'],
  },
  striker: {
    body: 'M32 8 L50 16 L56 32 L44 50 L20 50 L8 32 L14 16 Z',
    detail: ['M32 18 L44 26 V36 L32 44 L20 36 V26 Z'],
    glow: ['M32 26 L38 32 L32 38 L26 32 Z'],
  },
  archer: {
    body: 'M28 10 L40 18 L38 28 L46 36 L50 52 H26 L28 38 L22 28 L20 18 Z',
    detail: ['M30 34 H42', 'M28 46 H46'],
    glow: ['M44 12 L56 10 L52 22 Z'],
  },
  priest: {
    body: 'M32 8 L38 24 L36 44 L50 54 H14 L28 44 L26 24 Z',
    detail: ['M32 16 V40', 'M22 50 H42'],
    dark: ['M26 26 H38 V32 H26 Z'],
    glow: ['M30 34 L34 34 L34 38 L30 38 Z'],
  },
  iceMage: {
    body: 'M32 6 L38 16 L50 14 L46 28 L56 34 L46 40 L48 54 L34 48 L32 58 L30 48 L16 54 L18 40 L8 34 L18 28 L14 14 L26 16 Z',
    detail: ['M32 20 V46', 'M20 34 H44'],
    glow: ['M32 28 L35 34 L32 42 L29 34 Z'],
  },
  dragon: {
    body: 'M14 52 L18 40 L30 32 L34 18 L46 12 L58 18 L48 26 L46 36 L40 44 L38 52 L32 46 L26 52 Z',
    detail: ['M44 22 L52 20', 'M30 40 L38 34'],
    dark: ['M48 16 H54 V20 H48 Z'],
    glow: ['M22 38 L28 30 L26 42 Z'],
  },
  egg: {
    body: 'M32 8 C42 8 48 24 48 36 C48 46 40 54 32 54 C24 54 16 46 16 36 C16 24 22 8 32 8 Z',
    detail: ['M24 32 L32 28 L40 32'],
    dark: ['M24 22 H40 V28 H24 Z'],
    glow: ['M32 42 C36 40 38 36 36 32 L32 24 L28 32 C26 36 28 40 32 42 Z'],
  },
  manaCrystal: {
    body: 'M32 6 L40 18 L54 24 L44 36 L48 54 L32 46 L16 54 L20 36 L10 24 L24 18 Z',
    detail: ['M32 14 V44', 'M24 18 L32 26 L40 18'],
    glow: ['M32 28 L36 34 L32 40 L28 34 Z'],
  },
};

export const ANIMALS_SHAPES: ShapeSetGeometry = {
  pawn: {
    body: 'M32 14 C40 14 44 22 42 30 L44 46 L46 54 H18 L20 46 L22 30 C20 22 24 14 32 14 Z',
    detail: ['M28 30 H36', 'M24 40 H40', 'M22 50 H42'],
    dark: ['M26 20 H30 V24 H26 Z', 'M34 20 H38 V24 H34 Z'],
  },
  knight: {
    body: 'M14 52 L20 40 L28 32 L30 18 L42 8 L52 12 L48 24 L42 32 L42 40 L44 52 Z',
    detail: ['M34 26 L42 22', 'M26 42 L36 38'],
    glow: ['M24 22 L30 16 L28 26 Z'],
  },
  shieldbearer: {
    body: 'M16 14 C24 8 40 8 48 14 L48 32 C48 44 38 52 32 54 C26 52 16 44 16 32 Z',
    detail: ['M22 24 H42', 'M32 16 V40'],
    dark: ['M26 28 H30 V32 H26 Z', 'M34 28 H38 V32 H34 Z'],
  },
  commander: {
    body: 'M18 52 C16 36 22 24 32 24 C42 24 48 36 46 52 Z',
    detail: ['M24 40 H40', 'M22 48 H42'],
    dark: ['M26 30 H30 V34 H26 Z', 'M34 30 H38 V34 H34 Z'],
    glow: ['M28 6 L36 6 L34 14 L30 14 Z', 'M26 10 L16 6 L20 16 Z', 'M38 10 L48 6 L44 16 Z'],
  },
  striker: {
    body: 'M32 8 C44 8 56 20 56 34 C56 44 46 54 32 56 C18 54 8 44 8 34 C8 20 20 8 32 8 Z',
    detail: ['M24 24 C26 22 30 22 32 24', 'M32 24 C34 22 38 22 40 24'],
    dark: ['M24 22 H28 V26 H24 Z', 'M36 22 H40 V26 H36 Z'],
    glow: ['M28 36 L32 32 L36 36 L32 42 Z'],
  },
  archer: {
    body: 'M20 52 L24 38 L30 30 L30 18 L38 14 L44 20 L42 34 L38 44 L36 52 Z',
    detail: ['M32 26 L40 28', 'M30 40 L38 42'],
    dark: ['M33 21 H37 V25 H33 Z'],
    glow: ['M44 12 L52 8 L50 18 Z'],
  },
  priest: {
    body: 'M32 10 C38 10 40 16 40 22 L44 40 L48 52 H16 L20 40 L24 22 C24 16 26 10 32 10 Z',
    detail: ['M26 38 H38', 'M22 48 H42'],
    dark: ['M26 24 H30 V28 H26 Z', 'M34 24 H38 V28 H34 Z'],
    glow: ['M30 6 L34 6 L33 14 L31 14 Z'],
  },
  iceMage: {
    body: 'M32 6 L38 16 L50 12 L48 28 L56 34 L46 40 L48 54 L34 48 L32 58 L30 48 L16 54 L18 40 L8 34 L16 28 L14 12 L26 16 Z',
    detail: ['M32 20 V46', 'M20 34 H44'],
    dark: ['M26 24 H30 V28 H26 Z', 'M34 24 H38 V28 H34 Z'],
    glow: ['M32 30 L35 36 L32 42 L29 36 Z'],
  },
  dragon: {
    body: 'M12 52 L18 38 L30 32 L34 18 L44 12 L56 16 L48 24 L46 34 L40 42 L40 52 L32 46 L26 52 Z',
    detail: ['M42 22 L50 20', 'M28 40 L36 36'],
    dark: ['M46 16 H52 V20 H46 Z'],
    glow: ['M22 36 L28 30 L26 40 Z'],
  },
  egg: {
    body: 'M32 8 C42 8 48 24 48 36 C48 46 40 54 32 54 C24 54 16 46 16 36 C16 24 22 8 32 8 Z',
    detail: ['M22 28 C26 32 34 30 38 26'],
    dark: ['M24 18 H28 V22 H24 Z', 'M36 18 H40 V22 H36 Z'],
    glow: ['M32 42 C36 40 38 36 36 32 L32 24 L28 32 C26 36 28 40 32 42 Z'],
  },
  manaCrystal: {
    body: 'M32 6 L40 18 L54 24 L44 36 L48 54 L32 46 L16 54 L20 36 L10 24 L24 18 Z',
    detail: ['M32 14 V44', 'M24 18 L32 26 L40 18'],
    glow: ['M32 28 L36 34 L32 40 L28 34 Z'],
  },
};

/** Все наборы форм по id. classic и neon сюда не входят — они не «новые». */
export const SHAPE_SETS_GEOMETRY: Record<ShapeSet, ShapeSetGeometry> = {
  fantasy: FANTASY_SHAPES,
  robots: ROBOTS_SHAPES,
  undead: UNDEAD_SHAPES,
  royal: ROYAL_SHAPES,
  ninja: NINJA_SHAPES,
  pirates: PIRATES_SHAPES,
  animals: ANIMALS_SHAPES,
};

/** Геометрия набора или null для classic/neon/неизвестных. */
export function shapesFor(skin: string): ShapeSetGeometry | null {
  return (SHAPE_SETS_GEOMETRY as Record<string, ShapeSetGeometry | undefined>)[skin] ?? null;
}
