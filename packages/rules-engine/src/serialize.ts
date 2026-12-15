import { DEFAULT_MAX_HALFMOVES } from "./types";
import type { GameState } from "./types";

export function serialize(state: GameState): string {
  return JSON.stringify(state);
}

export function deserialize(json: string): GameState {
  const data: unknown = JSON.parse(json);
  if (typeof data !== "object" || data === null) {
    throw new Error("Некорректная сериализация состояния.");
  }
  const s = data as GameState;
  if (
    !Array.isArray(s.pieces) ||
    (s.turn !== "white" && s.turn !== "black") ||
    typeof s.mana !== "object" ||
    s.mana === null ||
    typeof s.status !== "string"
  ) {
    throw new Error("Некорректная сериализация состояния.");
  }
  // Совместимость с сохранениями до D22: счётчика и лимита могло не быть.
  if (typeof s.totalHalfmoves !== "number") s.totalHalfmoves = 0;
  if (typeof s.maxHalfmoves !== "number") s.maxHalfmoves = DEFAULT_MAX_HALFMOVES;
  s.capturedPieces ??= { white: [], black: [] };
  return s;
}

/**
 * Детерминированный хеш позиции: доска (клетка, тип, цвет, щит, заморозка,
 * все КД), сторона хода, мана обеих сторон, замороженные на этот ход.
 * Полуходовой счётчик и номера ходов не входят (см. DECISIONS D15).
 */
export function hashState(state: GameState): string {
  const parts: string[] = [];
  parts.push(`turn:${state.turn}`);
  parts.push(`mana:${state.mana.white},${state.mana.black}`);
  const sorted = [...state.pieces].sort(
    (a, b) => a.square.localeCompare(b.square) || a.id.localeCompare(b.id),
  );
  for (const p of sorted) {
    const cds = Object.keys(p.cooldowns)
      .sort()
      .map((k) => `${k}=${p.cooldowns[k]}`)
      .join(",");
    // Фаза входит в хеш: позиция с яйцом фазы 1 и фазы 2 — разные позиции.
    const phase = p.phase === undefined ? "" : `:ph${p.phase}`;
    parts.push(`${p.square}:${p.type}:${p.color}:${p.shield ? 1 : 0}:${p.frozen}:${cds}${phase}`);
  }
  parts.push(`frozenThisTurn:${[...state.frozenThisTurn].sort().join(",")}`);
  const canonical = parts.join("|");
  let h = 0x811c9dc5;
  for (let i = 0; i < canonical.length; i++) {
    h ^= canonical.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}
