import type { Catalog } from "./types";

const MOVEMENT_KINDS = [
  "king",
  "pawn",
  "knight",
  "diagonalStep",
  "diagonalSlide",
  "orthogonalSlide",
  "forwardOrSide",
  "verticalOrSide",
  "queenSlide",
  "none",
] as const;

const TARGET_KINDS = [
  "enemyOrthogonalExact",
  "enemyLine",
  "allyRadius",
  "enemyRadius",
  "breath",
  "self",
] as const;

const EFFECTS = ["destroy", "shield", "freeze", "advancePhase"] as const;

/** Проверка одной записи движения (kind из MOVEMENT_KINDS, опциональные поля). */
function validateMovement(mv: unknown, where: string, errors: string[]): void {
  if (
    typeof mv !== "object" ||
    mv === null ||
    typeof (mv as Record<string, unknown>).kind !== "string" ||
    !(MOVEMENT_KINDS as readonly string[]).includes((mv as Record<string, unknown>).kind as string)
  ) {
    errors.push(`${where}: некорректный movement.kind.`);
  }
}

/** Проверка массива способностей (id/cost/cooldown/threat/target/effect). */
function validateAbilities(list: unknown, where: string, errors: string[]): void {
  if (!Array.isArray(list)) {
    errors.push(`${where}: abilities должен быть массивом.`);
    return;
  }
  for (const [j, rawAb] of (list as unknown[]).entries()) {
    const aw = `${where}[${j}]`;
    if (typeof rawAb !== "object" || rawAb === null) {
      errors.push(`${aw}: способность должна быть объектом.`);
      continue;
    }
    const ab = rawAb as Record<string, unknown>;
    if (typeof ab.id !== "string" || ab.id.length === 0) {
      errors.push(`${aw}: поле id обязательно.`);
    }
    if (typeof ab.cost !== "number" || ab.cost < 0) {
      errors.push(`${aw}: cost должен быть числом ≥ 0.`);
    }
    if (typeof ab.cooldown !== "number" || ab.cooldown < 0) {
      errors.push(`${aw}: cooldown должен быть числом ≥ 0.`);
    }
    if (typeof ab.threat !== "boolean") {
      errors.push(`${aw}: threat должен быть boolean.`);
    }
    if (typeof ab.target !== "string" || !(TARGET_KINDS as readonly string[]).includes(ab.target)) {
      errors.push(`${aw}: некорректный target.`);
    }
    if (typeof ab.effect !== "string" || !(EFFECTS as readonly string[]).includes(ab.effect)) {
      errors.push(`${aw}: некорректный effect.`);
    }
  }
}

/**
 * Ручной валидатор каталога (без сторонних библиотек).
 * Возвращает список человекочитаемых ошибок; пустой список = каталог валиден.
 */
export function validateCatalog(data: unknown): string[] {
  const errors: string[] = [];
  if (typeof data !== "object" || data === null) {
    return ["Каталог должен быть объектом."];
  }
  const cat = data as Record<string, unknown>;
  if (typeof cat.version !== "string" || cat.version.length === 0) {
    errors.push("Поле version обязательно и должно быть непустой строкой.");
  }
  if (!Array.isArray(cat.pieces)) {
    errors.push("Поле pieces обязательно и должно быть массивом.");
    return errors;
  }
  const seen = new Set<string>();
  for (const [i, raw] of (cat.pieces as unknown[]).entries()) {
    const where = `pieces[${i}]`;
    if (typeof raw !== "object" || raw === null) {
      errors.push(`${where}: запись должна быть объектом.`);
      continue;
    }
    const p = raw as Record<string, unknown>;
    if (typeof p.type !== "string" || p.type.length === 0) {
      errors.push(`${where}: поле type обязательно и должно быть непустой строкой.`);
    } else if (seen.has(p.type)) {
      errors.push(`${where}: дублирующийся тип фигуры «${p.type}».`);
    } else {
      seen.add(p.type);
    }
    if (typeof p.name !== "string" || p.name.length === 0) {
      errors.push(`${where}: поле name обязательно и должно быть непустой строкой.`);
    }
    if (typeof p.weight !== "number" || !Number.isInteger(p.weight) || p.weight < 0) {
      errors.push(`${where}: вес должен быть неотрицательным целым числом.`);
    }
    validateMovement(p.movement, `${where}.movement`, errors);
    if (!Array.isArray(p.abilities)) {
      errors.push(`${where}: abilities должен быть массивом.`);
      continue;
    }
    validateAbilities(p.abilities, `${where}.abilities`, errors);
    // Фазы многофазной фигуры: 2+ и без дублей.
    if (p.phases !== undefined) {
      if (!Array.isArray(p.phases) || p.phases.length === 0) {
        errors.push(`${where}.phases: должен быть непустым массивом.`);
      } else {
        const seenPhases = new Set<number>();
        for (const [j, rawPhase] of (p.phases as unknown[]).entries()) {
          const pw = `${where}.phases[${j}]`;
          if (typeof rawPhase !== "object" || rawPhase === null) {
            errors.push(`${pw}: фаза должна быть объектом.`);
            continue;
          }
          const ph = rawPhase as Record<string, unknown>;
          if (typeof ph.phase !== "number" || !Number.isInteger(ph.phase) || ph.phase < 2) {
            errors.push(`${pw}: phase должно быть целым числом ≥ 2.`);
          } else if (seenPhases.has(ph.phase)) {
            errors.push(`${pw}: дублирующийся номер фазы ${ph.phase}.`);
          } else {
            seenPhases.add(ph.phase);
          }
          if (ph.inherits !== undefined && (typeof ph.inherits !== "string" || ph.inherits.length === 0)) {
            errors.push(`${pw}: inherits должен быть непустой строкой.`);
          }
          if (ph.movement !== undefined) validateMovement(ph.movement, `${pw}.movement`, errors);
          if (ph.abilities !== undefined) validateAbilities(ph.abilities, `${pw}.abilities`, errors);
          if (ph.movement === undefined && ph.abilities === undefined && ph.inherits === undefined) {
            errors.push(`${pw}: нужна хотя бы одна из секций movement/abilities/inherits.`);
          }
        }
      }
    }
  }
  return errors;
}

/** Загружает и валидирует каталог; бросает Error с описанием при невалидности. */
export function loadCatalog(data: unknown): Catalog {
  const errors = validateCatalog(data);
  if (errors.length > 0) {
    throw new Error(`Некорректный каталог: ${errors.join(" ")}`);
  }
  return data as Catalog;
}
