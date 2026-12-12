import { describe, expect, it } from "vitest";
import { defaultCatalog } from "@arsenal/catalog";
import { createTestState, isInCheck, listMoves, previewCasts, serialize } from "./index";
import type { Cast } from "./index";

const shot: Cast = { pieceId: "s1", abilityId: "shot", target: "e6" };
const shot2: Cast = { pieceId: "s2", abilityId: "shot", target: "a6" };

function position(options: { mana?: number; shield?: boolean; cooldown?: number; frozen?: boolean } = {}) {
  return createTestState([
    { id: "wc", type: "commander", color: "white", square: "h1" },
    { id: "s1", type: "striker", color: "white", square: "c6", cooldowns: { shot: options.cooldown ?? 0 } },
    { id: "s2", type: "striker", color: "white", square: "a4" },
    { id: "wp", type: "pawn", color: "white", square: "e5" },
    { id: "bc", type: "commander", color: "black", square: "h8" },
    { id: "b1", type: "pawn", color: "black", square: "e6", shield: options.shield ?? false },
    { id: "b2", type: "pawn", color: "black", square: "a6", cooldowns: { other: 3 } },
  ], { turn: "white", mana: { white: options.mana ?? 5, black: 4 }, frozenThisTurn: options.frozen ? ["s1"] : [] });
}

describe("previewCasts", () => {
  it("пустой список возвращает независимую копию без событий", () => {
    const state = position();
    const result = previewCasts(state, []);
    expect("state" in result).toBe(true);
    if (!("state" in result)) return;
    expect(result.state).toEqual(state);
    expect(result.state).not.toBe(state);
    expect(result.state.pieces[0]).not.toBe(state.pieces[0]);
    expect(result.events).toEqual([]);
  });

  it("выстрел уничтожает цель, списывает ману и ставит КД, не меняя оригинал", () => {
    const state = position();
    const before = serialize(state);
    const result = previewCasts(state, [shot]);
    if (!("state" in result)) throw new Error(result.error);
    expect(result.state.mana.white).toBe(4);
    expect(result.state.pieces.find(p => p.id === "s1")?.cooldowns.shot).toBe(2);
    expect(result.state.pieces.find(p => p.id === "b1")).toBeUndefined();
    expect(result.events.map(e => e.type)).toEqual(["cast", "capture"]);
    expect(serialize(state)).toBe(before);
  });

  it("выстрел снимает щит, не уничтожая цель", () => {
    const result = previewCasts(position({ shield: true }), [shot]);
    if (!("state" in result)) throw new Error(result.error);
    expect(result.state.pieces.find(p => p.id === "b1")?.shield).toBe(false);
    expect(result.events.map(e => e.type)).toEqual(["cast", "shieldBreak"]);
  });

  it("применяет щит и заморозку, не запуская начало хода цели", () => {
    const state = createTestState([
      { id: "wc", type: "commander", color: "white", square: "h1" },
      { id: "priest", type: "priest", color: "white", square: "b2" },
      { id: "ally", type: "pawn", color: "white", square: "a2" },
      { id: "mage", type: "iceMage", color: "white", square: "d4" },
      { id: "bc", type: "commander", color: "black", square: "h8" },
      { id: "enemy", type: "pawn", color: "black", square: "e6" },
    ], { mana: { white: 10 } });
    const result = previewCasts(state, [
      { pieceId: "priest", abilityId: "shield", target: "a2" },
      { pieceId: "mage", abilityId: "freeze", target: "e6" },
    ]);
    if (!("state" in result)) throw new Error(result.error);
    expect(result.state.pieces.find(p => p.id === "ally")?.shield).toBe(true);
    expect(result.state.pieces.find(p => p.id === "enemy")?.frozen).toBe(1);
    expect(result.state.mana.white).toBe(3);
    expect(result.events.map(e => e.type)).toEqual(["cast", "shieldGain", "cast", "freeze"]);
    expect(state.pieces.find(p => p.id === "enemy")?.frozen).toBe(0);
  });

  it("последовательно применяет два каста и сохраняет порядок событий", () => {
    const state = position();
    const result = previewCasts(state, [shot, shot2]);
    if (!("state" in result)) throw new Error(result.error);
    expect(result.state.mana.white).toBe(3);
    expect(result.state.pieces.find(p => p.id === "s1")?.cooldowns.shot).toBe(2);
    expect(result.state.pieces.find(p => p.id === "s2")?.cooldowns.shot).toBe(2);
    expect(result.state.pieces.filter(p => p.id === "b1" || p.id === "b2")).toEqual([]);
    expect(result.events.map(e => e.type)).toEqual(["cast", "capture", "cast", "capture"]);
  });

  it("отклоняет три каста и не мутирует оригинал", () => {
    const state = position();
    const before = serialize(state);
    expect(previewCasts(state, [shot, shot2, shot])).toEqual({ error: expect.stringContaining("двух") });
    expect(serialize(state)).toBe(before);
  });

  it.each([
    ["мало маны", position({ mana: 0 }), shot, "маны"],
    ["КД", position({ cooldown: 1 }), shot, "перезаряжается"],
    ["цель", position(), { ...shot, target: "e7" }, "цель"],
    ["заморозка", position({ frozen: true }), shot, "заморожена"],
  ])("отклоняет: %s", (_name, state, cast, message) => {
    const before = serialize(state);
    expect(previewCasts(state, [cast])).toEqual({ error: expect.stringContaining(message) });
    expect(serialize(state)).toBe(before);
  });

  it("ошибка второго каста атомарна и проверяется на результате первого", () => {
    const state = position({ mana: 1 });
    const before = serialize(state);
    expect(previewCasts(state, [shot, shot2])).toEqual({ error: expect.stringContaining("маны") });
    expect(serialize(state)).toBe(before);
    expect(previewCasts(position(), [shot, shot])).toEqual({ error: expect.stringContaining("перезаряжается") });
  });

  it("не передаёт ход и не запускает начало следующего хода", () => {
    const state = position();
    const result = previewCasts(state, [shot]);
    if (!("state" in result)) throw new Error(result.error);
    expect(result.state.turn).toBe(state.turn);
    expect(result.state.mana.black).toBe(4);
    expect(result.state.pieces.find(p => p.id === "b2")?.cooldowns.other).toBe(3);
    expect(result.state.turnNumber).toEqual(state.turnNumber);
    expect(result.state.totalHalfmoves).toBe(state.totalHalfmoves);
    expect(result.state.halfmoveClock).toBe(state.halfmoveClock);
    expect(result.state.history).toEqual(state.history);
    expect(result.state.status).toBe(state.status);
  });

  it("listMoves на исходном состоянии учитывает выбранный каст", () => {
    const state = position();
    const move = { pieceId: "wp", to: "e6" };
    expect(listMoves(state)).not.toContainEqual(move);
    const preview = previewCasts(state, [shot]);
    if (!("state" in preview)) throw new Error(preview.error);
    expect(preview.state.pieces.find(p => p.square === "e6")).toBeUndefined();
    expect(listMoves(state, [shot])).toContainEqual(move);
  });

  it("не проверяет шах после промежуточного каста", () => {
    const state = createTestState([
      { id: "wc", type: "commander", color: "white", square: "e1" },
      { id: "ws", type: "striker", color: "white", square: "c3" },
      { id: "bc", type: "commander", color: "black", square: "h8" },
      { id: "ba", type: "archer", color: "black", square: "e4" },
      { id: "bb", type: "pawn", color: "black", square: "e3" },
      // Чёрным нужна мана ≥2: лучник должен честно угрожать (cost 3, доход +1).
    ], { mana: { white: 5, black: 2 } });
    const preview = previewCasts(state, [{ pieceId: "ws", abilityId: "shot", target: "e3" }]);
    if (!("state" in preview)) throw new Error(preview.error);
    expect(isInCheck(preview.state, "white", defaultCatalog)).toBe(true);
    expect(preview.state.status).toBe(state.status);
  });
});
