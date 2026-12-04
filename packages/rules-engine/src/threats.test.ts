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
}

function stateWith(pieces: Spec[], frozenThisTurn: string[] = []): GameState {
  return {
    pieces: pieces.map((p, i) => ({
      id: p.id ?? `p${i}`,
      type: p.type,
      color: p.color,
      square: p.square,
      shield: p.shield ?? false,
      frozen: p.frozen ?? 0,
      cooldowns: {},
    })),
    turn: "white",
    mana: { white: 0, black: 0 },
    halfmoveClock: 0,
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
    const s = stateWith([
      { type: "commander", color: "white", square: "e1" },
      { type: "archer", color: "black", square: "h4" },
    ]);
    expect(isInCheck(s, "white", defaultCatalog)).toBe(true);
  });

  it("дыхание дракона даёт шах, если командир в зоне", () => {
    const s = stateWith([
      { type: "commander", color: "white", square: "e6" },
      { type: "dragon", color: "black", square: "d4" },
    ]);
    expect(isInCheck(s, "white", defaultCatalog)).toBe(true);
  });

  it("дыхание игнорирует блокировку", () => {
    const s = stateWith([
      { type: "commander", color: "white", square: "e6" },
      { type: "dragon", color: "black", square: "d4" },
      { type: "pawn", color: "black", square: "d5" },
      { type: "pawn", color: "black", square: "e5" },
    ]);
    expect(isInCheck(s, "white", defaultCatalog)).toBe(true);
  });

  it("замороженная фигура не создаёт угроз", () => {
    const frozen = stateWith(
      [
        { id: "k", type: "commander", color: "white", square: "e1" },
        { id: "n", type: "knight", color: "black", square: "d3" },
      ],
      ["n"],
    );
    expect(isInCheck(frozen, "white", defaultCatalog)).toBe(false);
    const counter = stateWith([
      { id: "k", type: "commander", color: "white", square: "e1" },
      { id: "n", type: "knight", color: "black", square: "d3", frozen: 1 },
    ]);
    expect(isInCheck(counter, "white", defaultCatalog)).toBe(false);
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
