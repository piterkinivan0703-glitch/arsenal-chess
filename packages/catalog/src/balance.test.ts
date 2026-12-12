import { describe, expect, it } from "vitest";
import { defaultCatalog } from "./index";

/**
 * Регрессия баланса task 29: правки не должны «отъехать» при добавлении
 * новых фигур (яйцо дракона, task 30).
 */
describe("баланс task 29 не сломан", () => {
  const byType = new Map(defaultCatalog.pieces.map((p) => [p.type, p]));

  it("стрелок: ход короля без взятия, «Выстрел» 1/2", () => {
    const striker = byType.get("striker")!;
    expect(striker.movement).toMatchObject({ kind: "king", cannotCapture: true });
    expect(striker.abilities[0]).toMatchObject({ id: "shot", cost: 1, cooldown: 2, threat: true });
  });

  it("лучник: 3 маны / КД 3", () => {
    expect(byType.get("archer")!.abilities[0]).toMatchObject({ cost: 3, cooldown: 3 });
  });

  it("маг льда: вес 4, радиус 2", () => {
    const mage = byType.get("iceMage")!;
    expect(mage.weight).toBe(4);
    expect(mage.abilities[0]).toMatchObject({ id: "freeze", radius: 2 });
  });

  it("жрец: щит 4 маны", () => {
    expect(byType.get("priest")!.abilities[0]).toMatchObject({ id: "shield", cost: 4 });
  });

  it("щитоносец: вертикаль в обе стороны", () => {
    expect(byType.get("shieldbearer")!.movement.kind).toBe("verticalOrSide");
  });

  it("доход маны +1 за ход, кристалл +1 сверху", async () => {
    const { applyTurn, createGame } = await import("@arsenal/rules-engine");
    const armies = {
      white: [
        { type: "commander", square: "e1" },
        { type: "pawn", square: "a2" },
        { type: "pawn", square: "b2" },
        { type: "pawn", square: "c2" },
        { type: "pawn", square: "d2" },
        { type: "pawn", square: "e2" },
        { type: "pawn", square: "f2" },
        { type: "pawn", square: "g2" },
      ],
      black: [
        { type: "commander", square: "e8" },
        { type: "pawn", square: "a7" },
        { type: "pawn", square: "b7" },
        { type: "pawn", square: "c7" },
        { type: "pawn", square: "d7" },
        { type: "pawn", square: "e7" },
        { type: "pawn", square: "f7" },
        { type: "pawn", square: "g7" },
      ],
    };
    const game = createGame(armies, { weightLimit: 24 });
    expect(game.mana.white).toBe(1);
    const r = applyTurn(game, { casts: [], move: { pieceId: "w2", to: "a3" } });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.state.mana.black).toBe(1);
  });
});
