import encyclopediaJson from "./encyclopedia.json";

/**
 * Интерактивный справочник фигур «Кодекс».
 * Контент (описания, советы, лор) — данные на русском языке; UI переводится
 * отдельно через i18n. Механику игры записи не меняют: источник правил — движок.
 */

export const ENCYCLOPEDIA_ROLES = [
  "commander",
  "melee",
  "ranged",
  "caster",
  "support",
  "utility",
] as const;

export type EncyclopediaRole = (typeof ENCYCLOPEDIA_ROLES)[number];

/**
 * Смещение [dx, dy] относительно фигуры в центре [0, 0]:
 * +x — вправо по вертикали (файл), +y — вперёд для Янтаря (вверх на мини-схеме).
 */
export type PatternOffset = [number, number];

export interface EncyclopediaAbility {
  name: string;
  manaCost: number;
  cooldown: number;
  description: string;
  /** Человекочитаемая дальность/зона действия. */
  range: string;
  /** Создаёт ли угрозу (учитывается при расчёте шаха). */
  threat: boolean;
}

export interface EncyclopediaPassive {
  name: string;
  description: string;
}

/** Описание одной фазы многофазной фигуры («Яйцо дракона»). */
export interface EncyclopediaPhase {
  phase: number;
  name: string;
  movement: string;
}

export interface EncyclopediaEntry {
  /** Совпадает с PieceDef.type в catalog.json. */
  id: string;
  name: string;
  epithet: string;
  /** Краткий подзаголовок на английском. */
  epithetEn?: string;
  role: EncyclopediaRole;
  movement: string;
  movementPattern: PatternOffset[];
  /** Ход на 2 клетки со стартовой позиции (пешка); отображается отдельно. */
  initialMovePattern?: PatternOffset[];
  /** Если null или не задан — взятия совпадают с movementPattern. */
  attackPattern?: PatternOffset[] | null;
  ability: EncyclopediaAbility | null;
  passive: EncyclopediaPassive | null;
  /** Фазы 1..N многофазной фигуры; в карточке показываются отдельным блоком. */
  phases?: EncyclopediaPhase[];
  tips: string[];
  lore?: string;
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function validatePattern(value: unknown, where: string, errors: string[]): void {
  if (!Array.isArray(value)) {
    errors.push(`${where}: ожидается массив клеток [dx, dy].`);
    return;
  }
  const seen = new Set<string>();
  for (const [i, cell] of value.entries()) {
    if (
      !Array.isArray(cell) ||
      cell.length !== 2 ||
      !Number.isInteger(cell[0]) ||
      !Number.isInteger(cell[1])
    ) {
      errors.push(`${where}[${i}]: клетка должна быть парой целых [dx, dy].`);
      continue;
    }
    const [dx, dy] = cell as [number, number];
    if (Math.abs(dx) > 2 || Math.abs(dy) > 2) {
      errors.push(`${where}[${i}]: смещение [${dx}, ${dy}] не помещается в схему 5×5.`);
    }
    if (dx === 0 && dy === 0) {
      errors.push(`${where}[${i}]: центр [0, 0] не может быть целью хода или атаки.`);
    }
    const key = `${dx},${dy}`;
    if (seen.has(key)) {
      errors.push(`${where}[${i}]: дублирующаяся клетка [${dx}, ${dy}].`);
    }
    seen.add(key);
  }
}

/** Ручной валидатор справочника (без сторонних библиотек). Пустой список = валидно. */
export function validateEncyclopedia(data: unknown): string[] {
  if (!Array.isArray(data)) return ["Справочник должен быть массивом записей."];
  const errors: string[] = [];
  const seen = new Set<string>();
  for (const [i, raw] of data.entries()) {
    const where = `entries[${i}]`;
    if (typeof raw !== "object" || raw === null) {
      errors.push(`${where}: запись должна быть объектом.`);
      continue;
    }
    const e = raw as Record<string, unknown>;
    if (!isNonEmptyString(e.id)) {
      errors.push(`${where}: поле id обязательно.`);
    } else if (seen.has(e.id)) {
      errors.push(`${where}: дублирующийся id «${e.id}».`);
    } else {
      seen.add(e.id);
    }
    for (const field of ["name", "epithet", "movement"] as const) {
      if (!isNonEmptyString(e[field])) errors.push(`${where}: поле ${field} обязательно.`);
    }
    if (
      typeof e.role !== "string" ||
      !(ENCYCLOPEDIA_ROLES as readonly string[]).includes(e.role)
    ) {
      errors.push(`${where}: некорректная роль.`);
    }
    validatePattern(e.movementPattern, `${where}.movementPattern`, errors);
    if (e.initialMovePattern !== undefined) {
      validatePattern(e.initialMovePattern, `${where}.initialMovePattern`, errors);
    }
    if (e.attackPattern !== undefined && e.attackPattern !== null) {
      validatePattern(e.attackPattern, `${where}.attackPattern`, errors);
    }
    if (e.ability !== null) {
      if (typeof e.ability !== "object") {
        errors.push(`${where}.ability: объект или null.`);
      } else {
        const a = e.ability as Record<string, unknown>;
        for (const field of ["name", "description", "range"] as const) {
          if (!isNonEmptyString(a[field])) errors.push(`${where}.ability.${field}: обязательно.`);
        }
        if (typeof a.manaCost !== "number" || !Number.isInteger(a.manaCost) || a.manaCost < 0) {
          errors.push(`${where}.ability.manaCost: целое число ≥ 0.`);
        }
        if (typeof a.cooldown !== "number" || !Number.isInteger(a.cooldown) || a.cooldown < 0) {
          errors.push(`${where}.ability.cooldown: целое число ≥ 0.`);
        }
        if (typeof a.threat !== "boolean") errors.push(`${where}.ability.threat: boolean.`);
      }
    }
    if (e.passive !== null) {
      if (
        typeof e.passive !== "object" ||
        !isNonEmptyString((e.passive as Record<string, unknown>).name) ||
        !isNonEmptyString((e.passive as Record<string, unknown>).description)
      ) {
        errors.push(`${where}.passive: нужны name и description (или null).`);
      }
    }
    if (e.phases !== undefined) {
      if (!Array.isArray(e.phases) || e.phases.length < 2) {
        errors.push(`${where}.phases: массив минимум из 2 фаз.`);
      } else {
        const seenPhases = new Set<number>();
        for (const [j, rawPhase] of (e.phases as unknown[]).entries()) {
          const pw = `${where}.phases[${j}]`;
          if (typeof rawPhase !== "object" || rawPhase === null) {
            errors.push(`${pw}: фаза должна быть объектом.`);
            continue;
          }
          const ph = rawPhase as Record<string, unknown>;
          if (typeof ph.phase !== "number" || !Number.isInteger(ph.phase) || ph.phase < 1) {
            errors.push(`${pw}.phase: целое число ≥ 1.`);
          } else if (seenPhases.has(ph.phase)) {
            errors.push(`${pw}.phase: дублирующийся номер фазы ${ph.phase}.`);
          } else {
            seenPhases.add(ph.phase);
          }
          for (const field of ["name", "movement"] as const) {
            if (!isNonEmptyString(ph[field])) errors.push(`${pw}.${field}: обязательно.`);
          }
        }
      }
    }
    if (
      !Array.isArray(e.tips) ||
      e.tips.length < 1 ||
      e.tips.length > 3 ||
      !e.tips.every(isNonEmptyString)
    ) {
      errors.push(`${where}.tips: от 1 до 3 непустых строк.`);
    }
    if (e.lore !== undefined && !isNonEmptyString(e.lore)) {
      errors.push(`${where}.lore: непустая строка, если задано.`);
    }
  }
  return errors;
}

function parseEncyclopedia(data: unknown): EncyclopediaEntry[] {
  const errors = validateEncyclopedia(data);
  if (errors.length > 0) {
    throw new Error(`Некорректный справочник: ${errors.join(" ")}`);
  }
  return data as EncyclopediaEntry[];
}

/** Все записи Кодекса, провалидированные при импорте модуля. */
export const encyclopediaEntries: EncyclopediaEntry[] = parseEncyclopedia(encyclopediaJson);

const byId = new Map<string, EncyclopediaEntry>(
  encyclopediaEntries.map((entry) => [entry.id, entry]),
);

/** Асинхронная загрузка записей справочника из JSON. */
export async function loadEncyclopedia(): Promise<EncyclopediaEntry[]> {
  return encyclopediaEntries;
}

/** Синхронный поиск записи по id фигуры из каталога. */
export function getEntry(id: string): EncyclopediaEntry | undefined {
  return byId.get(id);
}

/** Клетки обычных взятий по id фигуры или самой записи: если не заданы отдельно — совпадают с ходом. */
export function attackPatternOf(id: string): PatternOffset[];
export function attackPatternOf(entry: EncyclopediaEntry): PatternOffset[];
export function attackPatternOf(entryOrId: string | EncyclopediaEntry): PatternOffset[] {
  const entry = typeof entryOrId === "string" ? byId.get(entryOrId) : entryOrId;
  if (!entry) return [];
  return entry.attackPattern ?? entry.movementPattern;
}
