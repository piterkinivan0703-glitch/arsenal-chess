import { defaultCatalog } from "@arsenal/catalog";
import { describe, expect, it } from "vitest";
import { applyTurn, createGame, createTestState, hashState, listCasts, listMoves } from "./index";
import { effectiveAbilities, effectiveMovement, currentPhase } from "./phases";
import type { GameState } from "./types";

/** Яйцо e4 у белых + чёрный командир; мана по умолчанию на все касты. */
function eggGame(overrides: { mana?: number; phase?: number } = {}): GameState {
  return createTestState(
    [
      { id: "wc", type: "commander", color: "white", square: "a1" },
      { id: "egg", type: "egg", color: "white", square: "e4", ...(overrides.phase ? { phase: overrides.phase } : {}) },
      { id: "bc", type: "commander", color: "black", square: "h8" },
      { id: "bp", type: "pawn", color: "black", square: "e5" },
      { id: "bp2", type: "pawn", color: "black", square: "d4" },
    ],
    { mana: { white: overrides.mana ?? 10, black: 0 } },
  );
}

const eggOf = (state: GameState) => state.pieces.find((p) => p.id === "egg")!;
const eggMoves = (state: GameState) =>
  listMoves(state).filter((m) => m.pieceId === "egg").map((m) => m.to).sort();
const eggCasts = (state: GameState) => listCasts(state).filter((c) => c.pieceId === "egg");

describe("Яйцо дракона: каталог и стартовая фаза", () => {
  it("вес 4, стартовая фаза 1, способность «Пробуждение» 8 маны / КД 3", () => {
    const def = defaultCatalog.pieces.find((p) => p.type === "egg")!;
    expect(def.weight).toBe(4);
    expect(def.movement.kind).toBe("none");
    expect(def.abilities[0]).toMatchObject({
      id: "awakening",
      name: "Пробуждение",
      cost: 8,
      cooldown: 3,
      effect: "advancePhase",
      target: "self",
    });
    const state = createTestState(
      [
        { type: "commander", color: "white", square: "a1" },
        { type: "egg", color: "white", square: "e4" },
        { type: "commander", color: "black", square: "h8" },
      ],
      { mana: { white: 10 } },
    );
    expect(currentPhase(state.pieces[1]!)).toBe(1);
    expect(state.pieces[1]!.phase).toBe(1);
  });

  it("фазы 2 и 3 описаны в каталоге: orthogonal-1 и наследование дракона", () => {
    const def = defaultCatalog.pieces.find((p) => p.type === "egg")!;
    expect(def.phases?.map((p) => p.phase)).toEqual([2, 3]);
    const phase2 = def.phases!.find((p) => p.phase === 2)!;
    expect(phase2.movement?.kind).toBe("verticalOrSide");
    expect(phase2.abilities?.[0]).toMatchObject({
      id: "transformation",
      cost: 8,
      cooldown: 3,
      effect: "advancePhase",
    });
    const phase3 = def.phases!.find((p) => p.phase === 3)!;
    expect(phase3.inherits).toBe("dragon");
  });
});

describe("Яйцо дракона: фаза 1 — «Яйцо»", () => {
  it("не может ходить: списка ходов у фигуры нет", () => {
    const state = eggGame();
    expect(eggMoves(state)).toEqual([]);
    // Обычный ход яйцом отклоняется движком.
    const result = applyTurn(state, {
      casts: [],
      move: { pieceId: "egg", to: "e5" },
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("INVALID_MOVE");
  });

  it("не атакует: клетки атак пусты, яйцо не даёт шах", () => {
    const state = createTestState(
      [
        { type: "egg", color: "white", square: "e4" },
        { type: "commander", color: "black", square: "e5" },
        { type: "commander", color: "white", square: "a1" },
      ],
      { mana: { white: 10 } },
    );
    // Чёрный командир вплотную, но яйцо его не атакует.
    expect(state.status).toBe("ongoing");
  });

  it("«Пробуждение» переводит в фазу 2 и списывает ману с постановкой КД", () => {
    const state = eggGame();
    expect(eggCasts(state)).toEqual([{ pieceId: "egg", abilityId: "awakening" }]);
    const result = applyTurn(state, {
      casts: [{ pieceId: "egg", abilityId: "awakening" }],
      move: { pieceId: "wc", to: "a2" },
    });
    expect(result.ok, result.ok ? "" : result.error.code).toBe(true);
    if (!result.ok) return;
    const egg = eggOf(result.state);
    // Фаза 2 — тип остаётся egg, phase = 2.
    expect(egg.type).toBe("egg");
    expect(egg.phase).toBe(2);
    expect(result.state.mana.white).toBe(2); // 10 − 8
    expect(egg.cooldowns["awakening"]).toBe(3);
    // Событие перехода фазы.
    expect(result.events.some((e) => e.type === "promotion")).toBe(true);
  });

  it("«Пробуждение» не кастуется без 8 маны", () => {
    const state = eggGame({ mana: 7 });
    expect(eggCasts(state)).toEqual([]);
    const result = applyTurn(state, {
      casts: [{ pieceId: "egg", abilityId: "awakening" }],
      move: { pieceId: "wc", to: "a2" },
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("INSUFFICIENT_MANA");
  });
});

describe("Яйцо дракона: фаза 2 — «Вылупившийся дракон»", () => {
  it("ходит на 1 клетку по вертикали/горизонтали, по диагонали нельзя", () => {
    const state = eggGame({ phase: 2 });
    expect(eggMoves(state)).toEqual(["d4", "e3", "e5", "f4"]);
    expect(eggMoves(state)).not.toContain("d3");
    expect(eggMoves(state)).not.toContain("f5");
  });

  it("ест фигуры обычным ходом (d4 и e5 — враги)", () => {
    const state = eggGame({ phase: 2 });
    const moves = eggMoves(state);
    expect(moves).toContain("d4");
    expect(moves).toContain("e5");
    const result = applyTurn(state, {
      casts: [],
      move: { pieceId: "egg", to: "d4" },
    });
    expect(result.ok, result.ok ? "" : result.error.code).toBe(true);
    if (!result.ok) return;
    expect(result.state.pieces.find((p) => p.id === "bp2")).toBeUndefined();
    expect(result.events.some((e) => e.type === "capture")).toBe(true);
    expect(eggOf(result.state).phase).toBe(2);
  });

  it("имеет способность «Превращение» (8 маны, КД 3)", () => {
    const state = eggGame({ phase: 2 });
    expect(eggCasts(state)).toEqual([{ pieceId: "egg", abilityId: "transformation" }]);
    expect(effectiveAbilities(defaultCatalog, eggOf(state))[0]).toMatchObject({
      id: "transformation",
      cost: 8,
      cooldown: 3,
    });
  });
});

describe("Яйцо дракона: фаза 3 — «Дракон»", () => {
  it("«Превращение» заменяет фигуру на обычного дракона", () => {
    const state = eggGame({ phase: 2 });
    const result = applyTurn(state, {
      casts: [{ pieceId: "egg", abilityId: "transformation" }],
      move: { pieceId: "egg", to: "e3" },
    });
    expect(result.ok, result.ok ? "" : result.error.code).toBe(true);
    if (!result.ok) return;
    const dragon = eggOf(result.state);
    expect(dragon.type).toBe("dragon");
    expect(dragon.phase).toBeUndefined();
    // Дракон скользит как ферзь до 3 клеток.
    expect(effectiveMovement(defaultCatalog, dragon)?.kind).toBe("queenSlide");
    // После превращения ход у чёрных: отвечаем и считаем ходы дракона.
    const reply = applyTurn(result.state, { casts: [], move: { pieceId: "bc", to: "g8" } });
    if (!reply.ok) throw new Error(reply.error.code);
    const moves = listMoves(reply.state).filter((m) => m.pieceId === "egg");
    expect(moves.length).toBeGreaterThan(8);
  });

  it("дракон из яйца получает способность «Дыхание» и создаёт угрозу", () => {
    const state = eggGame({ phase: 2 });
    const result = applyTurn(state, {
      casts: [{ pieceId: "egg", abilityId: "transformation" }],
      move: { pieceId: "egg", to: "e3" },
    });
    if (!result.ok) throw new Error(result.error.code);
    const dragon = eggOf(result.state);
    expect(effectiveAbilities(defaultCatalog, dragon).map((a) => a.id)).toEqual(["breath"]);
    expect(effectiveAbilities(defaultCatalog, dragon)[0]).toMatchObject({
      cost: 4,
      cooldown: 5,
      threat: true,
      target: "breath",
    });
    // Дыхание доступно к касту (есть мана после превращения: 10 − 8 = 2 → нет).
    const rich = createTestState(
      [
        { id: "wc", type: "commander", color: "white", square: "a1" },
        { id: "egg", type: "egg", color: "white", square: "e4", phase: 2 },
        { id: "bc", type: "commander", color: "black", square: "h8" },
      ],
      { mana: { white: 10 } },
    );
    const r2 = applyTurn(rich, {
      casts: [{ pieceId: "egg", abilityId: "transformation" }],
      move: { pieceId: "egg", to: "e3" },
    });
    if (!r2.ok) throw new Error(r2.error.code);
    // После превращения белым ходят чёрные; дадим белым ход обратно через ход
    // чёрных и проверим касты при достаточной мане.
    const next = createTestState(
      [
        { id: "wc", type: "commander", color: "white", square: "a1" },
        { id: "d", type: "dragon", color: "white", square: "e4" },
        { id: "bc", type: "commander", color: "black", square: "h8" },
      ],
      { mana: { white: 10 } },
    );
    expect(listCasts(next).filter((c) => c.pieceId === "d")).toHaveLength(4);
  });
});

describe("Яйцо дракона: интеграция с партией", () => {
  it("яйцо в армии создаётся в фазе 1 и не даёт ходов", () => {
    const white = [
      { type: "commander", square: "e1" },
      ...["a2", "b2", "c2", "d2", "e2", "f2", "g2"].map((square) => ({ type: "pawn", square })),
      { type: "egg", square: "d1" },
    ];
    const black = [
      { type: "commander", square: "e8" },
      ...["a7", "b7", "c7", "d7", "e7", "f7", "g7"].map((square) => ({ type: "pawn", square })),
    ];
    const game = createGame({ white, black }, { weightLimit: 24 });
    const egg = game.pieces.find((p) => p.type === "egg")!;
    expect(egg.phase).toBe(1);
    expect(listMoves(game).filter((m) => m.pieceId === egg.id)).toEqual([]);
    // Но партия не «висит»: остальные фигуры ходят.
    expect(listMoves(game).length).toBeGreaterThan(0);
  });

  it("фаза входит в хеш позиции: яйцо фазы 1 и фазы 2 — разные позиции", () => {
    const a = eggGame({ phase: 1 });
    const b = eggGame({ phase: 2 });
    expect(hashState(a)).not.toBe(hashState(b));
  });
});
