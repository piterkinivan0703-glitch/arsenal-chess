import { describe, expect, it } from "vitest";
import {
  ENCYCLOPEDIA_ROLES,
  attackPatternOf,
  defaultCatalog,
  encyclopediaEntries,
  getEntry,
  loadEncyclopedia,
  validateEncyclopedia,
} from "./index";
import encyclopediaJson from "./encyclopedia.json";

describe("справочник «Кодекс» (@arsenal/catalog)", () => {
  it("содержит ровно одну запись на каждую фигуру каталога в том же порядке", () => {
    expect(encyclopediaEntries.map((e) => e.id)).toEqual(defaultCatalog.pieces.map((p) => p.type));
    expect(validateEncyclopedia(encyclopediaJson)).toEqual([]);
  });

  it("loadEncyclopedia возвращает все 11 записей, getEntry ищет по id", async () => {
    const loaded = await loadEncyclopedia();
    expect(loaded).toHaveLength(11);
    expect(getEntry("striker")?.name).toBe("Стрелок");
    expect(getEntry("dragon")?.role).toBe("caster");
    expect(getEntry("egg")?.name).toBe("Яйцо дракона");
    expect(getEntry("unknown-piece")).toBeUndefined();
  });

  it("у яйца дракона описаны все три фазы", () => {
    const egg = getEntry("egg");
    expect(egg?.phases?.map((p) => p.phase)).toEqual([1, 2, 3]);
    expect(egg?.phases?.map((p) => p.name)).toEqual(["Яйцо", "Вылупившийся дракон", "Дракон"]);
    for (const phase of egg!.phases!) expect(phase.movement.length).toBeGreaterThan(10);
    expect(egg?.ability).toMatchObject({ name: "Пробуждение", manaCost: 9, cooldown: 3 });
  });

  it("стоимость маны, КД и флаг угрозы совпадают с каталогом", () => {
    for (const piece of defaultCatalog.pieces) {
      const entry = getEntry(piece.type);
      expect(entry).toBeDefined();
      const ability = piece.abilities[0];
      if (!ability) {
        expect(entry?.ability).toBeNull();
      } else {
        expect(entry?.ability).toMatchObject({
          name: ability.name,
          manaCost: ability.cost,
          cooldown: ability.cooldown,
          threat: ability.threat,
        });
      }
      // У многофазных фигур пассивка описывает фазы (у яйца в каталоге пассивки нет).
      expect(Boolean(entry?.passive)).toBe(
        Boolean(piece.passive) || piece.type === "commander" || Boolean(piece.phases?.length),
      );
    }
  });

  it("роли корректны, советы практичные (1–3 строки)", () => {
    for (const entry of encyclopediaEntries) {
      expect(ENCYCLOPEDIA_ROLES).toContain(entry.role);
      expect(entry.tips.length).toBeGreaterThanOrEqual(1);
      expect(entry.tips.length).toBeLessThanOrEqual(3);
    }
  });

  it("схемы ходов: у командира 8 клеток, у пехотинца 1 вперёд + 1 стартовая + 2 взятия, у дракона 16 по линиям", () => {
    const commander = getEntry("commander");
    expect(commander?.movementPattern).toHaveLength(8);
    expect(attackPatternOf(commander!)).toHaveLength(8);
    expect(attackPatternOf("commander")).toHaveLength(8);

    const pawn = getEntry("pawn");
    expect(pawn?.movementPattern).toEqual([[0, 1]]);
    expect(pawn?.initialMovePattern).toEqual([[0, 2]]);
    expect(attackPatternOf(pawn!)).toEqual([
      [-1, 1],
      [1, 1],
    ]);
    expect(attackPatternOf("pawn")).toEqual([
      [-1, 1],
      [1, 1],
    ]);

    const dragon = getEntry("dragon");
    expect(dragon?.movementPattern).toHaveLength(16);
    expect(
      dragon?.movementPattern.every(([dx, dy]) => dx === 0 || dy === 0 || Math.abs(dx) === Math.abs(dy)),
    ).toBe(true);

    const crystal = getEntry("manaCrystal");
    expect(crystal?.movementPattern).toEqual([]);
    expect(attackPatternOf(crystal!)).toEqual([]);
    expect(attackPatternOf("manaCrystal")).toEqual([]);
    expect(attackPatternOf("unknown-piece")).toEqual([]);
  });

  it("валидатор отвергает некорректные записи", () => {
    expect(validateEncyclopedia(null).length).toBeGreaterThan(0);
    expect(validateEncyclopedia([])).toEqual([]);
    const bad = [
      {
        id: "pawn",
        name: "Пешка",
        epithet: "x",
        role: "wizard",
        movement: "x",
        movementPattern: [[0, 0], [3, 0]],
        ability: null,
        passive: null,
        tips: [],
      },
    ];
    const errors = validateEncyclopedia(bad);
    expect(errors.some((e) => e.includes("роль"))).toBe(true);
    expect(errors.some((e) => e.includes("5×5"))).toBe(true);
    expect(errors.some((e) => e.includes("[0, 0]"))).toBe(true);
    expect(errors.some((e) => e.includes("tips"))).toBe(true);
  });
});
