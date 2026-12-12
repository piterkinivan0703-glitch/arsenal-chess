import type { Catalog } from "./types";

const MOVEMENT_KINDS = [
  "king",
  "pawn",
  "knight",
  "diagonalStep",
  "diagonalSlide",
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
] as const;

const EFFECTS = ["destroy", "shield", "freeze"] as const;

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
    const mv = p.movement as Record<string, unknown> | undefined;
    if (
      typeof mv !== "object" ||
      mv === null ||
      typeof mv.kind !== "string" ||
      !(MOVEMENT_KINDS as readonly string[]).includes(mv.kind)
    ) {
      errors.push(`${where}: некорректный movement.kind.`);
    }
    if (!Array.isArray(p.abilities)) {
      errors.push(`${where}: abilities должен быть массивом.`);
      continue;
    }
    for (const [j, rawAb] of (p.abilities as unknown[]).entries()) {
      const aw = `${where}.abilities[${j}]`;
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
