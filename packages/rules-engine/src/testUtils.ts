import { applyTurn } from "./game";
import type { GameState, Turn } from "./types";

/** Применяет ход, бросая при ошибке (для тестов). */
export function mustApply(state: GameState, turn: Turn): GameState {
  const r = applyTurn(state, turn);
  if (!r.ok) throw new Error(`Ход отклонён: ${r.error.code} — ${r.error.message}`);
  return r.state;
}

export function piece(state: GameState, id: string) {
  const p = state.pieces.find((x) => x.id === id);
  if (!p) throw new Error(`Фигура ${id} не найдена`);
  return p;
}

export function pieceAt(state: GameState, square: string) {
  return state.pieces.find((x) => x.square === square);
}

/** Сидированный RNG (mulberry32) — только для тестов. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function pick<T>(rng: () => number, arr: readonly T[]): T {
  const v = arr[Math.floor(rng() * arr.length)];
  if (v === undefined) throw new Error("pick из пустого массива");
  return v;
}
