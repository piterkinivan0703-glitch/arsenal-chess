import { validateArmy } from "@arsenal/rules-engine";
import type { ArmyUnit, Color } from "@arsenal/rules-engine";
import { defaultCatalog } from "@arsenal/catalog";

/**
 * Пресет «Классика» — серверный двойник пресета из packages/app/src/data.ts
 * (те же фигуры и те же клетки). Используется как фолбэк, если игрок не успел
 * отправить армию за 60 секунд (сценарий 2), и для бота в матчмейкинге.
 */
const CLASSIC_TYPES = [
  "commander",
  "knight",
  "archer",
  "shieldbearer",
  "striker",
  "pawn",
  "pawn",
  "pawn",
  "pawn",
  "pawn",
  "pawn",
  "pawn",
];
const CLASSIC_FILES = ["e", "b", "g", "c", "f", "a", "h", "d"];

export function defaultArmy(color: Color): ArmyUnit[] {
  return CLASSIC_TYPES.map((type, i) => ({
    type,
    square: `${CLASSIC_FILES[i % 8]}${
      color === "white" ? (i < 8 ? 1 : 2) : i < 8 ? 8 : 7
    }`,
  }));
}

/** Проверка: серверный пресет проходит валидацию движка при лимите 24. */
export function classicArmyValid(limit = 24): boolean {
  for (const color of ["white", "black"] as const) {
    const errors = validateArmy(defaultArmy(color), color, limit, defaultCatalog);
    if (errors.length > 0) return false;
  }
  return true;
}