import type { Direction, Piece, Square } from "./types";

export interface Coords {
  file: number; // 0..7 (a..h)
  rank: number; // 0..7 (1..8)
}

export function parseSquare(sq: Square): Coords | null {
  if (typeof sq !== "string" || sq.length !== 2) return null;
  const file = sq.charCodeAt(0) - 97;
  const rank = sq.charCodeAt(1) - 49;
  if (file < 0 || file > 7 || rank < 0 || rank > 7) return null;
  return { file, rank };
}

export function isValidSquare(sq: Square): boolean {
  return parseSquare(sq) !== null;
}

export function toSquare(file: number, rank: number): Square {
  return String.fromCharCode(97 + file) + String(rank + 1);
}

export function onBoard(file: number, rank: number): boolean {
  return file >= 0 && file <= 7 && rank >= 0 && rank <= 7;
}

/** Расстояние Чебышёва (как ход короля). */
export function chebyshev(a: Square, b: Square): number {
  const pa = parseSquare(a);
  const pb = parseSquare(b);
  if (!pa || !pb) return Number.POSITIVE_INFINITY;
  return Math.max(Math.abs(pa.file - pb.file), Math.abs(pa.rank - pb.rank));
}

export function buildBoard(pieces: Piece[]): Map<Square, Piece> {
  const m = new Map<Square, Piece>();
  for (const p of pieces) m.set(p.square, p);
  return m;
}

/** Промежуточные клетки строго между a и b; null, если не выровнены. */
export function betweenSquares(a: Square, b: Square): Square[] | null {
  const pa = parseSquare(a);
  const pb = parseSquare(b);
  if (!pa || !pb) return null;
  const df = pb.file - pa.file;
  const dr = pb.rank - pa.rank;
  if (df === 0 && dr === 0) return null;
  if (df !== 0 && dr !== 0 && Math.abs(df) !== Math.abs(dr)) return null;
  const stepF = Math.sign(df);
  const stepR = Math.sign(dr);
  const dist = Math.max(Math.abs(df), Math.abs(dr));
  const out: Square[] = [];
  for (let i = 1; i < dist; i++) {
    out.push(toSquare(pa.file + stepF * i, pa.rank + stepR * i));
  }
  return out;
}

/** Линия свободна: все промежуточные клетки пусты. */
export function isLineFree(board: Map<Square, Piece>, a: Square, b: Square): boolean {
  const between = betweenSquares(a, b);
  if (between === null) return false;
  return between.every((sq) => !board.has(sq));
}

/** Дистанция по ортогонали; null, если клетки не на одной линии. */
export function orthogonalDistance(a: Square, b: Square): number | null {
  const pa = parseSquare(a);
  const pb = parseSquare(b);
  if (!pa || !pb) return null;
  if (pa.file === pb.file) return Math.abs(pa.rank - pb.rank);
  if (pa.rank === pb.rank) return Math.abs(pa.file - pb.file);
  return null;
}

/** Дистанция по ортогонали или диагонали; null, если не выровнены. */
export function alignedDistance(a: Square, b: Square): number | null {
  const pa = parseSquare(a);
  const pb = parseSquare(b);
  if (!pa || !pb) return null;
  const df = Math.abs(pa.file - pb.file);
  const dr = Math.abs(pa.rank - pb.rank);
  if (pa.file === pb.file || pa.rank === pb.rank) return Math.max(df, dr);
  if (df === dr) return df;
  return null;
}

/** Зона дыхания дракона: 3 клетки (1 впереди + 2 на дистанции 2 со смещением ±1). */
export function breathZone(from: Square, dir: Direction): Square[] {
  const pos = parseSquare(from);
  if (!pos) return [];
  const vec: Record<Direction, readonly [number, number]> = {
    N: [0, 1],
    S: [0, -1],
    E: [1, 0],
    W: [-1, 0],
  };
  const perp: Record<Direction, readonly [number, number]> = {
    N: [1, 0],
    S: [1, 0],
    E: [0, 1],
    W: [0, 1],
  };
  const [vf, vr] = vec[dir];
  const [pf, pr] = perp[dir];
  const cells: Square[] = [];
  const f1 = pos.file + vf;
  const r1 = pos.rank + vr;
  if (onBoard(f1, r1)) cells.push(toSquare(f1, r1));
  for (const s of [-1, 1]) {
    const f = pos.file + vf * 2 + pf * s;
    const r = pos.rank + vr * 2 + pr * s;
    if (onBoard(f, r)) cells.push(toSquare(f, r));
  }
  return cells;
}
