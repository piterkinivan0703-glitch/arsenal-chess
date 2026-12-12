import { defaultCatalog, getEntry } from "@arsenal/catalog";
import { applyTurn, createTestState, validateArmy } from "@arsenal/rules-engine";
import { compareSquares, legalMovesForPiece, legalMovesForSelected } from "./legalMoves";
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

export type TutorialPhaseMode =
  | "single"
  | "all-moves"
  /**
   * Как all-moves, но в кольцах ТОЛЬКО ходы, которые сразу ставят мат
   * (`applyTurn` → status "checkmate"). Используется в задачах «мат в 1 ход»:
   * этап «Мат» и финал. Игрок не может ткнуться в не-матующий ход и застрять.
   */
  | "mate-moves"
  | "target-only"
  | "range+target";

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
  /**
   * Для all-moves: id фигуры (устойчив к перемещению фигуры по доске).
   * Приоритетнее pieceSquare; если не задан — фигура ищется по клетке.
   */
  pieceId?: string;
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

// Шаг 4: выстрел лучника за 3 маны (баланс task 29; было 2).
const manaStep = createTestState(
  [
    { type: "commander", color: "white", square: "a1" },
    { type: "archer", color: "white", square: "d4" },
    { type: "commander", color: "black", square: "h8" },
    { type: "pawn", color: "black", square: "d6" },
  ],
  { mana: { white: 3, black: 0 } },
);

// Шаг 5 (бывший 7): армия весом 21 / лимит 24 — замена пехотинца на лучника (+2).
// Вес пересчитан под task 29: дракон 8 + маг льда 4 + жрец 4 + стрелок 2 + 3 пешки = 21.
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

// Шаг 6 (бывший 8): финал — заморозить защитника и поставить мат драконом.
// Защитник — жрец h6: он бьёт g7 по диагонали, поэтому без заморозки ход
// драконом на g7 не матует (дракона съедят). С заморозкой матуют все три
// удара дракона: g7, g8 и h6. Маг f4 достаёт до h6 — радиус заморозки 2.
const finalPuzzle = createTestState(
  [
    { type: "commander", color: "white", square: "f7" },
    { type: "dragon", color: "white", square: "g5" },
    { type: "iceMage", color: "white", square: "f4" },
    { type: "commander", color: "black", square: "h8" },
    { type: "priest", color: "black", square: "h6" },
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
      // Только МАТУЮЩИЕ ходы: в этой позиции их несколько (у командира h8
      // зажаты все поля), поэтому подсвечиваем все — любой из них засчитается.
      { mode: "mate-moves", pieceSquare: "g5", hint: "tutorial.mateMoves", trigger: "square-selected" },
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
    hint: "Скастуй выстрел лучника (2 маны) и походи им же в одном ходу: выбери лучника, способность и цель, затем клетку хода. После использования способность перезаряжается 2 хода — это кулдаун (КД).",
    target: "board",
    watches: ["mana", "selected-panel"],
    state: manaStep,
    phases: [
      // 1) Выбор лучника: только d4 (пешки d6 в подсветке нет).
      { mode: "single", target: "piece-d4", trigger: "figure-selected" },
      // 2) Способность «Выстрел»: spotlight на кнопке.
      { mode: "single", target: "cmd-ability", trigger: "ability-activated" },
      // 3) Выбор цели способности: кольцо только на d6, диапазон рисует сама
      //    доска. Клик по d6 — это КАСТ (addCast), а не ход, поэтому фаза
      //    переключается триггером cast-applied, а не square-selected.
      {
        mode: "range+target",
        sourceSquare: "d4",
        markSquare: "d6",
        hint: "tutorial.rangeExplanation",
        trigger: "cast-applied",
      },
      // 4) Каст применён: снова выбираем лучника — он может походить в этом же
      //    ходу (движок Xx разрешает move после каста: listMoves(d4) = c3/c5/e3/e5).
      //    Цель фазы — доска (всегда в DOM), а лучник d4 обведён ярким кольцом:
      //    piece-d4 как spotlight-цель пропадал на кадр, пока лучник не выбран.
      { mode: "single", target: "board", markSquare: "d4", trigger: "figure-selected" },
      // 5) Ходы лучника: точки только его клеток, d6 гаснет (пешки больше нет).
      //    Spotlight — на доске: после подтверждения хода фигура уходит с d4
      //    раньше, чем обучение переключает шаг, и piece-d4 мигал бы «нет цели».
      //    Триггер — square-selected: фаза ждёт КЛИК ПО КЛЕТКЕ ХОДА и после
      //    него уступает место подтверждению. С figure-selected она навсегда
      //    застревала: игрок уже выбрал лучника на предыдущей фазе, повторного
      //    figure-selected не будет, и хинт «можно пойти» висел после выбора.
      {
        mode: "all-moves",
        pieceSquare: "d4",
        target: "board",
        hint: "tutorial.anyPlayableSquare",
        trigger: "square-selected",
      },
      // 6) Подтверждение хода.
      { mode: "single", target: "cmd-confirm", trigger: "square-selected" },
    ],
    /*
     * Шаг засчитывается только КОМБО: каст выстрела (2 маны) и ход в одном
     * ходу. Раньше это были два разных шага («Мана» и «Свободные касты»),
     * и этап 5 дублировал этап 4 — теперь один шаг.
     */
    validate: (v) => {
      const id = archerId(v.before);
      // Каст именно выстрела лучника (2 маны) — и в том же ходу ход ИМ ЖЕ.
      const shot = v.turn?.casts.some(
        (cast) => cast.pieceId === id && cast.abilityId === "shot",
      );
      return !!v.turn && !!shot && v.turn.move.pieceId === id &&
        v.after.mana.white < v.before.mana.white;
    },
  },
  {
    id: 5,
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
    id: 6,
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
      // После заморозки h6 у дракона три матующих удара (g7/g8/h6) — показываем
      // только их; заморозка уходит в applyTurn как casts вместе с ходом.
      { mode: "mate-moves", pieceSquare: "g5", hint: "tutorial.mateMovesFinal", trigger: "square-selected" },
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
    [...new Set(squares)].sort(compareSquares);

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
    // Диапазон считаем, чтобы знать геометрию способности, но кольцами его НЕ
    // обводим: доска партии сама красит эти клетки фиолетовым
    // (.ability-range-empty / .ability-range-valid). Раньше диапазон уходил в
    // marks, и на экране появлялись десятки ярких колец «как цели» вместо
    // одной настоящей цели (d6 у выстрела, h6 у заморозки).
    const range = piece && ability ? abilityRangeSquares(piece.square, ability, documented) : [];
    const mark = phase.markSquare ?? squareFromTarget(target);
    // Проверка целостности: цель способности должна попадать в её диапазон
    // (если способность есть на доске). Не влияет на рендер — только гарантия,
    // что мы не подсвечиваем клетку вне зоны действия.
    const inRange = !piece || !ability || range.length === 0 || !mark || range.includes(mark);
    if (!inRange) return [];
    return mark ? [mark] : [];
  }

  if (phase.mode === "all-moves" || phase.mode === "mate-moves") {
    /*
     * Чьи ходы показываем — общий резолв для all-moves и mate-moves.
     *
     * Фигура фазы: pieceId → pieceSquare → target вида piece-<клетка>.
     * Если у фазы ничего не задано — текущий выбор игрока.
     * Ходы берём ИЗ ЕДИНОГО ИСТОЧНИКА (legalMoves*), того же, что точки
     * .move-dot на доске. Если фигуру не нашли — ПУСТО (никаких «всех ходов»).
     */
    const source = phase.pieceSquare ?? squareFromTarget(target);
    const resolveMoves = (): string[] | null => {
      if (phase.pieceId) return legalMovesForPiece(state, pending, phase.pieceId);
      if (source) return legalMovesForSelected(state, pending, { square: source });
      if (input.selected) return legalMovesForSelected(state, pending, { pieceId: input.selected });
      return null;
    };
    const moves = resolveMoves();
    if (!moves) return [];

    if (phase.mode === "mate-moves") {
      /*
       * Только матующие ходы: применяем каждый ход движком и оставляем те,
       * после которых партия сразу завершена победой (status "checkmate").
       *
       * Никакой собственной «шахматной» логики здесь нет — решение принимает
       * движок (applyTurn выставляет status/winner). Важно: касты, собранные
       * в этом ходу (например, заморозка в финале), передаются в applyTurn
       * вместе с ходом — иначе мат «не считается» и колец не будет вовсе.
       */
      const winning = moves.filter((to) => {
        const pieceId = phase.pieceId ?? (source ? state.pieces.find((p) => p.square === source)?.id : undefined) ?? input.selected ?? undefined;
        if (!pieceId) return false;
        const result = applyTurn(state, {
          casts: pending,
          move: { pieceId, to },
        });
        return result.ok && result.state.status === "checkmate" && result.state.winner === state.turn;
      });
      // DEV-предупреждение: в штатных задачах мат в 1 ход обязан существовать.
      // Если его нет — сценарий/позиция сломаны, кольца пусты, и это надо видеть.
      if (import.meta.env?.DEV && winning.length === 0) {
        console.warn(
          `[tutorial] Шаг ${step.id}: режим mate-moves не нашёл ни одного матующего хода`,
        );
      }
      return order(winning);
    }

    return order(moves);
  }

  // single: клетка/фигура-цель, если фаза адресует доску.
  const square = squareFromTarget(target);
  return square ? [square] : [];
}
