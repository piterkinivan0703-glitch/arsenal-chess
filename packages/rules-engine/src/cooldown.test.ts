import { describe, expect, it } from "vitest";
import { createTestState, listCasts } from "./game";
import { mustApply, piece } from "./testUtils";

function setup() {
  return createTestState(
    [
      { id: "wc", type: "commander", color: "white", square: "a1" },
      { id: "ws", type: "striker", color: "white", square: "e4" },
      { id: "wp", type: "pawn", color: "white", square: "a2" },
      { id: "bc", type: "commander", color: "black", square: "h8" },
      { id: "bp", type: "pawn", color: "black", square: "h7" },
      { id: "bt", type: "pawn", color: "black", square: "e6" },
      { id: "bt2", type: "pawn", color: "black", square: "g4" },
    ],
    { turn: "white", mana: { white: 10, black: 10 } },
  );
}

describe("кулдаун", () => {
  it("каст на ходу T с КД 2 доступен ровно на T+2", () => {
    let s = setup();
    // Ход 1 белых: выстрел (КД 2).
    s = mustApply(s, {
      casts: [{ pieceId: "ws", abilityId: "shot", target: "e6" }],
      move: { pieceId: "wp", to: "a3" },
    });
    expect(piece(s, "ws").cooldowns["shot"]).toBe(2);
    // Ход 1 чёрных.
    s = mustApply(s, { casts: [], move: { pieceId: "bp", to: "h6" } });
    // Ход 2 белых: КД тикнул 2→1, выстрел недоступен.
    expect(piece(s, "ws").cooldowns["shot"]).toBe(1);
    expect(listCasts(s).some((c) => c.abilityId === "shot")).toBe(false);
    s = mustApply(s, { casts: [], move: { pieceId: "wp", to: "a4" } });
    s = mustApply(s, { casts: [], move: { pieceId: "bp", to: "h5" } });
    // Ход 3 белых: КД тикнул 1→0, выстрел доступен.
    expect(piece(s, "ws").cooldowns["shot"]).toBe(0);
    expect(listCasts(s).some((c) => c.abilityId === "shot")).toBe(true);
  });

  it("тик КД в начале хода владельца", () => {
    let s = createTestState(
      [
        { id: "wc", type: "commander", color: "white", square: "a1" },
        { id: "ws", type: "striker", color: "white", square: "e4", cooldowns: { shot: 1 } },
        { id: "wp", type: "pawn", color: "white", square: "a2" },
        { id: "bc", type: "commander", color: "black", square: "h8" },
        { id: "bp", type: "pawn", color: "black", square: "h7" },
        { id: "bt", type: "pawn", color: "black", square: "e6" },
      ],
      { turn: "white", mana: { white: 10, black: 10 } },
    );
    s = mustApply(s, { casts: [], move: { pieceId: "wp", to: "a3" } });
    s = mustApply(s, { casts: [], move: { pieceId: "bp", to: "h6" } });
    expect(piece(s, "ws").cooldowns["shot"]).toBe(0);
    expect(listCasts(s).some((c) => c.abilityId === "shot")).toBe(true);
  });

  it("КД замороженной фигуры тикает", () => {
    let s = createTestState(
      [
        { id: "wc", type: "commander", color: "white", square: "a1" },
        { id: "wp", type: "pawn", color: "white", square: "a2" },
        { id: "bc", type: "commander", color: "black", square: "h8" },
        { id: "ba", type: "archer", color: "black", square: "e4", cooldowns: { shot: 1 } },
        { id: "bp", type: "pawn", color: "black", square: "h7" },
        { id: "wt", type: "pawn", color: "white", square: "e6" },
      ],
      { turn: "black", mana: { white: 10, black: 10 }, frozenThisTurn: ["ba"] },
    );
    // Лучник заморожен на этот ход: кастовать не может, но КД тикает в начале следующего.
    expect(listCasts(s).some((c) => c.abilityId === "shot")).toBe(false);
    s = mustApply(s, { casts: [], move: { pieceId: "bp", to: "h6" } });
    s = mustApply(s, { casts: [], move: { pieceId: "wp", to: "a3" } });
    expect(piece(s, "ba").cooldowns["shot"]).toBe(0);
    expect(s.frozenThisTurn).not.toContain("ba");
    expect(listCasts(s).some((c) => c.abilityId === "shot")).toBe(true);
  });
});
