import type { AbilityDef } from "@arsenal/catalog";
import type { Direction } from "@arsenal/rules-engine";

/**
 * Геометрия зоны способности — ОДНА на доску партии и обучение.
 *
 * Раньше эти функции жили приватно в Game.tsx: доска рисовала фиолетовые
 * клетки способности, а обучение не могло их повторить (mode='range+target').
 * Вынесено без изменения поведения: тот же результат для тех же входных
 * данных — Game импортирует отсюда, тесты abilityHighlight не менялись.
 */

const BOARD_FILES = "abcdefgh";
const ORTHOGONAL_DIRECTIONS: readonly (readonly [number, number])[] = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];
const ABILITY_LINE_DIRECTIONS: readonly (readonly [number, number])[] = [
  ...ORTHOGONAL_DIRECTIONS,
  [1, 1],
  [1, -1],
  [-1, 1],
  [-1, -1],
];
const BREATH_DIRECTIONS: readonly Direction[] = ["N", "E", "S", "W"];

/** Числа в range — редакционное описание из encyclopedia.json; берём максимум. */
export function documentedRangeLimit(range: string, fallback: number): number {
  const values = range.match(/\d+/g)?.map(Number) ?? [];
  return values.length ? Math.max(...values) : fallback;
}

export function documentedRadius(range: string, fallback: number): number {
  const match = range.match(/(?:радиус|radius)\s*(\d+)/i);
  return match ? Number(match[1]) : documentedRangeLimit(range, fallback);
}

export function boardSquare(file: number, rank: number): string | null {
  return file >= 0 && file < 8 && rank >= 0 && rank < 8 ? `${BOARD_FILES[file]}${rank + 1}` : null;
}

/** Клетки дыхания дракона в одном направлении (по форме, без проверки занятости). */
export function breathRangeFrom(square: string, direction: Direction): string[] {
  const file = BOARD_FILES.indexOf(square[0] ?? "");
  const rank = Number(square[1]) - 1;
  if (file < 0 || rank < 0 || rank > 7) return [];
  const vectors: Record<Direction, readonly [number, number]> = {
    N: [0, 1],
    E: [1, 0],
    S: [0, -1],
    W: [-1, 0],
  };
  const perpendicular: Record<Direction, readonly [number, number]> = {
    N: [1, 0],
    S: [1, 0],
    E: [0, 1],
    W: [0, 1],
  };
  const [forwardFile, forwardRank] = vectors[direction];
  const [sideFile, sideRank] = perpendicular[direction];
  const squares = [
    boardSquare(file + forwardFile, rank + forwardRank),
    boardSquare(file + forwardFile * 2 + sideFile, rank + forwardRank * 2 + sideRank),
    boardSquare(file + forwardFile * 2 - sideFile, rank + forwardRank * 2 - sideRank),
  ];
  return squares.filter((target): target is string => target !== null);
}

/**
 * Видимый диапазон способности: фиолетовые клетки «куда вообще достаёт».
 * Это НЕ ходы фигуры — ровно то, о чём предупреждает подсказка обучения.
 */
export function abilityRangeSquares(
  square: string,
  ability: AbilityDef,
  documentedRange: string,
): string[] {
  const file = BOARD_FILES.indexOf(square[0] ?? "");
  const rank = Number(square[1]) - 1;
  if (file < 0 || rank < 0 || rank > 7) return [];
  const result = new Set<string>();
  const add = (targetFile: number, targetRank: number): void => {
    const target = boardSquare(targetFile, targetRank);
    if (target) result.add(target);
  };
  switch (ability.target) {
    case "enemyOrthogonalExact": {
      const distance = documentedRangeLimit(documentedRange, ability.distance ?? 2);
      for (const [df, dr] of ORTHOGONAL_DIRECTIONS) add(file + df * distance, rank + dr * distance);
      break;
    }
    case "enemyLine": {
      const maximum = documentedRangeLimit(documentedRange, ability.distance ?? 3);
      for (const [df, dr] of ABILITY_LINE_DIRECTIONS) {
        for (let distance = 1; distance <= maximum; distance += 1) add(file + df * distance, rank + dr * distance);
      }
      break;
    }
    case "allyRadius":
    case "enemyRadius": {
      const radius = documentedRadius(documentedRange, ability.radius ?? 0);
      for (let df = -radius; df <= radius; df += 1) {
        for (let dr = -radius; dr <= radius; dr += 1) add(file + df, rank + dr);
      }
      break;
    }
    case "breath":
      for (const direction of BREATH_DIRECTIONS) {
        for (const target of breathRangeFrom(square, direction)) result.add(target);
      }
      break;
  }
  return [...result];
}

/**
 * «Какие клетки способность реально может выбрать» — из ТОГО ЖЕ расчёта, что
 * подсвечивает доску партии (abilityRangeSquares). Уточнения по target kind:
 *  - enemyOrthogonalExact: только дистанция ровно N (без «2 влево-вправо»);
 *  - enemyLine: дистанция 1..N (без самой клетки фигуры);
 *  - allyRadius: радиус БЕЗ самого заклинателя — он не может быть целью щита;
 *  - enemyRadius / breath: без изменений.
 * Используется карточкой справочника для превью «Действие способности».
 */
export function abilityEffectSquares(
  square: string,
  ability: AbilityDef,
  documentedRange: string,
): string[] {
  const file = BOARD_FILES.indexOf(square[0] ?? "");
  const rank = Number(square[1]) - 1;
  if (file < 0 || rank < 0 || rank > 7) return [];
  const all = abilityRangeSquares(square, ability, documentedRange);
  switch (ability.target) {
    case "enemyOrthogonalExact": {
      const distance = documentedRangeLimit(documentedRange, ability.distance ?? 2);
      return all.filter((target) => {
        const tf = BOARD_FILES.indexOf(target[0] ?? "");
        const tr = Number(target[1]) - 1;
        return Math.abs(tf - file) + Math.abs(tr - rank) === distance;
      });
    }
    case "enemyLine": {
      const maximum = documentedRangeLimit(documentedRange, ability.distance ?? 3);
      return all.filter((target) => {
        const tf = BOARD_FILES.indexOf(target[0] ?? "");
        const tr = Number(target[1]) - 1;
        const d = Math.max(Math.abs(tf - file), Math.abs(tr - rank));
        return d >= 1 && d <= maximum;
      });
    }
    case "allyRadius":
      // Заклинатель не может щитить сам себя — центральная клетка не цель.
      return all.filter((target) => target !== square);
    case "enemyRadius":
    case "breath":
      return all;
    case "self":
      return [square];
  }
}
