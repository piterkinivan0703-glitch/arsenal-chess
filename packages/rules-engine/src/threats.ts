import type { Catalog } from "@arsenal/catalog";
import { buildBoard, breathZone, isLineFree, onBoard, parseSquare, toSquare } from "./board";
import { attackSquares, getPieceDef } from "./moves";
import { opponent } from "./types";
import type { Color, Direction, GameState, Piece, Square } from "./types";

export function findCommander(state: GameState, color: Color): Piece | undefined {
  return state.pieces.find((p) => p.color === color && p.type === "commander");
}

/** Фигура пропускает текущий ход из-за заморозки. */
export function isFrozenThisTurn(state: GameState, piece: Piece): boolean {
  return state.frozenThisTurn.includes(piece.id);
}

/** Фигура заморожена (счётчик > 0 или пропускает текущий ход) — не создаёт угроз. */
export function isFrozen(state: GameState, piece: Piece): boolean {
  return piece.frozen > 0 || isFrozenThisTurn(state, piece);
}

type Dir = readonly [number, number];
const ORTHO_DIRS: readonly Dir[] = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];
const KING_DIRS: readonly Dir[] = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
  [1, 1],
  [1, -1],
  [-1, 1],
  [-1, -1],
];
const BREATH_DIRS: readonly Direction[] = ["N", "E", "S", "W"];

/**
 * Клетки, покрываемые угрозовой способностью фигуры (для шаха).
 * Мана и КД не учитываются (MVP-упрощение, см. DECISIONS D9).
 */
export function abilityThreatSquares(state: GameState, piece: Piece, catalog: Catalog): Square[] {
  const def = getPieceDef(catalog, piece.type);
  if (!def) return [];
  const board = buildBoard(state.pieces);
  const pos = parseSquare(piece.square);
  if (!pos) return [];
  const out: Square[] = [];
  for (const ab of def.abilities) {
    if (!ab.threat) continue;
    if (ab.target === "enemyOrthogonalExact") {
      const dist = ab.distance ?? 2;
      for (const [df, dr] of ORTHO_DIRS) {
        const f = pos.file + df * dist;
        const r = pos.rank + dr * dist;
        if (!onBoard(f, r)) continue;
        const sq = toSquare(f, r);
        if (isLineFree(board, piece.square, sq)) out.push(sq);
      }
    } else if (ab.target === "enemyLine") {
      const max = ab.distance ?? 3;
      for (const [df, dr] of KING_DIRS) {
        for (let d = 1; d <= max; d++) {
          const f = pos.file + df * d;
          const r = pos.rank + dr * d;
          if (!onBoard(f, r)) break;
          const sq = toSquare(f, r);
          if (isLineFree(board, piece.square, sq)) out.push(sq);
        }
      }
    } else if (ab.target === "breath") {
      for (const dir of BREATH_DIRS) {
        out.push(...breathZone(piece.square, dir));
      }
    }
  }
  return out;
}

/** Клетка атакована стороной byColor (обычные атаки + угрозы способностей). */
export function isSquareAttacked(
  state: GameState,
  square: Square,
  byColor: Color,
  catalog: Catalog,
): boolean {
  for (const piece of state.pieces) {
    if (piece.color !== byColor) continue;
    if (isFrozen(state, piece)) continue;
    if (attackSquares(state, piece, catalog).includes(square)) return true;
    if (abilityThreatSquares(state, piece, catalog).includes(square)) return true;
  }
  return false;
}

/** Командир цвета color под боем. */
export function isInCheck(state: GameState, color: Color, catalog: Catalog): boolean {
  const cmd = findCommander(state, color);
  if (!cmd) return false;
  return isSquareAttacked(state, cmd.square, opponent(color), catalog);
}
