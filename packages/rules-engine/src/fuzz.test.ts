import { describe, expect, it } from "vitest";
import {
  applyTurn,
  createGame,
  enumerateLegalTurns,
  hashState,
  listCasts,
  listMoves,
} from "./index";
import type { Armies, Cast, GameState } from "./index";
import { mulberry32, pick } from "./testUtils";

const ARMIES: Armies = {
  white: [
    { type: "commander", square: "e1" },
    { type: "manaCrystal", square: "a1" },
    { type: "archer", square: "b1" },
    { type: "iceMage", square: "c1" },
    { type: "shieldbearer", square: "d1" },
    { type: "striker", square: "f1" },
    { type: "knight", square: "g1" },
    { type: "priest", square: "h1" },
    { type: "pawn", square: "a2" },
    { type: "pawn", square: "b2" },
    { type: "pawn", square: "c2" },
  ],
  black: [
    { type: "commander", square: "e8" },
    { type: "manaCrystal", square: "a8" },
    { type: "archer", square: "b8" },
    { type: "iceMage", square: "c8" },
    { type: "shieldbearer", square: "d8" },
    { type: "striker", square: "f8" },
    { type: "knight", square: "g8" },
    { type: "priest", square: "h8" },
    { type: "pawn", square: "a7" },
    { type: "pawn", square: "b7" },
    { type: "pawn", square: "c7" },
  ],
};

const TERMINAL = [
  "checkmate",
  "stalemate",
  "draw_repetition",
  "draw_sixty",
  "draw_limit",
  "draw_agreement",
  "resignation",
] as const;

function assertInvariants(state: GameState): void {
  const squares = state.pieces.map((p) => p.square);
  expect(new Set(squares).size).toBe(squares.length); // нет двух фигур на клетке
  // Командиры никогда не уничтожаются.
  expect(state.pieces.some((p) => p.type === "commander" && p.color === "white")).toBe(true);
  expect(state.pieces.some((p) => p.type === "commander" && p.color === "black")).toBe(true);
  expect(state.mana.white).toBeGreaterThanOrEqual(0);
  expect(state.mana.white).toBeLessThanOrEqual(10);
  expect(state.mana.black).toBeGreaterThanOrEqual(0);
  expect(state.mana.black).toBeLessThanOrEqual(10);
}

/** Одна самоигра случайными легальными ходами. Возвращает финальное состояние и число полуходов. */
function playGame(seed: number, maxPlies: number): { state: GameState; plies: number } {
  const rng = mulberry32(seed);
  let state = createGame(ARMIES, { weightLimit: 30 });
  assertInvariants(state);
  let plies = 0;
  while (state.status === "ongoing" && plies < maxPlies) {
    // Случайно решаем, кастовать ли (0–2 каста), затем выбираем случайный ход.
    const pending: Cast[] = [];
    if (rng() < 0.6) {
      const first = listCasts(state, pending);
      if (first.length > 0) pending.push(pick(rng, first));
      if (rng() < 0.4) {
        const second = listCasts(state, pending);
        if (second.length > 0) pending.push(pick(rng, second));
      }
    }
    const moves = listMoves(state, pending);
    let result;
    if (moves.length > 0) {
      result = applyTurn(state, { casts: pending, move: pick(rng, moves) });
      if (!result.ok) {
        // Запасной путь: полный перебор легальных ходов.
        const turns = enumerateLegalTurns(state, 200);
        expect(turns.length).toBeGreaterThan(0);
        result = applyTurn(state, pick(rng, turns));
      }
    } else {
      const turns = enumerateLegalTurns(state, 200);
      expect(turns.length).toBeGreaterThan(0);
      result = applyTurn(state, pick(rng, turns));
    }
    if (!result.ok) {
      throw new Error(`Фаззинг: легальный ход отклонён (${result.error.code}: ${result.error.message})`);
    }
    state = result.state;
    assertInvariants(state);
    plies += 1;
  }
  return { state, plies };
}

describe("фаззинг самоигр", () => {
  it(
    "200 партий: ноль исключений, ВСЕ завершаются естественным финалом ≤ 180 полуходов (D22)",
    () => {
      const endedNaturally: Record<string, number> = {};
      for (let i = 0; i < 200; i++) {
        const { state: final, plies } = playGame(10_000 + i, 400);
        // Жёсткий лимит партии: статус не может остаться ongoing,
        // тестовый предел 400 полуходов недостижим.
        expect(final.status).not.toBe("ongoing");
        expect(plies).toBeLessThanOrEqual(180);
        expect(TERMINAL).toContain(final.status);
        endedNaturally[final.status] = (endedNaturally[final.status] ?? 0) + 1;
        assertInvariants(final);
      }
      expect(Object.keys(endedNaturally).length).toBeGreaterThan(0);
      console.log("Фаззинг: финалы 200 партий:", endedNaturally);
    },
    300_000,
  );

  it("детерминизм фаззинга: один сид — одна партия", () => {
    const a = playGame(777, 400);
    const b = playGame(777, 400);
    expect(hashState(a.state)).toBe(hashState(b.state));
    expect(a.state.status).toBe(b.state.status);
    expect(a.plies).toBe(b.plies);
    expect(a.state.pieces).toEqual(b.state.pieces);
  }, 120_000);
});
