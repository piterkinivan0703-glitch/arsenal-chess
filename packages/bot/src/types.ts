import type { Cast, Move } from "@arsenal/rules-engine";

/** Уровни сложности бота. */
export type BotLevel = "novice" | "casual" | "tactician" | "master" | "grandmaster";

/** Ход, выбранный ботом: те же данные, что принимает applyTurn. */
export interface BotMove {
  casts: Cast[];
  move: Move | null;
}

/** Метаданные уровня — используются UI (карточки выбора сложности) и воркером. */
export interface BotProfile {
  level: BotLevel;
  /** Название уровня на русском. */
  name: string;
  /** Краткое описание стратегии. */
  description: string;
  /** Иконка сложности (юникод-символ). */
  icon: string;
  /** Сложность 1..5 — для индикатора в карточке. */
  difficulty: 1 | 2 | 3 | 4 | 5;
  /** Бюджет времени на ход по умолчанию, мс. */
  timeLimitMs: number;
}

export const BOT_LEVELS: Record<BotLevel, BotProfile> = {
  novice: {
    level: "novice",
    name: "Новичок",
    description: "Ходит случайно, но любит брать фигуры. Первый спарринг.",
    icon: "◇",
    difficulty: 1,
    timeLimitMs: 300,
  },
  casual: {
    level: "casual",
    name: "Любитель",
    description: "Считает материал на один ход вперёд и забирает выгодное.",
    icon: "◆",
    difficulty: 2,
    timeLimitMs: 500,
  },
  tactician: {
    level: "tactician",
    name: "Тактик",
    description: "Просчитывает три полухода и находит тактические удары.",
    icon: "✦",
    difficulty: 3,
    timeLimitMs: 900,
  },
  master: {
    level: "master",
    name: "Мастер",
    description: "Четыре полухода, порядок ходов и жертвы ради инициативы.",
    icon: "✧",
    difficulty: 4,
    timeLimitMs: 1600,
  },
  grandmaster: {
    level: "grandmaster",
    name: "Гроссмейстер",
    description: "Итеративное углубление до пяти полуходов в пределах времени.",
    icon: "✳",
    difficulty: 5,
    timeLimitMs: 2400,
  },
};

export const BOT_LEVEL_ORDER: BotLevel[] = ["novice", "casual", "tactician", "master", "grandmaster"];
