import { defaultCatalog } from "@arsenal/catalog";
import type { Catalog } from "@arsenal/catalog";
import { applyTurn, enumerateLegalTurns, isInCheck, opponent } from "@arsenal/rules-engine";
import type { GameState, Move, Turn } from "@arsenal/rules-engine";
import { evaluatePosition, MATE_SCORE, materialScore, pieceWeight } from "./evaluate";
import type { BotLevel, BotMove } from "./types";

/**
 * Поиск хода для бота.
 *
 * Бот НЕ реализует правила заново: ходы он получает из движка
 * (enumerateLegalTurns построен на listMoves/listCasts и учитывает ману, КД,
 * заморозку и лимит двух кастов), а позиции получает через applyTurn.
 * Собственными у бота остаются только эвристики: оценка позиции,
 * упорядочивание ходов и перебор с alpha-beta.
 */

/** Сколько ходов максимум запрашивать у движка на одном узле. */
const GEN_CAP = 80;

/** Доля бюджета времени, которую разрешено потратить (остальное — запас). */
const TIME_SAFETY = 0.9;

interface SearchConfig {
  depth: number;
  branchRoot: number;
  branchInner: number;
  maxNodes: number;
}

const CONFIG: Record<Exclude<BotLevel, "novice" | "casual">, SearchConfig> = {
  tactician: { depth: 3, branchRoot: 26, branchInner: 10, maxNodes: 4000 },
  master: { depth: 4, branchRoot: 30, branchInner: 12, maxNodes: 9000 },
  grandmaster: { depth: 5, branchRoot: 34, branchInner: 12, maxNodes: 18000 },
};

interface SearchContext {
  catalog: Catalog;
  deadline: number;
  maxNodes: number;
  branchRoot: number;
  branchInner: number;
  nodes: number;
  aborted: boolean;
}

const nowMs = (): number =>
  typeof performance !== "undefined" && typeof performance.now === "function"
    ? performance.now()
    : Date.now();

function fileOf(square: string): number {
  return square.charCodeAt(0) - 97;
}

function rankOf(square: string): number {
  return square.charCodeAt(1) - 49;
}

/** Расстояние Чебышёва между клетками (без импорта внутренних модулей движка). */
function chebyshev(a: string, b: string): number {
  return Math.max(Math.abs(fileOf(a) - fileOf(b)), Math.abs(rankOf(a) - rankOf(b)));
}

function findCommander(state: GameState, color: GameState["turn"]): GameState["pieces"][number] | undefined {
  return state.pieces.find((p) => p.color === color && p.type === "commander");
}

/** Близость к командиру противника — дешёвый признак шаха для упорядочивания. */
function proximityBonus(square: string, commanderSquare: string | undefined): number {
  if (!commanderSquare) return 0;
  const d = chebyshev(square, commanderSquare);
  if (d <= 1) return 40;
  if (d === 2) return 18;
  if (d === 3) return 6;
  return 0;
}

/**
 * Статический приоритет хода: взятия (по весу жертвы), превращения,
 * уничтожающие способности и близость к командиру противника — вперёд.
 */
function staticPriority(state: GameState, turn: Turn, catalog: Catalog): number {
  const color = state.turn;
  const enemyCommander = findCommander(state, opponent(color))?.square;
  let priority = 0;
  const mover = state.pieces.find((p) => p.id === turn.move?.pieceId);
  const victim = state.pieces.find((p) => p.square === turn.move?.to);
  if (victim && victim.color !== color) {
    priority += pieceWeight(victim.type, catalog) * 10 + 40 + (victim.shield ? 15 : 0);
  }
  if (mover?.type === "pawn" && turn.move) {
    const lastRank = color === "white" ? 7 : 0;
    if (rankOf(turn.move!.to) === lastRank) priority += 80;
  }
  for (const cast of turn.casts) {
    priority += 5;
    if (cast.target) {
      const target = state.pieces.find((p) => p.square === cast.target);
      if (target && target.color !== color && target.type !== "commander") {
        priority += pieceWeight(target.type, catalog) * 8 + 10;
      }
      priority += proximityBonus(cast.target, enemyCommander) * 0.5;
    }
    if (cast.abilityId === "breath") priority += 20;
    if (cast.abilityId === "freeze") priority += 10;
    if (cast.abilityId === "shield") priority += 6;
  }
  if (turn.move) priority += proximityBonus(turn.move.to, enemyCommander);
  return priority;
}

/** Ходы, упорядоченные эвристикой и обрезанные до limit. */
function orderedTurns(state: GameState, limit: number, ctx: SearchContext): Turn[] {
  const all = enumerateLegalTurns(state, GEN_CAP, { catalog: ctx.catalog });
  if (all.length <= 1) return all;
  const scored = all.map((turn) => ({ turn, priority: staticPriority(state, turn, ctx.catalog) }));
  scored.sort((a, b) => b.priority - a.priority);
  return scored.slice(0, limit).map((item) => item.turn);
}

interface Candidate {
  turn: Turn;
  child: GameState;
  priority: number;
  check: boolean;
  mate: boolean;
  score: number;
}

/** Корневые ходы: точная проверка шаха/мата после применения (один раз на ход). */
function rootCandidates(state: GameState, ctx: SearchContext): Candidate[] {
  const out: Candidate[] = [];
  for (const turn of orderedTurns(state, ctx.branchRoot, ctx)) {
    const applied = applyTurn(state, turn, { catalog: ctx.catalog });
    if (!applied.ok) continue;
    const child = applied.state;
    const mate = child.status === "checkmate" && child.winner === state.turn;
    const check = child.status === "ongoing" && isInCheck(child, child.turn, ctx.catalog);
    out.push({
      turn,
      child,
      check,
      mate,
      priority: staticPriority(state, turn, ctx.catalog),
      score: 0,
    });
  }
  out.sort(
    (a, b) =>
      Number(b.mate) - Number(a.mate) ||
      Number(b.check) - Number(a.check) ||
      b.priority - a.priority,
  );
  return out;
}

function terminalScore(state: GameState, ply: number): number {
  if (state.status === "checkmate") {
    // Сторона хода заматована; чем быстрее мат, тем выше оценка.
    return -MATE_SCORE + ply;
  }
  return 0;
}

function negamax(
  state: GameState,
  depth: number,
  alpha: number,
  beta: number,
  ply: number,
  ctx: SearchContext,
): number {
  if (ctx.aborted) return evaluatePosition(state, state.turn, ctx.catalog);
  ctx.nodes += 1;
  if ((ctx.nodes & 31) === 0 && (nowMs() >= ctx.deadline || ctx.nodes > ctx.maxNodes)) {
    ctx.aborted = true;
    return evaluatePosition(state, state.turn, ctx.catalog);
  }
  if (state.status !== "ongoing") return terminalScore(state, ply);
  if (depth <= 0) return evaluatePosition(state, state.turn, ctx.catalog);

  const turns = orderedTurns(state, ctx.branchInner, ctx);
  if (turns.length === 0) return evaluatePosition(state, state.turn, ctx.catalog);

  let best = -Infinity;
  let window = alpha;
  for (const turn of turns) {
    const applied = applyTurn(state, turn, { catalog: ctx.catalog });
    if (!applied.ok) continue;
    const score = -negamax(applied.state, depth - 1, -beta, -window, ply + 1, ctx);
    if (score > best) best = score;
    if (best > window) window = best;
    if (window >= beta) break;
    if (ctx.aborted) break;
  }
  return best === -Infinity ? evaluatePosition(state, state.turn, ctx.catalog) : best;
}

interface RootResult {
  best: Candidate | null;
  aborted: boolean;
}

/** Один проход по корневым ходам (кандидаты уже упорядочены лучшими вперёд). */
function searchRoot(candidates: Candidate[], depth: number, ctx: SearchContext): RootResult {
  let alpha = -Infinity;
  let best: Candidate | null = null;
  for (const candidate of candidates) {
    const score =
      depth <= 1
        ? -evaluatePosition(candidate.child, candidate.child.turn, ctx.catalog)
        : -negamax(candidate.child, depth - 1, -Infinity, -alpha, 1, ctx);
    candidate.score = score;
    if (score > alpha) {
      alpha = score;
      best = candidate;
    }
    if (ctx.aborted) break;
  }
  return { best, aborted: ctx.aborted };
}

function searchMove(state: GameState, level: Exclude<BotLevel, "novice" | "casual">, timeLimitMs: number): Turn | null {
  const config = CONFIG[level];
  const budget = Math.max(40, timeLimitMs) * TIME_SAFETY;
  const ctx: SearchContext = {
    catalog: defaultCatalog,
    deadline: nowMs() + budget,
    maxNodes: config.maxNodes,
    branchRoot: config.branchRoot,
    branchInner: config.branchInner,
    nodes: 0,
    aborted: false,
  };
  const candidates = rootCandidates(state, ctx);
  if (candidates.length === 0) return null;

  // Итеративное углубление 1..N: каждый следующий проход уточняет оценку,
  // а при исчерпании времени остаётся результат последнего прохода (или его
  // лучшая часть). Гроссмейстер доходит до глубины 5, остальные — до своей.
  let best = candidates[0]!;
  for (let depth = 1; depth <= config.depth; depth++) {
    const result = searchRoot(candidates, depth, ctx);
    if (result.best) best = result.best;
    if (result.aborted) break;
    candidates.sort((a, b) => b.score - a.score);
    if (best.score >= MATE_SCORE - 10) break;
    if (nowMs() >= ctx.deadline) break;
  }
  return best.turn;
}

/** Ход-взятие по статическому признаку (жертва под боем или цель способности). */
function isCaptureTurn(state: GameState, turn: Turn): boolean {
  const victim = state.pieces.find((p) => p.square === turn.move?.to);
  if (victim && victim.color !== state.turn) return true;
  return turn.casts.some((cast) => {
    if (!cast.target) return cast.abilityId === "breath";
    const target = state.pieces.find((p) => p.square === cast.target);
    return !!target && target.color !== state.turn;
  });
}

/** Новичок: случайный легальный ход, но взятия предпочитает. */
function noviceMove(state: GameState): Turn | null {
  const turns = enumerateLegalTurns(state, GEN_CAP, { catalog: defaultCatalog });
  if (turns.length === 0) return null;
  const captures = turns.filter((turn) => isCaptureTurn(state, turn));
  const pool = captures.length > 0 ? captures : turns;
  return pool[Math.floor(Math.random() * pool.length)] ?? null;
}

/** Любитель: жадный перебор на 1 полуход по материалу. */
function casualMove(state: GameState): Turn | null {
  const color = state.turn;
  const turns = enumerateLegalTurns(state, GEN_CAP, { catalog: defaultCatalog });
  let best: Turn | null = null;
  let bestScore = -Infinity;
  for (const turn of turns) {
    const applied = applyTurn(state, turn, { catalog: defaultCatalog });
    if (!applied.ok) continue;
    const child = applied.state;
    const score =
      child.status === "checkmate" && child.winner === color
        ? MATE_SCORE
        : materialScore(child, color) + evaluatePosition(child, color) * 0.05;
    if (score > bestScore) {
      bestScore = score;
      best = turn;
    }
  }
  return best;
}

/** Первый легальный ход — страховка, если поиск не успел/не нашёл. */
function fallbackTurn(state: GameState): Turn | null {
  const turns = enumerateLegalTurns(state, 8, { catalog: defaultCatalog });
  return turns[0] ?? null;
}

/**
 * Главная точка входа: выбирает ход бота.
 * Возвращает null, если партия завершена или легальных ходов нет.
 */
export function getBotMove(state: GameState, level: BotLevel, timeLimitMs: number): BotMove | null {
  if (!state || state.status !== "ongoing" || state.pieces.length === 0) return null;
  const budget = Number.isFinite(timeLimitMs) ? Math.min(Math.max(timeLimitMs, 40), 10_000) : 1_000;
  let chosen: Turn | null = null;
  try {
    if (level === "novice") chosen = noviceMove(state);
    else if (level === "casual") chosen = casualMove(state);
    else chosen = searchMove(state, level, budget);
    if (!chosen) chosen = fallbackTurn(state);
    if (chosen) {
      const check = applyTurn(state, chosen, { catalog: defaultCatalog });
      if (!check.ok) chosen = fallbackTurn(state);
    }
  } catch {
    chosen = fallbackTurn(state);
  }
  if (!chosen) return null;
  const move: Move | null = chosen.move ? { ...chosen.move } : null;
  return { casts: chosen.casts.map((cast) => ({ ...cast })), move };
}
