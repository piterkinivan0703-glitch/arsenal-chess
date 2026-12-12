import { defaultCatalog } from '@arsenal/catalog';
import type { AbilityDef, AbilityTargetKind, PatternOffset, PieceDef } from '@arsenal/catalog';
import { abilityEffectSquares } from './abilityGeometry';

/**
 * Данные превью «Действие способности» для карточки справочника.
 *
 * Геометрия НЕ дублируется: клетки берутся из abilityGeometry (тот же расчёт,
 * что подсвечивает доску партии). Здесь только выбор способности по фазе
 * (яйцо: 1 — Пробуждение, 2 — Превращение, 3 — Дыхание дракона) и тип маркера.
 */

export type AbilityCellKind = 'ability' | 'ally' | 'self';

export interface AbilityPreviewCell {
  /** Смещение от центра в координатах мини-сетки 5×5. */
  dx: number;
  dy: number;
  kind: AbilityCellKind;
}

export interface AbilityPreview {
  /** Номер фазы для многофазной фигуры; null — базовая способность. */
  phase: number | null;
  ability: AbilityDef;
  cells: AbilityPreviewCell[];
}

/** Способность фигуры в конкретной фазе (1 — базовая, как в effectiveAbilities). */
export function abilityOfPhase(piece: PieceDef | undefined, phase = 1): AbilityDef | undefined {
  if (!piece) return undefined;
  const catalog = defaultCatalog;
  if (phase <= 1) return piece.abilities[0];
  const def = piece.phases?.find((item) => item.phase === phase);
  if (!def) return undefined;
  if (def.abilities?.length) return def.abilities[0];
  if (def.inherits) {
    return catalog.pieces.find((item) => item.type === def.inherits)?.abilities[0];
  }
  return undefined;
}

/** Фазы, для которых в карточке показывается превью (у обычных фигур — только 1). */
export function previewPhases(piece: PieceDef | undefined): number[] {
  if (!piece) return [1];
  return [1, ...(piece.phases?.map((phase) => phase.phase) ?? [])];
}

const FILES = 'abcdefgh';
/**
 * Центр превью — e4: со всех сторон до края доски ≥ 3 клеток, поэтому любая
 * способность (линия 3, радиус 2, дыхание) показывается полностью, без
 * «обрезания» краем доски.
 */
const CENTER = 'e4';
/** Полуразмер превью-сетки: 3 → 7×7 (линия лучника 3 клетки в 8 направлениях). */
export const PREVIEW_HALF = 3;

/** Перевод алгебраической клетки в смещение сетки с центром d4. */
function toOffset(square: string): PatternOffset | null {
  const file = FILES.indexOf(square[0] ?? '');
  const rank = Number(square[1]) - 1;
  const dx = file - 4;
  // Ранг 0 — нижняя строка; dy растёт вверх, центр e4 (file 4, rank 3) → (0,0).
  const dy = rank - 3;
  if (Math.abs(dx) > PREVIEW_HALF || Math.abs(dy) > PREVIEW_HALF) return null;
  return [dx, dy];
}

/** Тип маркера по виду цели: щит — союзник, self — сама фигура, иначе зона. */
function kindOf(target: AbilityTargetKind): AbilityCellKind {
  if (target === 'allyRadius') return 'ally';
  if (target === 'self') return 'self';
  return 'ability';
}

/**
 * Превью способности в фазе. Центр (0,0) отдаётся отдельным маркером только
 * для self-способностей; для остальных он занят портретом фигуры.
 */
export function buildAbilityPreview(
  id: string,
  phase = 1,
  square = CENTER,
): AbilityPreview | null {
  const piece = defaultCatalog.pieces.find((item) => item.type === id);
  const ability = abilityOfPhase(piece, phase);
  if (!piece || !ability) return null;
  const rangeText = rangeTextFor(ability);
  const kind = kindOf(ability.target);
  const cells: AbilityPreviewCell[] = [];
  for (const target of abilityEffectSquares(square, ability, rangeText)) {
    const offset = toOffset(target);
    if (!offset) continue;
    cells.push({ dx: offset[0], dy: offset[1], kind });
  }
  return { phase: phase <= 1 ? null : phase, ability, cells };
}

/**
 * «Документированный диапазон» для abilityRangeSquares.
 *
 * Берём ЧИСЛА из полей самой способности (distance/radius), а не из текста
 * справочника: в тексте бывают лишние цифры (у жреца «радиус 2 ... включая
 * самого жреца»), из-за которых documentedRangeLimit раздувает зону.
 */
function rangeTextFor(ability: AbilityDef): string {
  switch (ability.target) {
    case 'enemyOrthogonalExact':
    case 'enemyLine':
      return String(ability.distance ?? 2);
    case 'allyRadius':
    case 'enemyRadius':
      return `радиус ${ability.radius ?? 2}`;
    case 'breath':
      return '3';
    case 'self':
      return '0';
  }
}
