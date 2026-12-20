import { describe, expect, it } from "vitest";
import { defaultCatalog, loadCatalog, validateCatalog } from "./index";

describe("каталог MVP", () => {
  it("версия 2.0-mvp, 14 фигур", () => {
    expect(defaultCatalog.version).toBe("2.0-mvp");
    expect(defaultCatalog.pieces).toHaveLength(14);
  });

  it("типы фигур и веса", () => {
    const byType = new Map(defaultCatalog.pieces.map((p) => [p.type, p]));
    expect(byType.get("commander")?.weight).toBe(0);
    expect(byType.get("pawn")?.weight).toBe(1);
    expect(byType.get("striker")?.weight).toBe(3);
    expect(byType.get("shieldbearer")?.weight).toBe(2);
    expect(byType.get("knight")?.weight).toBe(3);
    expect(byType.get("archer")?.weight).toBe(3);
    expect(byType.get("priest")?.weight).toBe(4);
    expect(byType.get("iceMage")?.weight).toBe(4);
    expect(byType.get("dragon")?.weight).toBe(8);
    expect(byType.get("manaCrystal")?.weight).toBe(3);
  });

  it("способности: мана, КД, флаги угрозы", () => {
    const byType = new Map(defaultCatalog.pieces.map((p) => [p.type, p]));
    const shot = byType.get("striker")?.abilities[0];
    expect(shot).toMatchObject({ id: "shot", cost: 1, cooldown: 2, threat: true });
    const archerShot = byType.get("archer")?.abilities[0];
    expect(archerShot).toMatchObject({ id: "shot", cost: 3, cooldown: 3, threat: true });
    const shield = byType.get("priest")?.abilities[0];
    expect(shield).toMatchObject({ id: "shield", cost: 4, cooldown: 3, threat: false });
    const freeze = byType.get("iceMage")?.abilities[0];
    expect(freeze).toMatchObject({ id: "freeze", cost: 3, cooldown: 4, threat: false });
    const breath = byType.get("dragon")?.abilities[0];
    expect(breath).toMatchObject({ id: "breath", cost: 4, cooldown: 5, threat: true });
    expect(byType.get("commander")?.abilities).toEqual([]);
    expect(byType.get("pawn")?.abilities).toEqual([]);
    expect(byType.get("knight")?.abilities).toEqual([]);
    expect(byType.get("shieldbearer")?.abilities).toEqual([]);
    expect(byType.get("manaCrystal")?.abilities).toEqual([]);
  });

  it("валидатор принимает каталог MVP", () => {
    expect(validateCatalog(defaultCatalog)).toEqual([]);
  });

  it("валидатор отвергает мусор", () => {
    expect(validateCatalog(null).length).toBeGreaterThan(0);
    expect(validateCatalog({}).length).toBeGreaterThan(0);
    expect(validateCatalog({ version: "x", pieces: "nope" }).length).toBeGreaterThan(0);
  });

  it("валидатор отвергает дубли типов, отрицательный вес, плохой movement", () => {
    const bad = {
      version: "x",
      pieces: [
        { type: "pawn", name: "A", weight: -1, movement: { kind: "fly" }, abilities: [] },
        { type: "pawn", name: "B", weight: 1, movement: { kind: "pawn" }, abilities: [] },
      ],
    };
    const errors = validateCatalog(bad);
    expect(errors.some((e) => e.includes("вес"))).toBe(true);
    expect(errors.some((e) => e.includes("movement"))).toBe(true);
    expect(errors.some((e) => e.includes("дублирующийся"))).toBe(true);
  });

  it("валидатор отвергает отрицательную ману и плохой target", () => {
    const bad = {
      version: "x",
      pieces: [
        {
          type: "mage",
          name: "Маг",
          weight: 1,
          movement: { kind: "king" },
          abilities: [
            { id: "a", cost: -1, cooldown: 1, threat: true, target: "nowhere", effect: "destroy" },
          ],
        },
      ],
    };
    const errors = validateCatalog(bad);
    expect(errors.some((e) => e.includes("cost"))).toBe(true);
    expect(errors.some((e) => e.includes("target"))).toBe(true);
  });

  it("loadCatalog бросает на невалидном каталоге", () => {
    expect(() => loadCatalog({ version: "", pieces: [] })).toThrow();
  });
});

describe("балансовые изменения (task 29)", () => {
  const byType = new Map(defaultCatalog.pieces.map((p) => [p.type, p]));

  it("стрелок: ход короля с взятием", () => {
    const movement = byType.get("striker")!.movement;
    expect(movement.kind).toBe("king");
    expect(movement.cannotCapture).not.toBe(true);
    // Способность «Выстрел» осталась прежней.
    expect(byType.get("striker")!.abilities[0]).toMatchObject({
      id: "shot",
      cost: 1,
      cooldown: 2,
      threat: true,
    });
  });

  it("лучник: выстрел стоит 3 маны, КД 3", () => {
    expect(byType.get("archer")!.abilities[0]).toMatchObject({
      id: "shot",
      cost: 3,
      cooldown: 3,
      distance: 3,
    });
  });

  it("маг льда: вес 4, радиус заморозки 2", () => {
    expect(byType.get("iceMage")!.weight).toBe(4);
    expect(byType.get("iceMage")!.abilities[0]).toMatchObject({
      id: "freeze",
      radius: 2,
      cost: 3,
    });
  });

  it("щитоносец: вертикаль в обе стороны и вбок", () => {
    expect(byType.get("shieldbearer")!.movement.kind).toBe("verticalOrSide");
  });

  it("жрец: щит стоит 4 маны", () => {
    expect(byType.get("priest")!.abilities[0]).toMatchObject({ id: "shield", cost: 4 });
  });
});

describe('классические фигуры и совместимый король', () => {
  it.each([
    ['rook', 'Ладья', 4, 'orthogonalSlide'],
    ['bishop', 'Слон', 3, 'diagonalSlide'],
    ['queen', 'Ферзь', 7, 'queenSlide'],
  ])('%s присутствует с корректным весом и движением', (type, name, weight, kind) => {
    expect(defaultCatalog.pieces.find(p => p.type === type)).toMatchObject({type,name,weight,movement:{kind,maxDistance:7},abilities:[],rarity:'common'});
  });
  it('старый ID командира отображается как Король', () => {
    expect(defaultCatalog.pieces.find(p => p.type === 'commander')).toMatchObject({name:'Король',weight:0,movement:{kind:'king'}});
  });
});
