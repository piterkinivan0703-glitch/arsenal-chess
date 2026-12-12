import { describe, expect, it } from "vitest";
import { defaultCatalog, getEntry } from "@arsenal/catalog";
import { PREVIEW_HALF, buildAbilityPreview, previewPhases } from "./abilityPreview";

/**
 * Превью «Действие способности» в справочнике: геометрия берётся из
 * abilityGeometry, поэтому числа совпадают с подсветкой доски партии.
 */

const kinds = (id: string, phase = 1) => {
  const preview = buildAbilityPreview(id, phase)!;
  const count = (kind: string) => preview.cells.filter((cell) => cell.kind === kind).length;
  return { ability: count("ability"), ally: count("ally"), self: count("self"), total: preview.cells.length };
};

describe("Превью способности: геометрия по фигурам", () => {
  it("стрелок: 4 клетки через одну по ортогонали, дистанция ровно 2", () => {
    const preview = buildAbilityPreview("striker", 1)!;
    expect(preview.ability.id).toBe("shot");
    expect(preview.cells).toHaveLength(4);
    expect(preview.cells.map((cell) => `${cell.dx},${cell.dy}`).sort()).toEqual(["-2,0", "0,-2", "0,2", "2,0"]);
  });

  it("лучник: 8 направлений × до 3 клеток = 24 клетки", () => {
    expect(buildAbilityPreview("archer", 1)!.cells).toHaveLength(24);
  });

  it("дракон: дыхание — 12 клеток (4 направления × 3)", () => {
    expect(buildAbilityPreview("dragon", 1)!.cells).toHaveLength(12);
  });

  it("жрец: щит — 24 клетки радиуса 2 вокруг, центр (сам жрец) не цель", () => {
    const result = kinds("priest");
    expect(result.ally).toBe(24);
    expect(result.total).toBe(24);
  });

  it("ледяной маг: заморозка — весь квадрат 5×5, радиус 2", () => {
    const result = kinds("iceMage");
    expect(result.ability).toBe(25);
    expect(result.self).toBe(0);
  });

  it("яйцо: self-способность даёт один маркер на самой клетке", () => {
    for (const phase of [1, 2]) {
      const result = kinds("egg", phase);
      expect(result.self, `фаза ${phase}`).toBe(1);
      expect(result.total, `фаза ${phase}`).toBe(1);
    }
  });

  it("фигуры без способности превью не имеют", () => {
    for (const id of ["commander", "pawn", "shieldbearer", "knight", "manaCrystal"]) {
      expect(buildAbilityPreview(id, 1), id).toBeNull();
    }
  });

  it("фазы яйца: 1 — Пробуждение, 2 — Превращение, 3 — Дыхание дракона", () => {
    // У яйца три фазы, у обычного дракона — одна.
    expect(previewPhases(defaultCatalog.pieces.find((p) => p.type === "egg"))).toEqual([1, 2, 3]);
    expect(previewPhases(defaultCatalog.pieces.find((p) => p.type === "dragon"))).toEqual([1]);
    expect(buildAbilityPreview("egg", 1)!.ability.id).toBe("awakening");
    expect(buildAbilityPreview("egg", 2)!.ability.id).toBe("transformation");
    expect(buildAbilityPreview("egg", 3)!.ability.id).toBe("breath");
  });

  it("все клетки превью влезают в сетку PREVIEW_HALF", () => {
    for (const id of ["striker", "archer", "dragon", "priest", "iceMage", "egg"]) {
      for (const cell of buildAbilityPreview(id, 1)?.cells ?? []) {
        expect(Math.abs(cell.dx), `${id} dx`).toBeLessThanOrEqual(PREVIEW_HALF);
        expect(Math.abs(cell.dy), `${id} dy`).toBeLessThanOrEqual(PREVIEW_HALF);
      }
    }
  });
});
