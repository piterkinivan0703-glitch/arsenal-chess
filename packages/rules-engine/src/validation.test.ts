import { describe, expect, it } from "vitest";
import { defaultCatalog } from "@arsenal/catalog";
import { ArmyValidationError, createGame, validateArmy } from "./index";
import type { ArmyUnit } from "./index";

const pawns = (squares: string[]): ArmyUnit[] =>
  squares.map((square) => ({ type: "pawn", square }));

function whiteArmy(): ArmyUnit[] {
  return [
    { type: "commander", square: "e1" },
    ...pawns(["a2", "b2", "c2", "d2", "e2", "f2", "g2"]),
  ];
}
function blackArmy(): ArmyUnit[] {
  return [
    { type: "commander", square: "e8" },
    ...pawns(["a7", "b7", "c7", "d7", "e7", "f7", "g7"]),
  ];
}
const codes = (units: ArmyUnit[], color: "white" | "black", limit = 30): string[] =>
  validateArmy(units, color, limit, defaultCatalog).map((e) => e.code);

describe("валидация армии", () => {
  it("валидная армия проходит; createGame применяет начало хода белых", () => {
    const s = createGame({ white: whiteArmy(), black: blackArmy() }, { weightLimit: 10 });
    expect(s.pieces).toHaveLength(16);
    // Мана за первый ход: +1 (баланс task 29).
    expect(s.mana.white).toBe(1);
    expect(s.turn).toBe("white");
    expect(s.catalogVersion).toBe("2.0-mvp");
  });

  it("щитоносец начинает партию с зарядом щита", () => {
    const white = whiteArmy();
    white[1] = { type: "shieldbearer", square: "a2" };
    const s = createGame({ white, black: blackArmy() }, { weightLimit: 10 });
    expect(s.pieces.find((p) => p.type === "shieldbearer")!.shield).toBe(true);
  });

  it("7 юнитов отклонено", () => {
    expect(codes(whiteArmy().slice(0, 7), "white")).toContain("TOO_FEW_UNITS");
  });

  it("17 юнитов отклонено", () => {
    const units = [
      { type: "commander", square: "e1" },
      ...pawns(["a1", "b1", "c1", "d1", "f1", "g1", "h1", "a2", "b2", "c2", "d2", "e2", "f2", "g2", "h2", "h1".slice(0, 2)]),
    ];
    // 1 + 16 клеток зоны = 17 при одном дубле; главное — код TOO_MANY_UNITS первый.
    const errs = validateArmy(units.slice(0, 17), "white", 100, defaultCatalog);
    expect(errs[0]!.code).toBe("TOO_MANY_UNITS");
  });

  it("перевес отклонён", () => {
    expect(codes(whiteArmy(), "white", 5)).toContain("WEIGHT_EXCEEDED");
  });

  it("два командира отклонено", () => {
    const units = [...whiteArmy(), { type: "commander", square: "a1" }];
    expect(codes(units, "white")).toContain("MULTIPLE_COMMANDERS");
  });

  it("нет командира — отклонено", () => {
    expect(codes(pawns(["a2", "b2", "c2", "d2", "e2", "f2", "g2", "h2"]), "white")).toContain(
      "MISSING_COMMANDER",
    );
  });

  it("расстановка вне стартовой зоны отклонена (белые и чёрные)", () => {
    const white = whiteArmy();
    white[1] = { type: "pawn", square: "a3" };
    expect(codes(white, "white")).toContain("OUTSIDE_START_ZONE");
    const black = blackArmy();
    black[1] = { type: "pawn", square: "a6" };
    expect(codes(black, "black")).toContain("OUTSIDE_START_ZONE");
  });

  it("пересечение клеток отклонено", () => {
    const units = whiteArmy();
    units[2] = { type: "pawn", square: "a2" };
    expect(codes(units, "white")).toContain("OVERLAPPING_SQUARES");
  });

  it("два кристалла отклонено", () => {
    const units: ArmyUnit[] = [
      { type: "commander", square: "e1" },
      { type: "manaCrystal", square: "a1" },
      { type: "manaCrystal", square: "b1" },
      ...pawns(["a2", "b2", "c2", "d2", "e2"]),
    ];
    expect(codes(units, "white")).toContain("TOO_MANY_CRYSTALS");
  });

  it("две фигуры с весом ≥ 8 отклонены", () => {
    const units: ArmyUnit[] = [
      { type: "commander", square: "e1" },
      { type: "dragon", square: "a1" },
      { type: "dragon", square: "b1" },
      ...pawns(["a2", "b2", "c2", "d2", "e2"]),
    ];
    expect(codes(units, "white")).toContain("TOO_MANY_HEAVY");
  });

  it("неизвестный тип фигуры отклонён", () => {
    const units = whiteArmy();
    units[1] = { type: "tank", square: "a2" };
    expect(codes(units, "white")).toContain("UNKNOWN_PIECE");
  });

  it("createGame бросает ArmyValidationError с русским сообщением", () => {
    let caught: unknown;
    try {
      createGame({ white: whiteArmy().slice(0, 7), black: blackArmy() }, { weightLimit: 10 });
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(ArmyValidationError);
    expect((caught as ArmyValidationError).code).toBe("TOO_FEW_UNITS");
    expect((caught as Error).message).toMatch(/минимум 8/);
  });
});
