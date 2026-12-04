import { describe, expect, it } from "vitest";
import { createGame, createTestState, deserialize, hashState, serialize } from "./index";
import { mustApply } from "./testUtils";
import type { Armies } from "./index";

function armies(): Armies {
  return {
    white: [
      { type: "commander", square: "e1" },
      { type: "striker", square: "c2" },
      ...["a2", "b2", "d2", "e2", "f2", "g2"].map((square) => ({ type: "pawn", square })),
    ],
    black: [
      { type: "commander", square: "e8" },
      { type: "archer", square: "c7" },
      ...["a7", "b7", "d7", "e7", "f7", "g7"].map((square) => ({ type: "pawn", square })),
    ],
  };
}

describe("сериализация и детерминизм", () => {
  it("round-trip: состояние после ходов сериализуется и восстанавливается без потерь", () => {
    let s = createGame(armies(), { weightLimit: 20 });
    s = mustApply(s, { casts: [], move: { pieceId: "w3", to: "a3" } });
    s = mustApply(s, { casts: [], move: { pieceId: "b3", to: "a6" } });
    const restored = deserialize(serialize(s));
    expect(restored).toEqual(s);
    expect(hashState(restored)).toBe(hashState(s));
    // Из восстановленного состояния можно продолжать партию.
    const next = mustApply(restored, { casts: [], move: { pieceId: "w3", to: "a4" } });
    expect(next.turn).toBe("black");
  });

  it("детерминизм: одинаковые армии и ходы — одинаковый hashState и сериализация", () => {
    const play = () => {
      let s = createGame(armies(), { weightLimit: 20 });
      s = mustApply(s, { casts: [], move: { pieceId: "w3", to: "a3" } });
      s = mustApply(s, { casts: [], move: { pieceId: "b3", to: "a6" } });
      s = mustApply(s, { casts: [], move: { pieceId: "w4", to: "b3" } });
      return s;
    };
    const a = play();
    const b = play();
    expect(hashState(a)).toBe(hashState(b));
    expect(serialize(a)).toBe(serialize(b));
  });

  it("hashState чувствителен к щитам, КД и заморозке", () => {
    const base = createGame(armies(), { weightLimit: 20 });
    const withShield = deserialize(serialize(base));
    withShield.pieces[0]!.shield = true;
    expect(hashState(withShield)).not.toBe(hashState(base));
    const withCd = deserialize(serialize(base));
    withCd.pieces[1]!.cooldowns["shot"] = 2;
    expect(hashState(withCd)).not.toBe(hashState(base));
  });

  it("deserialize отклоняет мусор", () => {
    expect(() => deserialize("{}")).toThrow();
    expect(() => deserialize("42")).toThrow();
    expect(() => deserialize("not json")).toThrow();
  });

  it("deserialize сохранения до D22 (без totalHalfmoves) подставляет 0", () => {
    const s = createGame(armies(), { weightLimit: 20 });
    const raw = JSON.parse(serialize(s)) as Record<string, unknown>;
    delete raw["totalHalfmoves"];
    const restored = deserialize(JSON.stringify(raw));
    expect(restored.totalHalfmoves).toBe(0);
    expect(restored.pieces).toEqual(s.pieces);
  });

  it("лимит партии живёт в состоянии и переживает сериализацию (D22)", () => {
    const custom = createGame(armies(), { weightLimit: 20, maxHalfmoves: 40 });
    expect(custom.maxHalfmoves).toBe(40);
    expect(deserialize(serialize(custom)).maxHalfmoves).toBe(40);
    const standard = createGame(armies(), { weightLimit: 20 });
    expect(standard.maxHalfmoves).toBe(180);
    expect(deserialize(serialize(standard)).maxHalfmoves).toBe(180);
  });

  it("старое сохранение без maxHalfmoves получает лимит 180", () => {
    const s = createGame(armies(), { weightLimit: 20, maxHalfmoves: 40 });
    const raw = JSON.parse(serialize(s)) as Record<string, unknown>;
    delete raw["maxHalfmoves"];
    expect(deserialize(JSON.stringify(raw)).maxHalfmoves).toBe(180);
  });

  it("totalHalfmoves не входит в hashState (D22): разный счётчик — один хеш", () => {
    const specs = [
      { id: "wc", type: "commander", color: "white" as const, square: "e1" },
      { id: "wn", type: "knight", color: "white" as const, square: "b1" },
      { id: "bc", type: "commander", color: "black" as const, square: "e8" },
    ];
    const a = createTestState(specs, { turn: "white", totalHalfmoves: 0 });
    const b = createTestState(specs, { turn: "white", totalHalfmoves: 57 });
    expect(hashState(a)).toBe(hashState(b));
  });
});
