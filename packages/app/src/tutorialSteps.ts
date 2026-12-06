import { defaultCatalog } from "@arsenal/catalog";
import { createTestState, validateArmy } from "@arsenal/rules-engine";
import type { ArmyUnit, Cast, GameEvent, GameState, Turn } from "@arsenal/rules-engine";

/**
 * Сценарий интерактивного обучения: 8 шагов на реальном движке.
 * Каждый шаг — позиция (createTestState) + валидатор действия игрока.
 * Никаких видео и картинок: всё проверяется через applyTurn/previewCasts.
 *
 * Цели подсветки заданы id, которые выставляются в DOM единым атрибутом
 * `data-tutorial-target` (см. tutorialHighlight.ts):
 *  - board — доска партии (Game), builder-board — доска конструктора;
 *  - square-<клетка>, piece-<клетка> — клетка и фигура на ней;
 *  - cmd-inspect / cmd-ability / cmd-confirm — основные кнопки действий;
 *  - piece-card-<тип> — карточка фигуры в каталоге конструктора;
 *  - confirm — кнопка «Подтвердить ход».
 * Цели из focus появляются позже (после выбора фигуры/хода), поэтому
 * spotlight переезжает на них, как только они видны.
 */

export interface TutorialValidation {
  /** Позиция до действия. */
  before: GameState;
  /** Позиция после действия (для шага с кастом — результат previewCasts). */
  after: GameState;
  /** Применённый ход (для шагов, где нужен полный ход). */
  turn?: Turn;
  /** События применённого хода. */
  events: GameEvent[];
  /** Собранные, но ещё не подтверждённые касты. */
  pendingCasts?: Cast[];
}

export interface BuilderTask {
  /** Стартовая армия задания. */
  army: ArmyUnit[];
  limit: number;
  /** Проверка результата в конструкторе. */
  isValid: (units: ArmyUnit[]) => boolean;
  /** Подсказка о текущем прогрессе задания. */
  progress: (units: ArmyUnit[]) => string;
}

export interface TutorialStep {
  id: number;
  /** Короткий заголовок шага. */
  title: string;
  /** Текст подсказки внизу экрана. */
  hint: string;
  /** id элемента `data-tutorial-target` для spotlight (доска, кнопка, карточка). */
  target: string;
  /**
   * Цели, появляющиеся только после действия игрока (кнопка «подтвердить ход»,
   * панель способности выбранной фигуры). Проверяются первыми: пока такой
   * элемент виден в DOM, подсветка стоит на нём.
   */
  focus?: string[];
  /** Клетки для подсветки (командиры, цели, клетки мата) — обводка + рамка. */
  highlights?: string[];
  /**
   * Дополнительные элементы, которые шаг называет в тексте (панель маны,
   * панель способности, кнопка меню). Используются DEV-самопроверкой: их
   * наличие в DOM проверяется на каждом шаге.
   */
  watches?: string[];
  /** Позиция-песочница шага (для игровых шагов). */
  state?: GameState;
  /** Задание конструктора (шаг 7). */
  builder?: BuilderTask;
  /** После хода игрока бот-сценарий отвечает первым легальным ходом. */
  autoReply?: boolean;
  validate: (v: TutorialValidation) => boolean;
}

const pieceTypeOf = (state: GameState, pieceId: string): string | undefined =>
  state.pieces.find((p) => p.id === pieceId)?.type;

const archerId = (state: GameState): string | undefined =>
  state.pieces.find((p) => p.type === "archer")?.id;

/* ── Позиции шагов ───────────────────────────────────────────────────────── */

// Шаг 1: мат в 1 — дракон перекрывает восьмую горизонталь.
const mateInOne = createTestState([
  { type: "commander", color: "white", square: "f7" },
  { type: "dragon", color: "white", square: "g5" },
  { type: "commander", color: "black", square: "h8" },
]);

// Шаг 2: просто походить конём.
const knightStep = createTestState([
  { type: "commander", color: "white", square: "e1" },
  { type: "knight", color: "white", square: "g1" },
  { type: "commander", color: "black", square: "e8" },
  { type: "pawn", color: "black", square: "a7" },
  { type: "pawn", color: "black", square: "b7" },
]);

// Шаг 3: взятие конём с одновременным шахом.
const captureCheckStep = createTestState([
  { type: "commander", color: "white", square: "e1" },
  { type: "knight", color: "white", square: "h6" },
  { type: "commander", color: "black", square: "h8" },
  { type: "striker", color: "black", square: "f7" },
]);

// Шаг 4: выстрел лучника за 2 маны.
const manaStep = createTestState(
  [
    { type: "commander", color: "white", square: "a1" },
    { type: "archer", color: "white", square: "d4" },
    { type: "commander", color: "black", square: "h8" },
    { type: "pawn", color: "black", square: "d6" },
  ],
  { mana: { white: 2, black: 0 } },
);

// Шаг 5: лучник на перезарядке — ходим другой фигурой, КД тикает.
const cooldownStep = createTestState(
  [
    { type: "commander", color: "white", square: "a1" },
    { type: "archer", color: "white", square: "d4", cooldowns: { shot: 2 } },
    { type: "knight", color: "white", square: "b1" },
    { type: "commander", color: "black", square: "h8" },
    { type: "pawn", color: "black", square: "d6" },
  ],
  { mana: { white: 5, black: 0 } },
);

// Шаг 6: свободные касты — способность и ход в одном ходу.
const freeCastsStep = createTestState(
  [
    { type: "commander", color: "white", square: "a1" },
    { type: "archer", color: "white", square: "d4" },
    { type: "knight", color: "white", square: "g1" },
    { type: "commander", color: "black", square: "h8" },
    { type: "pawn", color: "black", square: "d6" },
  ],
  { mana: { white: 2, black: 0 } },
);

// Шаг 7: армия весом 22 при лимите 24 — замена пехотинца на лучника (+2).
const builderArmy: ArmyUnit[] = [
  { type: "commander", square: "e1" },
  { type: "dragon", square: "d1" },
  { type: "iceMage", square: "c1" },
  { type: "priest", square: "f1" },
  { type: "striker", square: "b1" },
  { type: "pawn", square: "a2" },
  { type: "pawn", square: "b2" },
  { type: "pawn", square: "c2" },
];
const builderLimit = 24;
const initialPawns = builderArmy.filter((unit) => unit.type === "pawn").length;

// Шаг 8: финал — заморозить защитника и поставить мат драконом.
const finalPuzzle = createTestState(
  [
    { type: "commander", color: "white", square: "f7" },
    { type: "dragon", color: "white", square: "g5" },
    { type: "iceMage", color: "white", square: "f4" },
    { type: "commander", color: "black", square: "h8" },
    { type: "striker", color: "black", square: "h6" },
  ],
  { mana: { white: 3, black: 0 } },
);

/* ── Валидаторы ──────────────────────────────────────────────────────────── */

const isCheckmate = (v: TutorialValidation): boolean =>
  v.after.status === "checkmate" && v.after.winner === "white";

const builderTask: BuilderTask = {
  army: builderArmy,
  limit: builderLimit,
  isValid: (units) =>
    units.length === builderArmy.length &&
    units.some((unit) => unit.type === "archer") &&
    units.filter((unit) => unit.type === "pawn").length < initialPawns &&
    validateArmy(units, "white", builderLimit, defaultCatalog).length === 0,
  progress: (units) => {
    const weight = units.reduce(
      (sum, unit) => sum + (defaultCatalog.pieces.find((p) => p.type === unit.type)?.weight ?? 0),
      0,
    );
    const hasArcher = units.some((unit) => unit.type === "archer");
    if (!hasArcher) return `Вес ${weight}/${builderLimit} · лучника в армии пока нет`;
    return `Вес ${weight}/${builderLimit} · лучник есть`;
  },
};

export const tutorialSteps: TutorialStep[] = [
  {
    id: 1,
    title: "Мат",
    hint: "Поставь мат командиру за один ход. Присмотрись к дракону — он бьёт далеко по прямой.",
    target: "board",
    highlights: ["f7", "h8"],
    watches: ["mana"],
    state: mateInOne,
    validate: isCheckmate,
  },
  {
    id: 2,
    title: "Ходы",
    hint: "Походи конём: выбери фигуру и свободную клетку.",
    target: "board",
    focus: ["cmd-confirm", "confirm"],
    highlights: ["g1"],
    watches: ["selected-panel"],
    state: knightStep,
    validate: (v) => !!v.turn && pieceTypeOf(v.before, v.turn.move.pieceId) === "knight",
  },
  {
    id: 3,
    title: "Взятие и шах",
    hint: "Возьми фигуру — и заодно дай шах командиру.",
    target: "board",
    focus: ["cmd-confirm", "confirm"],
    highlights: ["h6", "f7", "h8"],
    watches: ["selected-panel"],
    state: captureCheckStep,
    validate: (v) =>
      v.events.some((event) => event.type === "capture") &&
      v.events.some((event) => event.type === "check"),
  },
  {
    id: 4,
    title: "Мана",
    hint: "Скастуй выстрел лучника (2 маны): выбери лучника, затем способность и цель.",
    target: "board",
    focus: ["cmd-ability", "cmd-confirm"],
    highlights: ["d4", "d6"],
    watches: ["mana", "selected-panel"],
    state: manaStep,
    validate: (v) => {
      const id = archerId(v.before);
      const shot = v.pendingCasts?.find((cast) => cast.pieceId === id && cast.abilityId === "shot");
      return !!shot && v.after.mana.white < v.before.mana.white;
    },
  },
  {
    id: 5,
    title: "Куладаун",
    hint: "Походи другой фигурой, чтобы увидеть, как КД лучника уменьшается.",
    target: "board",
    focus: ["cmd-confirm", "confirm"],
    highlights: ["d4", "b1"],
    watches: ["selected-panel"],
    state: cooldownStep,
    autoReply: true,
    validate: (v) => {
      const id = archerId(v.before);
      if (!v.turn || !id || v.turn.move.pieceId === id) return false;
      const before = v.before.pieces.find((p) => p.id === id)?.cooldowns["shot"] ?? 0;
      const after = v.after.pieces.find((p) => p.id === id)?.cooldowns["shot"] ?? 0;
      return before > 0 && after < before;
    },
  },
  {
    id: 6,
    title: "Свободные касты",
    hint: "За один ход скастуй способность и походи фигурой.",
    target: "board",
    focus: ["cmd-ability", "cmd-confirm"],
    highlights: ["d4", "d6"],
    watches: ["selected-panel"],
    state: freeCastsStep,
    validate: (v) => !!v.turn && v.turn.casts.length >= 1,
  },
  {
    id: 7,
    title: "Конструктор",
    hint: "Замени пехотинца на лучника, уложившись в вес: выбери лучника в каталоге и поставь его на место пехотинца.",
    target: "piece-card-archer",
    watches: ["builder-board", "weight-meter", "mirror"],
    builder: builderTask,
    validate: () => false,
  },
  {
    id: 8,
    title: "Финал",
    hint: "Найди мат за 1 ход: заморозь защитника, а потом ударь драконом.",
    target: "board",
    focus: ["cmd-ability", "cmd-confirm"],
    highlights: ["f4", "h6", "g7"],
    watches: ["mana", "selected-panel"],
    state: finalPuzzle,
    validate: isCheckmate,
  },
];

export const tutorialStepCount = tutorialSteps.length;
