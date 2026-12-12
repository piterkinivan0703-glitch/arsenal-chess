import type { AbilityDef, Catalog, MovementDef, PhaseDef, PieceDef } from "@arsenal/catalog";
import type { Piece } from "./types";

/**
 * Многофазные фигуры («Яйцо дракона»).
 *
 * Источник правды — каталог: у PieceDef есть base-фаза (фаза 1) и массив
 * phases (2+). Состояние хранит только номер текущей фазы в Piece.phase.
 * Все правила (ходы, атаки, способности) спрашивают эффективные движение и
 * способности через этот модуль, а не читают def напрямую.
 */

/** Текущая фаза фигуры; у обычных фигур — 1. */
export function currentPhase(piece: Pick<Piece, "phase">): number {
  return piece.phase ?? 1;
}

/** Определение фазы 2+ по номеру. */
export function phaseDefOf(def: PieceDef | undefined, phase: number): PhaseDef | undefined {
  if (!def || phase <= 1) return undefined;
  return def.phases?.find((p) => p.phase === phase);
}

function findDef(catalog: Catalog, type: string): PieceDef | undefined {
  return catalog.pieces.find((p) => p.type === type);
}

/** Движение фигуры с учётом её текущей фазы. */
export function effectiveMovement(
  catalog: Catalog,
  piece: Pick<Piece, "type" | "phase">,
): MovementDef | undefined {
  const def = findDef(catalog, piece.type);
  if (!def) return undefined;
  const phase = currentPhase(piece);
  if (phase > 1) {
    const pd = phaseDefOf(def, phase);
    if (pd?.movement) return pd.movement;
    if (pd?.inherits) return findDef(catalog, pd.inherits)?.movement ?? def.movement;
  }
  return def.movement;
}

/** Способности фигуры с учётом её текущей фазы. */
export function effectiveAbilities(
  catalog: Catalog,
  piece: Pick<Piece, "type" | "phase">,
): AbilityDef[] {
  const def = findDef(catalog, piece.type);
  if (!def) return [];
  const phase = currentPhase(piece);
  if (phase > 1) {
    const pd = phaseDefOf(def, phase);
    if (pd?.abilities) return pd.abilities;
    if (pd?.inherits) return findDef(catalog, pd.inherits)?.abilities ?? def.abilities;
  }
  return def.abilities;
}

/**
 * Стартовая фаза фигуры при создании партии: у многофазных фигур — младшая
 * фаза каталога (1), у обычных — undefined (поле не пишем).
 */
export function startingPhaseOf(catalog: Catalog, type: string): number | undefined {
  const def = findDef(catalog, type);
  return def?.phases && def.phases.length > 0 ? 1 : undefined;
}

/** Номер следующей фазы или null, если фигура уже в последней. */
export function nextPhaseOf(def: PieceDef | undefined, phase: number): number | null {
  const phases = def?.phases
    ?.map((p) => p.phase)
    .filter((n) => n > phase)
    .sort((a, b) => a - b);
  return phases && phases.length > 0 ? phases[0]! : null;
}

/**
 * Переводит фигуру в следующую фазу на месте (мутирует копию).
 * Если у новой фазы задан inherits + replaceWithInherited, тип меняется на
 * базовый тип (например, яйцо становится обычным драконом), а phase сбрасывается.
 */
export function advancePiecePhase(catalog: Catalog, piece: Piece): boolean {
  const def = findDef(catalog, piece.type);
  const from = currentPhase(piece);
  const next = nextPhaseOf(def, from);
  if (next === null) return false;
  const pd = phaseDefOf(def, next);
  if (pd?.inherits && pd.replaceWithInherited !== false) {
    piece.type = pd.inherits;
    delete piece.phase;
    return true;
  }
  piece.phase = next;
  return true;
}
