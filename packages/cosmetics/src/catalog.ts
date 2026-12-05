import type { CosmeticItem, CosmeticType } from './types';

/**
 * Каталог косметики. Это НЕ фигуры и НЕ способности: предметы меняют только
 * внешний вид и не влияют на баланс, ману, урон или рейтинг.
 *
 * Цены: минимум 50, максимум 300 золота. Стартовые 100 золота позволяют
 * купить 1–2 предмета в первую неделю (плюс награды за партии и вход).
 */
export const COSMETIC_ITEMS: readonly CosmeticItem[] = [
  {
    id: 'board-graphite',
    type: 'board_skin',
    name: 'Графит',
    nameEn: 'Graphite',
    price: 50,
    rarity: 'common',
    description: 'Сдержанная графитовая доска — классика «Арсенала».',
    descriptionEn: 'Understated graphite board — the Arsenal classic.',
    board: { light: '#60665b', dark: '#424b44', accent: '#d9b168', border: '#565a52' },
  },
  {
    id: 'board-marble',
    type: 'board_skin',
    name: 'Мрамор',
    nameEn: 'Marble',
    price: 150,
    rarity: 'rare',
    description: 'Светлый мрамор с тёплой латунной подсветкой.',
    descriptionEn: 'Light marble with warm brass highlights.',
    board: { light: '#d6d1c2', dark: '#a9a494', accent: '#b98d4e', border: '#8a8574' },
  },
  {
    id: 'board-neon',
    type: 'board_skin',
    name: 'Неон',
    nameEn: 'Neon',
    price: 300,
    rarity: 'epic',
    description: 'Тёмная доска с бирюзовым неоном по клеткам.',
    descriptionEn: 'Dark board with turquoise neon squares.',
    board: { light: '#23454c', dark: '#122e34', accent: '#41f0cf', border: '#3bd8bd' },
  },
  {
    id: 'figures-classic',
    type: 'figure_skin',
    name: 'Классические фигуры',
    nameEn: 'Classic pieces',
    price: 50,
    rarity: 'common',
    description: 'Залитые силуэты фигур — как в первом сезоне.',
    descriptionEn: 'Solid silhouette pieces — as in the first season.',
    figures: 'classic',
  },
  {
    id: 'figures-neon',
    type: 'figure_skin',
    name: 'Неоновые фигуры',
    nameEn: 'Neon pieces',
    price: 200,
    rarity: 'rare',
    description: 'Контурные глифы со свечением в цвет армии.',
    descriptionEn: 'Outlined glyphs glowing in the army colour.',
    figures: 'neon',
  },
  {
    id: 'effect-particles',
    type: 'capture_effect',
    name: 'Частицы',
    nameEn: 'Particles',
    price: 50,
    rarity: 'common',
    description: 'Взятие рассыпается искрами ✦.',
    descriptionEn: 'A capture scatters into sparks ✦.',
    effect: 'particles',
  },
  {
    id: 'effect-flash',
    type: 'capture_effect',
    name: 'Вспышка',
    nameEn: 'Flash',
    price: 120,
    rarity: 'rare',
    description: 'Короткая вспышка на клетке взятия.',
    descriptionEn: 'A short flash on the captured square.',
    effect: 'flash',
  },
  {
    id: 'effect-wave',
    type: 'capture_effect',
    name: 'Волна',
    nameEn: 'Wave',
    price: 250,
    rarity: 'epic',
    description: 'Расходящаяся волна от места взятия.',
    descriptionEn: 'An expanding wave from the capture point.',
    effect: 'wave',
  },
  {
    id: 'emoji-classic',
    type: 'emoji_pack',
    name: 'Классические эмодзи',
    nameEn: 'Classic emoji',
    price: 50,
    rarity: 'common',
    description: 'Шесть спокойных реакций для партии.',
    descriptionEn: 'Six calm reactions for the game.',
    emojis: ['🙂', '😄', '😮', '😢', '🔥', '👏'],
  },
  {
    id: 'emoji-war',
    type: 'emoji_pack',
    name: 'Боевые эмодзи',
    nameEn: 'Battle emoji',
    price: 100,
    rarity: 'rare',
    description: 'Шесть реакций для напряжённых партий.',
    descriptionEn: 'Six reactions for tense games.',
    emojis: ['⚔️', '🛡️', '✨', '💥', '😤', '🤝'],
  },
  {
    id: 'emoji-gold',
    type: 'emoji_pack',
    name: 'Золотые эмодзи',
    nameEn: 'Golden emoji',
    price: 180,
    rarity: 'epic',
    description: 'Шесть реакций для победителей.',
    descriptionEn: 'Six reactions for winners.',
    emojis: ['👑', '💎', '🏆', '⭐', '🥇', '🤑'],
  },
] as const;

export const COSMETIC_ITEMS_BY_ID: ReadonlyMap<string, CosmeticItem> = new Map(
  COSMETIC_ITEMS.map((item) => [item.id, item]),
);

export const STARTING_GOLD = 100;
export const DAILY_BONUS_GOLD = 20;
export const GAME_GOLD_REWARDS: Readonly<Record<'win' | 'loss' | 'draw', number>> = {
  win: 10,
  loss: 3,
  draw: 5,
};

/** Самая дешёвая и самая дорогая покупка (инвариант магазина). */
export const MIN_COSMETIC_PRICE = Math.min(...COSMETIC_ITEMS.map((item) => item.price));
export const MAX_COSMETIC_PRICE = Math.max(...COSMETIC_ITEMS.map((item) => item.price));

export function getCosmeticItem(id: string): CosmeticItem | undefined {
  return COSMETIC_ITEMS_BY_ID.get(id);
}

export function itemsOfType(type: CosmeticType): CosmeticItem[] {
  return COSMETIC_ITEMS.filter((item) => item.type === type);
}
