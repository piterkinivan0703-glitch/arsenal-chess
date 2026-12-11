import { defaultCatalog, getEntry } from "@arsenal/catalog";
import { createTestState, listMoves, validateArmy } from "@arsenal/rules-engine";
import type { ArmyUnit, Cast, GameEvent, GameState, Turn } from "@arsenal/rules-engine";
import { abilityRangeSquares } from "./abilityGeometry";

/**
 * Сценарий интерактивного обучения: 7 шагов на реальном движке.
 *
 * Шаг = позиция (createTestState) + валидатор. Но подсказка внутри шага
 * ДИНАМИЧЕСКАЯ: шаг состоит из фаз (TutorialPhase), и подсветка считается по
 * ТЕКУЩЕЙ фазе, а не по статичному полю:
 *
 *  - single     — одна цель (фигура, клетка, кнопка);
 *  - all-moves  — все легальные ходы выбранной фигуры (listMoves(state,pending));
 *  - target-only— ровно одна клетка (например, f7), даже если ходов больше;
 *  - range+target — диапазон способности (abilityRangeSquares, фиолетовые
 *    клетки «куда достаёт») + отдельная яркая цель.
 *
 * Фаза переключается ТОЛЬКО действием игрока (trigger): клик по фигуре,
 * кнопка способности, клетка, кнопка UI, применение каста. Значит подсветка
 * всегда описывает следующий правильный шаг и «прыгает» синхронно с игрой,
 * а не висит на стартовых клетках до конца этапа.
 *
 * Цели подсветки — `data-tutorial-target` (Game.tsx / Builder.tsx):
 *  - board — доска партии (Game), builder-board — доска конструктора;
 *  - square-<клетка>, piece-<клетка> — клетка и фигура на ней;
 *  - cmd-ability / cmd-confirm — кнопка способности и «Подтвердить ход»;
 *  - piece-card-<тип> — карточка фигуры в каталоге конструктора.
 */

export type TutorialPhaseMode = "single" | "all-moves" | "target-only" | "range+target";

export type TutorialPhaseTrigger =
  | "figure-selected"
  | "ability-activated"
  | "square-selected"
  | "button-clicked"
  | "cast-applied";

export interface TutorialPhase {
  mode: TutorialPhaseMode;
  /** data-tutorial-target текущей фазы (piece-<квадрат>, square-<квадрат>, cmd-*). */
  target?: string;
  /** Доп. текст: перекрывает step.hint, пока фаза активна. */
  hint?: string;
  trigger: TutorialPhaseTrigger;
  /**
   * Для all-moves: чьи ходы показывать. Без id берётся фигура из target
   * (`piece-d4`) или выбранная игроком.
   */
  pieceSquare?: string;
  /** Для range+target: квадрат, с которого строится диапазон способности. */
  sourceSquare?: string;
  /** Для range+target: клетка-цель, которую подсвечиваем ярче диапазона. */
  markSquare?: string;
}

/**
 * Действие игрока, которым листается фаза. `type` совпадает с
 * TutorialPhaseTrigger, остальные поля — контекст (какая фигура/клетка).
 */
export interface TutorialTriggerEvent {
  type: TutorialPhaseTrigger;
  pieceId?: string;
  pieceType?: string;
  square?: string;
  id?: string;
}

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
  /**
   * Клетка-цель задания (первый пехотинец): на неё ставится подсветка фазы
   * drag&drop. null — подсказка не может её вычислить.
   */
  targetSquare?: string | null;
}

export interface TutorialStep {
  id: number;
  /** Короткий заголовок шага. */
  title: string;
  /** Базовый текст подсказки (перекрывается hint фазы). */
  hint: string;
  /** Цель «по умолчанию» — доска или карточка каталога (для самопроверки). */
  target: string;
  /**
   * Цели, которые вызываются в тексте и проверяются DEV-самопроверкой
   * (панель маны/способностей, кнопка меню). В фазах они не участвуют.
   */
  watches?: string[];
  /** Позиция-песочница шага (для игровых шагов). */
  state?: GameState;
  /** Задание конструктора (шаг «Конструктор»). */
  builder?: BuilderTask;
  /** Фазы подсветки: первая фаза — стартовая. */
  phases: TutorialPhase[];
  /**
   * Клетки-метки ТЕКУЩЕЙ фазы. Поле не задаётся в сценарии руками: его
   * подставляет TutorialOverlay из phaseMarks() — так spotlight и кольца
   * считаются по одной и той же фазе.
   */
  marks?: readonly string[];
  /** Главная клетка фазы (обводится ярче): цель на фоне диапазона. */
  markSquare?: string | null;
  validate: (v: TutorialValidation) => boolean;
}

const pieceTypeOf = (state: GameState, pieceId: string): string | undefined =>
  state.pieces.find((p) => p.id === pieceId)?.type;

const archerId = (state: GameState): string | undefined =>
  state.pieces.find((p) => p.type === "archer")?.id;

/** Клетка фигуры по id (для построения цели piece-<квадрат>). */
const squareOf = (state: GameState, pieceId: string | undefined): string | undefined =>
  pieceId ? state.pieces.find((p) => p.id === pieceId)?.square : undefined;

/* ── Позиции шагов ───────────────────────────────────────────────────────── */

// Шаг 1: мат в 1 — дракон перекрывает восьмую горизонталь.
const mateInOne = createMateState();

function createMateState(): GameState {
  return createTestState([
    { type: "commander", color: "white", square: "f7" },
    { type: "dragon", color: "white", square: "g5" },
    { type: "commander", color: "black", square: "h8" },
  ]);
}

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

// Шаг 5 (бывший 6): свободные касты — способность и ход в одном ходу.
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

// Шаг 6 (бывший 7): армия весом 22 при лимите 24 — замена пехотинца на лучника (+2).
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
/** Первый пехотинец армии — его место занимает лучник (клетка задания). */
const builderTargetSquare = builderArmy.find((unit) => unit.type === "pawn")?.square ?? null;

// Шаг 7 (бывший 8): финал — заморозить защитника и поставить мат драконом.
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
  targetSquare: builderTargetSquare,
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

/* ── Шаги ────────────────────────────────────────────────────────────────── */

export const tutorialSteps: TutorialStep[] = [
  {
    id: 1,
    title: "Мат",
    hint: "Поставь мат командиру за один ход. Присмотрись к дракону — он бьёт далеко по прямой.",
    target: "board",
    watches: ["mana"],
    state: mateInOne,
    phases: [
      // Старт: ТОЛЬКО дракон. Командиры f7/h8 в этой фазе не подсвечены —
      // иначе непонятно, какую фигуру вести.
      { mode: "single", target: "piece-g5", trigger: "figure-selected" },
      { mode: "all-moves", pieceSquare: "g5", hint: "tutorial.anyHighlightedSquare", trigger: "square-selected" },
      { mode: "single", target: "cmd-confirm", trigger: "button-clicked" },
    ],
    validate: isCheckmate,
  },
  {
    id: 2,
    title: "Ходы",
    hint: "Походи конём: выбери фигуру и свободную клетку.",
    target: "board",
    watches: ["selected-panel"],
    state: knightStep,
    phases: [
      { mode: "single", target: "piece-g1", trigger: "figure-selected" },
      { mode: "all-moves", pieceSquare: "g1", hint: "tutorial.anyHighlightedSquare", trigger: "square-selected" },
      { mode: "single", target: "cmd-confirm", trigger: "button-clicked" },
    ],
    validate: (v) => !!v.turn && pieceTypeOf(v.before, v.turn.move.pieceId) === "knight",
  },
  {
    id: 3,
    title: "Взятие и шах",
    hint: "Возьми фигуру — и заодно дай шах командиру.",
    target: "board",
    watches: ["selected-panel"],
    state: captureCheckStep,
    phases: [
      // Только конь: стартовая подсветка f7/h8 сбивала с толку.
      { mode: "single", target: "piece-h6", trigger: "figure-selected" },
      // И только f7 — не все ходы коня (f5/g4/g8).
      { mode: "target-only", target: "square-f7", trigger: "square-selected" },
      { mode: "single", target: "cmd-confirm", trigger: "button-clicked" },
    ],
    validate: (v) =>
      v.events.some((event) => event.type === "capture") &&
      v.events.some((event) => event.type === "check"),
  },
  {
    id: 4,
    title: "Мана",
    hint: "Скастуй выстрел лучника (2 маны): выбери лучника, затем способность и цель. После использования способность перезаряжается 2 хода — это кулдаун (КД).",
    target: "board",
    watches: ["mana", "selected-panel"],
    state: manaStep,
    phases: [
      { mode: "single", target: "piece-d4", trigger: "figure-selected" },
      { mode: "single", target: "cmd-ability", trigger: "ability-activated" },
      {
        mode: "range+target",
        sourceSquare: "d4",
        markSquare: "d6",
        hint: "tutorial.rangeExplanation",
        trigger: "square-selected",
      },
      { mode: "single", target: "cmd-confirm", trigger: "button-clicked" },
    ],
    validate: (v) => {
      const id = archerId(v.before);
      const shot = v.pendingCasts?.find((cast) => cast.pieceId === id && cast.abilityId === "shot");
      return !!shot && v.after.mana.white < v.before.mana.white;
    },
  },
  {
    id: 5,
    title: "Свободные касты",
    hint: "За один ход скастуй способность и походи фигурой.",
    target: "board",
    watches: ["selected-panel"],
    state: freeCastsStep,
    phases: [
      { mode: "single", target: "piece-d4", trigger: "figure-selected" },
      { mode: "single", target: "cmd-ability", trigger: "ability-activated" },
      // Пешка d6 исчезает после выстрела — подсветка гаснет вместе с ней.
      { mode: "target-only", target: "square-d6", trigger: "cast-applied" },
      {
        mode: "all-moves",
        pieceSquare: "d4",
        target: "piece-d4",
        hint: "tutorial.anyPlayableSquare",
        trigger: "square-selected",
      },
      { mode: "single", target: "cmd-confirm", trigger: "button-clicked" },
    ],
    validate: (v) => !!v.turn && v.turn.casts.length >= 1,
  },
  {
    id: 6,
    title: "Конструктор",
    hint: "Замени пехотинца на лучника, уложившись в вес: выбери лучника в каталоге и поставь его на место пехотинца.",
    target: "piece-card-archer",
    watches: ["builder-board", "weight-meter", "mirror"],
    builder: builderTask,
    phases: [
      { mode: "single", target: "piece-card-archer", trigger: "figure-selected" },
      {
        mode: "target-only",
        target: `square-${builderTargetSquare ?? "a2"}`,
        hint: "tutorial.builderDrop",
        trigger: "cast-applied",
      },
    ],
    // Шаг завершается не валидатором хода, а isValid армии (см. Tutorial.tsx).
    validate: () => false,
  },
  {
    id: 7,
    title: "Финал",
    hint: "Найди мат за 1 ход: заморозь защитника, а потом ударь драконом.",
    target: "board",
    watches: ["mana", "selected-panel"],
    state: finalPuzzle,
    phases: [
      // Только маг: h6/g7 в стартовой подсветке были лишними.
      { mode: "single", target: "piece-f4", trigger: "figure-selected" },
      { mode: "single", target: "cmd-ability", trigger: "ability-activated" },
      // После заморозки защитник h6 пропадает с подсветки (cast-applied).
      { mode: "target-only", target: "square-h6", trigger: "cast-applied" },
      { mode: "single", target: "piece-g5", trigger: "figure-selected" },
      { mode: "all-moves", pieceSquare: "g5", hint: "tutorial.anyHighlightedSquare", trigger: "square-selected" },
      { mode: "single", target: "cmd-confirm", trigger: "button-clicked" },
    ],
    validate: isCheckmate,
  },
];

export const tutorialStepCount = tutorialSteps.length;

/**
 * Правильная правка задания «Конструктор»: в армии РОВНО на один пехотинец
 * меньше (на клетке задания), на его месте — лучник, все прочие фигуры на
 * своих клетках. Любое иное изменение армии — ошибка с откатом.
 */
export function isBuilderReplacement(
  units: ArmyUnit[],
  task: BuilderTask,
): boolean {
  const target = task.targetSquare;
  if (!target) return false;
  if (units.length !== task.army.length) return false;
  const atTarget = units.filter((unit) => unit.square === target);
  if (atTarget.length !== 1 || atTarget[0]!.type !== "archer") return false;
  const expectedRest = task.army
    .filter((unit) => unit.square !== target)
    .map((unit) => `${unit.square}:${unit.type}`)
    .sort();
  const actualRest = units
    .filter((unit) => unit.square !== target)
    .map((unit) => `${unit.square}:${unit.type}`)
    .sort();
  return expectedRest.length === actualRest.length &&
    expectedRest.every((entry, index) => entry === actualRest[index]);
}

/* ── Помощники фаз (используются оверлеем и тестами) ─────────────────────── */

/** Текущая фаза шага; за последней фазой держим последнюю (на случай лишних кликов). */
export function phaseAt(step: TutorialStep, index: number): TutorialPhase {
  const list = step.phases;
  const safe = Math.max(0, Math.min(index, list.length - 1));
  return list[safe] ?? { mode: "single", target: step.target, trigger: "button-clicked" };
}

/** Подсказка шага с учётом фазы (фаза может уточнить текст). */
export function hintOf(step: TutorialStep, index: number): string {
  return phaseAt(step, index).hint ?? step.hint;
}

export interface MarksInput {
  state: GameState;
  pending: Cast[];
  /** Выбранная фигура (id) — для all-moves без pieceSquare. */
  selected?: string | null;
}

/**
 * Клетки-метки для текущей фазы: то, что оверлей обводит кольцами.
 *
 *  - all-moves     → listMoves(state, pending) выбранной фигуры (легальные ходы,
 *                    с учётом уже собранных кастов);
 *  - target-only   → ровно одна клетка (никогда не «все ходы»);
 *  - range+target  → диапазон способности из abilityRangeSquares + цель;
 *  - single        → клетка/фигура из target (piece-<клетка> или square-<клетка>).
 *
 * Появление/исчезновение фигуры меняет входной state — метки пересчитываются,
 * поэтому после каста (пешка уничтожена) подсветка гаснет сама.
 */
export function phaseMarks(step: TutorialStep, index: number, input: MarksInput): string[] {
  const phase = phaseAt(step, index);
  const { state, pending } = input;
  const target = phase.target;
  const squareFromTarget = (id: string | undefined): string | undefined => {
    const match = id?.match(/^(?:piece|square)-([a-h][1-8])$/);
    return match?.[1] ?? (id && /^[a-h][1-8]$/.test(id) ? id : undefined);
  };

  const order = (squares: string[]): string[] =>
    [...new Set(squares)].sort((a, b) => {
      const fa = a.charCodeAt(0) - 97;
      const fb = b.charCodeAt(0) - 97;
      return fa !== fb ? fa - fb : Number(a[1]) - Number(b[1]);
    });

  if (phase.mode === "target-only") {
    const square = phase.markSquare ?? squareFromTarget(target);
    return square ? [square] : [];
  }

  if (phase.mode === "range+target") {
    const source = phase.sourceSquare ?? squareFromTarget(target);
    const piece = source ? state.pieces.find((p) => p.square === source) : undefined;
    const definition = piece ? defaultCatalog.pieces.find((p) => p.type === piece.type) : undefined;
    const ability = definition?.abilities[0];
    // Диапазон — ровно тот, что рисует доска партии: по описанию из
    // энциклопедии (у выстрела «1–3 клетки по прямой или диагонали» →
    // 8 направлений × 3 = 24 фиолетовые клетки; у заморозки «радиус 3»).
    const entry = piece ? getEntry(piece.type) : null;
    const documented = entry?.ability?.range ?? "";
    const range = piece && ability ? abilityRangeSquares(piece.square, ability, documented) : [];
    // Цель способности обязана быть в метках, даже если попала в диапазон
    // (d6 — вертикаль от d4): отдельное яркое кольцо поверх фиолетовых клеток.
    const mark = phase.markSquare ?? squareFromTarget(target);
    return order([...range, ...(mark ? [mark] : [])]);
  }

  if (phase.mode === "all-moves") {
    const source = phase.pieceSquare ?? squareFromTarget(target);
    const piece =
      (source ? state.pieces.find((p) => p.square === source) : undefined) ??
      (input.selected ? state.pieces.find((p) => p.id === input.selected) : undefined);
    if (!piece) return [];
    return order(listMoves(state, pending).filter((move) => move.pieceId === piece.id).map((move) => move.to));
  }

  // single: клетка/фигура-цель, если фаза адресует доску.
  const square = squareFromTarget(target);
  return square ? [square] : [];
}
