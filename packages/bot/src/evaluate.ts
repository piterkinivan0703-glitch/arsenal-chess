import { defaultCatalog } from "@arsenal/catalog";
import type { Catalog, PieceDef } from "@arsenal/catalog";
import { effectiveAbilities, effectiveMovement, isInCheck, opponent } from "@arsenal/rules-engine";
import type { Color, GameState, Piece } from "@arsenal/rules-engine";

/**
 * Единая функция оценки позиции (используется всеми уровнями бота).
 *
 * score = Σ(вес фигуры · 10)
 *       + мобильность игрока · 0.3 − мобильность противника · 0.3
 *       − угрозы своему командиру · 5 (+ угрозы командиру противника · 5)
 *       + бонус за активные щиты союзников
 *       + бонус за доступные касты с КД = 0, на которые хватает маны
 *       + бонус за живой кристалл маны (+3)
 *       + небольшой бонус за контроль центра (d4, d5, e4, e5)
 *
 * Оценка всегда возвращается с точки зрения указанной стороны.
 */

/** Стоимость мата: больше любой материальной оценки. */
export const MATE_SCORE = 100_000;

/** Веса компонентов оценки. */
export const EVAL_WEIGHTS = {
  material: 10,
  mobility: 0.3,
  ownCommanderThreat: 5,
  enemyCommanderThreat: 5,
  shield: 2,
  readyCast: 1.5,
  crystal: 3,
  center: 1,
} as const;

const CENTER = new Set(["d4", "d5", "e4", "e5"]);

const DIRS_8: ReadonlyArray<readonly [number, number]> = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
  [1, 1],
  [1, -1],
  [-1, 1],
  [-1, -1],
];
const DIRS_DIAG: ReadonlyArray<readonly [number, number]> = [
  [1, 1],
  [1, -1],
  [-1, 1],
  [-1, -1],
];
const KNIGHT_JUMPS: ReadonlyArray<readonly [number, number]> = [
  [1, 2],
  [2, 1],
  [-1, 2],
  [-2, 1],
  [1, -2],
  [2, -1],
  [-1, -2],
  [-2, -1],
];

/** Стоимость фигуры в «весовых» единицах (вес каталога, встроенный ферзь = 9). */
export function pieceWeight(type: string, catalog: Catalog = defaultCatalog): number {
  // Ферзь превращения и ферзь из армии имеют общий тип: сохраняем прежнюю
  // игровую оценку бота 9, отдельно от стоимости в конструкторе (7).
  if (type === "queen") return 9;
  const def: PieceDef | undefined = catalog.pieces.find((p) => p.type === type);
  return def?.weight ?? 1;
}

/** Материал стороны в очках оценки. */
export function materialScore(state: GameState, color: Color, catalog: Catalog = defaultCatalog): number {
  let score = 0;
  for (const piece of state.pieces) {
    if (piece.color !== color) continue;
    score += pieceWeight(piece.type, catalog) * EVAL_WEIGHTS.material;
  }
  return score;
}

/** Разница материала (color минус противник). */
export function materialBalance(state: GameState, color: Color, catalog: Catalog = defaultCatalog): number {
  return materialScore(state, color, catalog) - materialScore(state, opponent(color), catalog);
}

interface Occupancy {
  get(square: string): Piece | undefined;
}

function fileOf(square: string): number {
  return square.charCodeAt(0) - 97;
}

function rankOf(square: string): number {
  return square.charCodeAt(1) - 49;
}

function squareAt(file: number, rank: number): string | null {
  if (file < 0 || file > 7 || rank < 0 || rank > 7) return null;
  return `${String.fromCharCode(97 + file)}${rank + 1}`;
}

function slideCount(
  piece: Piece,
  board: Occupancy,
  dirs: ReadonlyArray<readonly [number, number]>,
  maxDistance: number,
): number {
  const file = fileOf(piece.square);
  const rank = rankOf(piece.square);
  let count = 0;
  for (const [df, dr] of dirs) {
    for (let d = 1; d <= maxDistance; d++) {
      const square = squareAt(file + df * d, rank + dr * d);
      if (!square) break;
      const occupant = board.get(square);
      if (occupant) {
        if (occupant.color !== piece.color) count += 1;
        break;
      }
      count += 1;
    }
  }
  return count;
}

/**
 * Подвижность фигуры (псевдолегальные ходы без проверки безопасности
 * командира). Это эвристика оценки: движок для генерации реальных ходов
 * использует listMoves/enumerateLegalTurns, а здесь нужна дешёвая метрика.
 */
function pieceMobility(piece: Piece, board: Occupancy, catalog: Catalog): number {
  if (piece.frozen > 0) return 0;
  if (piece.type === "queen") return slideCount(piece, board, DIRS_8, 7);
  const def = catalog.pieces.find((p) => p.type === piece.type);
  if (!def) return 0;
  // Многофазная фигура: мобильность по движению текущей фазы (яйцо фазы 1
  // стоит на месте, вылупившийся дракон ходит по вертикали/горизонтали).
  const movement = effectiveMovement(catalog, piece) ?? def.movement;
  switch (movement.kind) {
    case "none":
      return 0;
    case "king":
      return slideCount(piece, board, DIRS_8, 1);
    case "knight":
      return slideCount(piece, board, KNIGHT_JUMPS, 1);
    case "diagonalStep":
      return slideCount(piece, board, DIRS_DIAG, 1);
    case "orthogonalSlide":
      return slideCount(piece, board, DIRS_8.slice(0, 4), movement.maxDistance ?? 7);
    case "diagonalSlide":
      return slideCount(piece, board, DIRS_DIAG, def.movement.maxDistance ?? 3);
    case "queenSlide":
      return slideCount(piece, board, DIRS_8, def.movement.maxDistance ?? 7);
    case "forwardOrSide": {
      const forward = piece.color === "white" ? 1 : -1;
      return slideCount(piece, board, [[0, forward], [1, 0], [-1, 0]], 1);
    }
    case "verticalOrSide":
      // Щитоносец после балансовой правки ходит и назад (вертикаль в обе стороны).
      return slideCount(piece, board, [[0, 1], [0, -1], [1, 0], [-1, 0]], 1);
    case "pawn": {
      const forward = piece.color === "white" ? 1 : -1;
      const file = fileOf(piece.square);
      const rank = rankOf(piece.square);
      let count = 0;
      const one = squareAt(file, rank + forward);
      if (one && !board.get(one)) {
        count += 1;
        const startRank = piece.color === "white" ? 1 : 6;
        const two = squareAt(file, rank + forward * 2);
        if (rank === startRank && two && !board.get(two)) count += 1;
      }
      for (const df of [-1, 1]) {
        const diagonal = squareAt(file + df, rank + forward);
        if (!diagonal) continue;
        const occupant = board.get(diagonal);
        if (occupant && occupant.color !== piece.color) count += 1;
      }
      return count;
    }
  }
}

/** Суммарная подвижность стороны. */
export function mobility(state: GameState, color: Color, catalog: Catalog = defaultCatalog): number {
  const board: Occupancy = {
    get(square: string) {
      return state.pieces.find((p) => p.square === square);
    },
  };
  let total = 0;
  for (const piece of state.pieces) {
    if (piece.color !== color) continue;
    total += pieceMobility(piece, board, catalog);
  }
  return total;
}

/** Готовые к касту способности: КД = 0 и хватает маны (без проверки целей). */
export function readyCasts(state: GameState, color: Color, catalog: Catalog = defaultCatalog): number {
  let count = 0;
  for (const piece of state.pieces) {
    if (piece.color !== color || piece.frozen > 0) continue;
    const def = catalog.pieces.find((p) => p.type === piece.type);
    if (!def) continue;
    // Способности — по текущей фазе (яйцо кастует «Пробуждение»).
    for (const ability of effectiveAbilities(catalog, piece)) {
      if ((piece.cooldowns[ability.id] ?? 0) > 0) continue;
      if (state.mana[color] < ability.cost) continue;
      count += 1;
    }
  }
  return count;
}

function shields(state: GameState, color: Color): number {
  let count = 0;
  for (const piece of state.pieces) if (piece.color === color && piece.shield) count += 1;
  return count;
}

function crystals(state: GameState, color: Color): number {
  let count = 0;
  for (const piece of state.pieces) {
    if (piece.color === color && piece.type === "manaCrystal") count += 1;
  }
  return count;
}

function centerControl(state: GameState, color: Color): number {
  let count = 0;
  for (const piece of state.pieces) {
    if (piece.color === color && CENTER.has(piece.square)) count += 1;
  }
  return count;
}

function sideScore(state: GameState, color: Color, catalog: Catalog): number {
  return (
    materialScore(state, color, catalog) +
    mobility(state, color, catalog) * EVAL_WEIGHTS.mobility +
    shields(state, color) * EVAL_WEIGHTS.shield +
    readyCasts(state, color, catalog) * EVAL_WEIGHTS.readyCast +
    crystals(state, color) * EVAL_WEIGHTS.crystal +
    centerControl(state, color) * EVAL_WEIGHTS.center
  );
}

/**
 * Оценка позиции с точки зрения perspective (по умолчанию — сторона хода).
 * Терминальные позиции получают ±MATE_SCORE / 0 (ничья).
 */
export function evaluatePosition(
  state: GameState,
  perspective: Color = state.turn,
  catalog: Catalog = defaultCatalog,
): number {
  if (state.status !== "ongoing") {
    if (state.status === "checkmate") return state.winner === perspective ? MATE_SCORE : -MATE_SCORE;
    return 0;
  }
  const other = opponent(perspective);
  const own = sideScore(state, perspective, catalog) - sideScore(state, other, catalog);
  const threats =
    (isInCheck(state, perspective, catalog) ? -EVAL_WEIGHTS.ownCommanderThreat : 0) +
    (isInCheck(state, other, catalog) ? EVAL_WEIGHTS.enemyCommanderThreat : 0);
  return own + threats;
}
