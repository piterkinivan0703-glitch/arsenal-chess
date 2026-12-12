import { describe, expect, it } from "vitest";
import { applyTurn, createGame, createTestState } from "./game";
import { mustApply, piece } from "./testUtils";

function armies() {
  const white = [
    { type: "commander", square: "e1" },
    ...["a2", "b2", "c2", "d2", "e2", "f2", "g2"].map((square) => ({ type: "pawn", square })),
  ];
  const black = [
    { type: "commander", square: "e8" },
    ...["a7", "b7", "c7", "d7", "e7", "f7", "g7"].map((square) => ({ type: "pawn", square })),
  ];
  return { white, black };
}

describe("мана", () => {
  it("первый ход белых: +1 (эффекты начала хода уже применены)", () => {
    const s = createGame(armies(), { weightLimit: 10 });
    expect(s.turn).toBe("white");
    expect(s.mana.white).toBe(1);
    expect(s.mana.black).toBe(0);
  });

  it("+1 каждый ход", () => {
    let s = createGame(armies(), { weightLimit: 10 });
    s = mustApply(s, { casts: [], move: { pieceId: "w2", to: "a3" } });
    expect(s.turn).toBe("black");
    expect(s.mana.black).toBe(1);
    s = mustApply(s, { casts: [], move: { pieceId: "b2", to: "a6" } });
    expect(s.turn).toBe("white");
    expect(s.mana.white).toBe(2);
  });

  it("кап 10, излишек сгорает", () => {
    let s = createTestState(
      [
        { id: "wc", type: "commander", color: "white", square: "a1" },
        { id: "wp", type: "pawn", color: "white", square: "a2" },
        { id: "bc", type: "commander", color: "black", square: "h8" },
        { id: "bp", type: "pawn", color: "black", square: "h7" },
      ],
      { turn: "white", mana: { white: 0, black: 9 } },
    );
    s = mustApply(s, { casts: [], move: { pieceId: "wp", to: "a3" } });
    expect(s.mana.black).toBe(10); // 9 + 1 = 10 → кап 10
    s = mustApply(s, { casts: [], move: { pieceId: "bp", to: "h6" } });
    expect(s.mana.white).toBe(1);
    s = mustApply(s, { casts: [], move: { pieceId: "wp", to: "a4" } });
    expect(s.mana.black).toBe(10); // уже 10 → остаётся 10
  });

  it("кристалл даёт +1 в начале хода", () => {
    const a = armies();
    a.white = [
      { type: "commander", square: "e1" },
      { type: "manaCrystal", square: "a1" },
      ...["b2", "c2", "d2", "e2", "f2", "g2"].map((square) => ({ type: "pawn", square })),
    ];
    const s = createGame(a, { weightLimit: 10 });
    expect(s.mana.white).toBe(2); // 1 + 1 за кристалл
  });

  it("смерть кристалла останавливает доход", () => {
    let s = createTestState(
      [
        { id: "wc", type: "commander", color: "white", square: "a1" },
        { id: "ws", type: "striker", color: "white", square: "c8" },
        { id: "wp", type: "pawn", color: "white", square: "a2" },
        { id: "bc", type: "commander", color: "black", square: "a8" },
        { id: "bcr", type: "manaCrystal", color: "black", square: "e8" },
        { id: "bp", type: "pawn", color: "black", square: "h7" },
      ],
      { turn: "white", mana: { white: 5, black: 0 } },
    );
    s = mustApply(s, {
      casts: [{ pieceId: "ws", abilityId: "shot", target: "e8" }],
      move: { pieceId: "wp", to: "a3" },
    });
    expect(pieceAt(s, "e8")).toBeUndefined();
    expect(s.mana.black).toBe(1); // без кристалла: только +1
  });

  it("мана списывается при касте и не возвращается", () => {
    let s = createTestState(
      [
        { id: "wc", type: "commander", color: "white", square: "a1" },
        { id: "ws", type: "striker", color: "white", square: "c4" },
        { id: "wp", type: "pawn", color: "white", square: "a2" },
        { id: "bc", type: "commander", color: "black", square: "h8" },
        { id: "bp", type: "pawn", color: "black", square: "e4" },
      ],
      { turn: "white", mana: { white: 5, black: 0 } },
    );
    s = mustApply(s, {
      casts: [{ pieceId: "ws", abilityId: "shot", target: "e4" }],
      move: { pieceId: "wp", to: "a3" },
    });
    // Чёрные получили +1 в начале своего хода; белые потратили 1 (5→4) и не вернули.
    expect(s.mana.black).toBe(1);
    s = mustApply(s, { casts: [], move: { pieceId: "bc", to: "g8" } });
    expect(s.mana.white).toBe(5); // 4 + 1
  });

  it("applyTurn не мутирует исходное состояние", () => {
    const s = createGame(armies(), { weightLimit: 10 });
    const before = JSON.stringify(s);
    const r = applyTurn(s, { casts: [], move: { pieceId: "w2", to: "a3" } });
    expect(r.ok).toBe(true);
    expect(JSON.stringify(s)).toBe(before);
  });
});

function pieceAt(state: ReturnType<typeof createTestState>, square: string) {
  return state.pieces.find((p) => p.square === square);
}
