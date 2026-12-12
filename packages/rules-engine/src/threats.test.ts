import { defaultCatalog } from "@arsenal/catalog";
import { describe, expect, it } from "vitest";
import { isInCheck, isSquareAttacked } from "./threats";
import type { Color, GameState } from "./types";

interface Spec {
  id?: string;
  type: string;
  color: Color;
  square: string;
  shield?: boolean;
  frozen?: number;
  cooldowns?: Record<string, number>;
}

function stateWith(
  pieces: Spec[],
  frozenThisTurn: string[] = [],
  mana: Record<Color, number> = { white: 0, black: 0 },
): GameState {
  return {
    pieces: pieces.map((p, i) => ({
      id: p.id ?? `p${i}`,
      type: p.type,
      color: p.color,
      square: p.square,
      shield: p.shield ?? false,
      frozen: p.frozen ?? 0,
      cooldowns: { ...(p.cooldowns ?? {}) },
    })),
    turn: "white",
    mana,
    halfmoveClock: 0,
    totalHalfmoves: 0,
    maxHalfmoves: 180,
    turnNumber: { white: 1, black: 1 },
    frozenThisTurn,
    history: [],
    status: "ongoing",
    winner: null,
    catalogVersion: "2.0-mvp",
  };
}

describe("шах и угрозы", () => {
  it("конь даёт шах", () => {
    const s = stateWith([
      { type: "commander", color: "white", square: "e1" },
      { type: "knight", color: "black", square: "d3" },
    ]);
    expect(isInCheck(s, "white", defaultCatalog)).toBe(true);
  });

  it("пешка атакует по диагонали вперёд, но не прямо", () => {
    const diag = stateWith([
      { type: "commander", color: "white", square: "e4" },
      { type: "pawn", color: "black", square: "d5" },
    ]);
    expect(isInCheck(diag, "white", defaultCatalog)).toBe(true);
    const straight = stateWith([
      { type: "commander", color: "white", square: "e4" },
      { type: "pawn", color: "black", square: "e5" },
    ]);
    expect(isInCheck(straight, "white", defaultCatalog)).toBe(false);
  });

  it("выстрел стрелка даёт шах при свободной линии", () => {
    const s = stateWith([
      { type: "commander", color: "white", square: "e1" },
      { type: "striker", color: "black", square: "e3" },
    ]);
    expect(isInCheck(s, "white", defaultCatalog)).toBe(true);
  });

  it("выстрел стрелка блокируется промежуточной фигурой", () => {
    const s = stateWith([
      { type: "commander", color: "white", square: "e1" },
      { type: "striker", color: "black", square: "e3" },
      { type: "pawn", color: "black", square: "e2" },
    ]);
    expect(isInCheck(s, "white", defaultCatalog)).toBe(false);
  });

  it("выстрел лучника даёт шах по диагонали", () => {
    const s = stateWith(
      [
        { type: "commander", color: "white", square: "e1" },
        { type: "archer", color: "black", square: "h4" },
      ],
      [],
      { white: 0, black: 3 },
    );
    expect(isInCheck(s, "white", defaultCatalog)).toBe(true);
  });

  it("дыхание дракона даёт шах, если командир в зоне", () => {
    // Мана чёрных 3: mana' = 3 + 1 = 4 — хватает на дыхание (D9, честные угрозы).
    const s = stateWith(
      [
        { type: "commander", color: "white", square: "e6" },
        { type: "dragon", color: "black", square: "d4" },
      ],
      [],
      { white: 0, black: 3 },
    );
    expect(isInCheck(s, "white", defaultCatalog)).toBe(true);
  });

  it("дыхание игнорирует блокировку", () => {
    const s = stateWith(
      [
        { type: "commander", color: "white", square: "e6" },
        { type: "dragon", color: "black", square: "d4" },
        { type: "pawn", color: "black", square: "d5" },
        { type: "pawn", color: "black", square: "e5" },
      ],
      [],
      { white: 0, black: 3 },
    );
    expect(isInCheck(s, "white", defaultCatalog)).toBe(true);
  });

  it("замороженный конь (frozen > 0) не создаёт угроз: шах снят", () => {
    const s = stateWith([
      { id: "k", type: "commander", color: "white", square: "e1" },
      { id: "n", type: "knight", color: "black", square: "d3", frozen: 1 },
    ]);
    expect(isInCheck(s, "white", defaultCatalog)).toBe(false);
  });

  it("замороженный ферзь (после превращения) не создаёт угроз: шах снят", () => {
    const mk = (frozen: number): GameState =>
      stateWith([
        { type: "commander", color: "white", square: "e1" },
        { type: "queen", color: "black", square: "e5", frozen },
      ]);
    expect(isInCheck(mk(0), "white", defaultCatalog)).toBe(true); // контроль: шах есть
    expect(isInCheck(mk(1), "white", defaultCatalog)).toBe(false); // заморозка глушит и обычную атаку
  });

  it("фигура из frozenThisTurn уже пропустила ход: на следующем действует и снова угрожает", () => {
    const s = stateWith(
      [
        { id: "k", type: "commander", color: "white", square: "e1" },
        { id: "n", type: "knight", color: "black", square: "d3" },
      ],
      ["n"],
    );
    expect(isInCheck(s, "white", defaultCatalog)).toBe(true);
  });

  it("щит на командире шах не снимает", () => {
    const s = stateWith([
      { type: "commander", color: "white", square: "e1", shield: true },
      { type: "knight", color: "black", square: "d3" },
    ]);
    expect(isInCheck(s, "white", defaultCatalog)).toBe(true);
  });

  it("заморозка ледяного мага не является угрозой", () => {
    const s = stateWith([
      { type: "commander", color: "white", square: "e1" },
      { type: "iceMage", color: "black", square: "e3" },
    ]);
    expect(isSquareAttacked(s, "e1", "black", defaultCatalog)).toBe(false);
  });

  it("нет командира — нет шаха", () => {
    const s = stateWith([{ type: "knight", color: "black", square: "d3" }]);
    expect(isInCheck(s, "white", defaultCatalog)).toBe(false);
  });

  it("скольжение блокируется своей фигурой", () => {
    const s = stateWith([
      { type: "commander", color: "white", square: "e1" },
      { type: "dragon", color: "black", square: "e4" },
      { type: "pawn", color: "black", square: "e2" },
    ]);
    expect(isInCheck(s, "white", defaultCatalog)).toBe(false);
  });
});

describe("честные угрозы (D9): проекция ресурсов на следующий ход атакующего", () => {
  // Лучник e4 угрожает командиру e1 выстрелом по файлу (дистанция 3, линия свободна).
  const archerVsCommander = (blackMana: number, shotCd: number): GameState =>
    stateWith(
      [
        { type: "commander", color: "white", square: "e1" },
        { type: "archer", color: "black", square: "e4", cooldowns: { shot: shotCd } },
      ],
      [],
      { white: 0, black: blackMana },
    );

  it("лучник с КД 2 и 0 маны — не шах (cd' = 1)", () => {
    expect(isInCheck(archerVsCommander(0, 2), "white", defaultCatalog)).toBe(false);
  });

  it("лучник с КД 1 и 1 маны — не шах (cd' = 0, mana' = 1 + 1 = 2 < 3)", () => {
    expect(isInCheck(archerVsCommander(1, 1), "white", defaultCatalog)).toBe(false);
  });

  it("лучник с КД 1 и 2 маны — шах (cd' = 0, mana' = 2 + 1 = 3 = cost)", () => {
    expect(isInCheck(archerVsCommander(2, 1), "white", defaultCatalog)).toBe(true);
  });

  it("лучник с КД 0 и 0 маны — не шах (доход +1 не покрывает стоимость 3)", () => {
    expect(isInCheck(archerVsCommander(0, 0), "white", defaultCatalog)).toBe(false);
  });

  // Дракон d4, командир e6 — в конусе дыхания N, обычной атакой не накрыт.
  const dragonVsCommander = (
    blackMana: number,
    breathCd: number,
    withCrystal: boolean,
    dragonFrozen = 0,
  ): GameState =>
    stateWith(
      [
        { type: "commander", color: "white", square: "e6" },
        {
          type: "dragon",
          color: "black",
          square: "d4",
          cooldowns: { breath: breathCd },
          frozen: dragonFrozen,
        },
        ...(withCrystal
          ? [{ type: "manaCrystal", color: "black" as const, square: "a8" }]
          : []),
      ],
      [],
      { white: 0, black: blackMana },
    );

  it("дракон при мане 1 и 2 — не шах (mana' = 2 + 1 = 3 < 4)", () => {
    expect(isInCheck(dragonVsCommander(1, 0, false), "white", defaultCatalog)).toBe(false);
    expect(isInCheck(dragonVsCommander(2, 0, false), "white", defaultCatalog)).toBe(false);
  });

  it("дракон при мане 3 — шах (mana' = 4)", () => {
    expect(isInCheck(dragonVsCommander(3, 0, false), "white", defaultCatalog)).toBe(true);
  });

  it("кристалл меняет порог: дракон при мане 2 с кристаллом — шах (mana' = 2 + 1 + 1 = 4)", () => {
    expect(isInCheck(dragonVsCommander(2, 0, true), "white", defaultCatalog)).toBe(true);
  });

  it("дракон с КД 1 при полной мане — шах (cd' = 0), с КД 2 — нет (cd' = 1)", () => {
    expect(isInCheck(dragonVsCommander(10, 1, false), "white", defaultCatalog)).toBe(true);
    expect(isInCheck(dragonVsCommander(10, 2, false), "white", defaultCatalog)).toBe(false);
  });

  it("замороженный атакующий — не шах даже при полной мане и КД 0", () => {
    const frozenArcher = stateWith(
      [
        { type: "commander", color: "white", square: "e1" },
        { type: "archer", color: "black", square: "e4", frozen: 1 },
      ],
      [],
      { white: 0, black: 10 },
    );
    expect(isInCheck(frozenArcher, "white", defaultCatalog)).toBe(false);
    expect(isInCheck(dragonVsCommander(10, 0, false, 1), "white", defaultCatalog)).toBe(false);
  });

  it("закрытая линия отменяет угрозу даже при честных ресурсах", () => {
    const s = stateWith(
      [
        { type: "commander", color: "white", square: "e1" },
        { type: "archer", color: "black", square: "e4" },
        { type: "pawn", color: "white", square: "e2" },
      ],
      [],
      { white: 0, black: 10 },
    );
    expect(isInCheck(s, "white", defaultCatalog)).toBe(false);
  });
});
