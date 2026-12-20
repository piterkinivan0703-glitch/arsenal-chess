import type { Catalog, PieceDef } from "@arsenal/catalog";
import { buildBoard, onBoard, parseSquare, toSquare } from "./board";
import { effectiveMovement } from "./phases";
import type { GameState, Move, Piece, Square } from "./types";

export function getPieceDef(catalog: Catalog, type: string): PieceDef | undefined {
  return catalog.pieces.find((p) => p.type === type);
}

type Dir = readonly [number, number];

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
const DIAG_DIRS: readonly Dir[] = [
  [1, 1],
  [1, -1],
  [-1, 1],
  [-1, -1],
];
const KNIGHT_JUMPS: readonly Dir[] = [
  [1, 2],
  [2, 1],
  [-1, 2],
  [-2, 1],
  [1, -2],
  [2, -1],
  [-1, -2],
  [-2, -1],
];

/**
 * Скольжение по направлениям. При includeCommander=true возвращает клетки атак
 * (первая занятая клетка включается всегда, включая клетку командира);
 * иначе — клетки ходов (свои фигуры блокируют, взятие командира запрещено).
 */
function slide(
  board: Map<Square, Piece>,
  piece: Piece,
  dirs: readonly Dir[],
  maxDist: number,
  includeCommander: boolean,
  /**
   * Разрешено ли взятие обычным ходом. Для фигур с movement.cannotCapture
   * (стрелок) — false: чужая фигура блокирует направление, но не съедается.
   * На расчёт атак (includeCommander=true) не влияет.
   */
  canCapture = true,
): Square[] {
  const pos = parseSquare(piece.square);
  if (!pos) return [];
  const out: Square[] = [];
  for (const [df, dr] of dirs) {
    for (let d = 1; d <= maxDist; d++) {
      const f = pos.file + df * d;
      const r = pos.rank + dr * d;
      if (!onBoard(f, r)) break;
      const sq = toSquare(f, r);
      const occ = board.get(sq);
      if (!occ) {
        out.push(sq);
        continue;
      }
      if (includeCommander) {
        out.push(sq);
      } else if (canCapture && occ.color !== piece.color && occ.type !== "commander") {
        out.push(sq);
      }
      break;
    }
  }
  return out;
}

function pawnMoves(
  board: Map<Square, Piece>,
  piece: Piece,
  pos: { file: number; rank: number },
): Move[] {
  const fwd = piece.color === "white" ? 1 : -1;
  const startRank = piece.color === "white" ? 1 : 6;
  const out: Move[] = [];
  const oneR = pos.rank + fwd;
  if (onBoard(pos.file, oneR) && !board.has(toSquare(pos.file, oneR))) {
    out.push({ pieceId: piece.id, to: toSquare(pos.file, oneR) });
    const twoR = pos.rank + 2 * fwd;
    if (pos.rank === startRank && onBoard(pos.file, twoR) && !board.has(toSquare(pos.file, twoR))) {
      out.push({ pieceId: piece.id, to: toSquare(pos.file, twoR) });
    }
  }
  for (const df of [-1, 1]) {
    const f = pos.file + df;
    const r = pos.rank + fwd;
    if (!onBoard(f, r)) continue;
    const sq = toSquare(f, r);
    const occ = board.get(sq);
    if (occ && occ.color !== piece.color && occ.type !== "commander") {
      out.push({ pieceId: piece.id, to: sq });
    }
  }
  return out;
}

/** Псевдолегальные ходы фигуры (без проверки безопасности командира). */
export function pseudoMoves(state: GameState, piece: Piece, catalog: Catalog): Move[] {
  const board = buildBoard(state.pieces);
  const toMoves = (squares: Square[]): Move[] => squares.map((to) => ({ pieceId: piece.id, to }));
  // Встроенный ферзь (превращение пешки) — не запись каталога.
  if (piece.type === "bishop") return toMoves(slide(board, piece, DIAG_DIRS, 7, false));
  if (piece.type === "rook") return toMoves(slide(board, piece, KING_DIRS.slice(0, 4), 7, false));
  if (piece.type === "queen") return toMoves(slide(board, piece, KING_DIRS, 7, false));
  const def = getPieceDef(catalog, piece.type);
  if (!def) return [];
  const pos = parseSquare(piece.square);
  if (!pos) return [];
  // Многофазная фигура: движение зависит от текущей фазы (яйцо: фаза 1 — none).
  const movement = effectiveMovement(catalog, piece) ?? def.movement;
  // Запрет взятия задаётся каталогом (стрелок убивает только способностью).
  const cap = movement.cannotCapture !== true;
  switch (movement.kind) {
    case "none":
      return [];
    case "king":
      return toMoves(slide(board, piece, KING_DIRS, 1, false, cap));
    case "diagonalStep":
      return toMoves(slide(board, piece, DIAG_DIRS, 1, false, cap));
    case "knight":
      return toMoves(slide(board, piece, KNIGHT_JUMPS, 1, false, cap));
    case "orthogonalSlide":
      return toMoves(slide(board, piece, KING_DIRS.slice(0, 4), movement.maxDistance ?? 7, false, cap));
    case "diagonalSlide":
      return toMoves(slide(board, piece, DIAG_DIRS, movement.maxDistance ?? 3, false, cap));
    case "queenSlide":
      return toMoves(slide(board, piece, KING_DIRS, movement.maxDistance ?? 7, false, cap));
    case "forwardOrSide": {
      const fwd = piece.color === "white" ? 1 : -1;
      return toMoves(slide(board, piece, [[0, fwd], [1, 0], [-1, 0]], 1, false, cap));
    }
    case "verticalOrSide":
      // Щитоносец: вертикаль в ОБЕ стороны и вбок; по диагонали нельзя.
      return toMoves(slide(board, piece, [[0, 1], [0, -1], [1, 0], [-1, 0]], 1, false, cap));
    case "pawn":
      return pawnMoves(board, piece, pos);
  }
}

/** Клетки, которые фигура атакует (для расчёта шаха). */
export function attackSquares(state: GameState, piece: Piece, catalog: Catalog): Square[] {
  const board = buildBoard(state.pieces);
  if (piece.type === "bishop") return slide(board, piece, DIAG_DIRS, 7, true);
  if (piece.type === "rook") return slide(board, piece, KING_DIRS.slice(0, 4), 7, true);
  if (piece.type === "queen") return slide(board, piece, KING_DIRS, 7, true);
  const def = getPieceDef(catalog, piece.type);
  if (!def) return [];
  const pos = parseSquare(piece.square);
  if (!pos) return [];
  // Атаки тоже зависят от фазы: яйцо не атакует, вылупившийся дракон — по
  // вертикали/горизонтали на 1, дракон — как обычный дракон.
  const movement = effectiveMovement(catalog, piece) ?? def.movement;
  switch (movement.kind) {
    case "none":
      return [];
    case "king":
      return slide(board, piece, KING_DIRS, 1, true);
    case "diagonalStep":
      return slide(board, piece, DIAG_DIRS, 1, true);
    case "knight":
      return slide(board, piece, KNIGHT_JUMPS, 1, true);
    case "orthogonalSlide":
      return slide(board, piece, KING_DIRS.slice(0, 4), movement.maxDistance ?? 7, true);
    case "diagonalSlide":
      return slide(board, piece, DIAG_DIRS, movement.maxDistance ?? 3, true);
    case "queenSlide":
      return slide(board, piece, KING_DIRS, movement.maxDistance ?? 7, true);
    case "forwardOrSide": {
      const fwd = piece.color === "white" ? 1 : -1;
      return slide(board, piece, [[0, fwd], [1, 0], [-1, 0]], 1, true);
    }
    case "verticalOrSide":
      return slide(board, piece, [[0, 1], [0, -1], [1, 0], [-1, 0]], 1, true);
    case "pawn": {
      const fwd = piece.color === "white" ? 1 : -1;
      const out: Square[] = [];
      for (const df of [-1, 1]) {
        const f = pos.file + df;
        const r = pos.rank + fwd;
        if (onBoard(f, r)) out.push(toSquare(f, r));
      }
      return out;
    }
  }
}
