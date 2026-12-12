/**
 * Система пресетов армий («колоды» как в Clash Royale).
 *
 * Игрок хранит до 15 армий в localStorage, выбирает одну перед игрой и
 * редактирует её в Builder. «Стандартная» армия (id "standard") — обычный
 * пресет-заготовка: создаётся один раз при пустом списке и дальше полностью
 * под контролем игрока (её можно править и удалять, как любую другую).
 *
 * Модуль не зависит от UI и от движка: только типы, localStorage и
 * преобразования `ArmyUnit ⇄ preset pieces`.
 */

import { defaultCatalog } from "@arsenal/catalog";
import type { ArmyUnit, Color } from "@arsenal/rules-engine";
import { AUTH_SESSION_KEY } from "./storage";

export const PRESETS_KEY = "armyPresets";
export const SELECTED_PRESET_KEY = "selectedPresetId";
/** Максимум армий у игрока (как слотов колод). */
export const MAX_PRESETS = 15;
export const STANDARD_PRESET_ID = "standard";
/** Длина названия пресета для UI и валидации. */
export const PRESET_NAME_MAX = 20;

export interface PresetPiece {
  /** Тип фигуры (`commander`, `archer`, …). */
  id: string;
  /** Клетка (`e1`, `a8`, …). */
  position: string;
}

export interface ArmyPresetStats {
  wins: number;
  losses: number;
}

export interface ArmyPreset {
  id: string;
  name: string;
  pieces: PresetPiece[];
  createdAt: number;
  updatedAt: number;
  isDefault: boolean;
  stats?: ArmyPresetStats;
  /**
   * Лимит веса, под который собиралась армия (24/36/50 + legacy 30/40).
   * У старых пресетов из localStorage поля нет — при загрузке подставляется 50.
   */
  weightLimit: number;
  /**
   * Класс армии по весу: лёгкая (≤24), средняя (25–36), тяжёлая (37–50).
   * Считается из `weightLimit`, у старых пресетов выводится при загрузке.
   */
  weightClass: WeightClass;
}

/** Класс армии по весу — как типы колод в режимах бота. */
export type WeightClass = "light" | "medium" | "heavy";

/** Порядок классов от лёгкого к тяжёлому. */
export const WEIGHT_CLASS_ORDER: WeightClass[] = ["light", "medium", "heavy"];

/** Диапазон веса (мин/макс включительно) — для рекомендаций режима. */
export interface WeightRange {
  min: number;
  max: number;
}

/** Границы классов: ≤24 — light, 25–36 — medium, 37+ — heavy. */
export const WEIGHT_CLASS_RANGES: Record<WeightClass, WeightRange> = {
  light: { min: 1, max: 24 },
  medium: { min: 25, max: 36 },
  heavy: { min: 37, max: 50 },
};

/**
 * Класс армии по весу — строгие границы:
 * 1–24 → light, 25–36 → medium, 37–50 → heavy.
 * Всё, что вне диапазона 1–50 (включая 0, отрицательные, NaN и > 50),
 * считается тяжёлой армией.
 */
export function weightClassOf(weight: number): WeightClass {
  if (!Number.isFinite(weight) || weight > WEIGHT_CLASS_RANGES.heavy.max) return "heavy";
  if (weight <= WEIGHT_CLASS_RANGES.light.max) return "light";
  if (weight <= WEIGHT_CLASS_RANGES.medium.max) return "medium";
  return "heavy";
}

/** Вес фигуры по каталогу (0, если тип неизвестен). */
export function pieceWeightOf(type: string): number {
  return defaultCatalog.pieces.find((piece) => piece.type === type)?.weight ?? 0;
}

/** Вес армии по каталогу: сумма весов всех фигур. */
export function armyWeightOf(pieces: Array<{ id: string }>): number {
  return pieces.reduce((sum, piece) => sum + pieceWeightOf(piece.id), 0);
}

/** Подписи классов для UI: RU «Лёгкая»/«Средняя»/«Тяжёлая», EN Light/Medium/Heavy. */
const WEIGHT_CLASS_LABELS: Record<"ru" | "en", Record<WeightClass, string>> = {
  ru: { light: "Лёгкая", medium: "Средняя", heavy: "Тяжёлая" },
  en: { light: "Light", medium: "Medium", heavy: "Heavy" },
};

/** Локализованная подпись класса армии. */
export function getWeightClassLabel(weightClass: WeightClass, lang: "ru" | "en" = "ru"): string {
  return WEIGHT_CLASS_LABELS[lang][weightClass] ?? WEIGHT_CLASS_LABELS.ru[weightClass];
}

/** Рекомендуемый вес армии для лимита режима — весь диапазон класса. */
export function recommendedWeightRange(weightLimit: number): WeightRange {
  return { ...WEIGHT_CLASS_RANGES[weightClassOf(weightLimit)] };
}

/** Лимит веса по умолчанию: и для старых пресетов, и для Builder без режима. */
export const DEFAULT_WEIGHT_LIMIT = 50;

/**
 * Допустимые лимиты режимов с ботом (от лёгкого к тяжёлому) — по одному
 * типу колоды на режим: лёгкая 24, средняя 36, тяжёлая 50.
 */
export const WEIGHT_LIMITS = [24, 36, 50] as const;
export type WeightLimit = (typeof WEIGHT_LIMITS)[number];

/**
 * Лимиты прошлых версий (30 и 40). Такие пресеты уже лежат в localStorage,
 * поэтому загрузка их сохраняет, но в режимы бота они больше не входят.
 */
export const LEGACY_WEIGHT_LIMITS = [30, 40] as const;

/** Все лимиты, которые допускаются при чтении/записи пресета. */
export const KNOWN_WEIGHT_LIMITS: readonly number[] = [...WEIGHT_LIMITS, ...LEGACY_WEIGHT_LIMITS];

/** Приводит произвольное число к известному лимиту (иначе — 50). */
export function normalizeWeightLimit(value: unknown): number {
  const n = Number(value);
  return KNOWN_WEIGHT_LIMITS.includes(n) ? n : DEFAULT_WEIGHT_LIMIT;
}

/* ── Безопасный localStorage (приватный режим, квоты) ─────────────────────── */

function readRaw(key: string): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeRaw(key: string, value: string): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(key, value);
  } catch {
    /* localStorage недоступен — пресеты живут до перезагрузки */
  }
}

/* ── Стандартная армия ────────────────────────────────────────────────────── */

/**
 * Стандартная армия — лёгкая колода ровно на 24 (потолок лёгкого режима):
 * командир, 5 пешек, щитоносец, лучник, конь, ударник, жрец и маг льда.
 * Дракона и кристалла нет. Клетки из спецификации пересекались (b1/c1/d1
 * занимали и пешки, и фигуры), поэтому «лишние» сдвинуты вглубь своей зоны.
 */
const STANDARD_PIECES: PresetPiece[] = [
  { id: "commander", position: "e1" },
  { id: "pawn", position: "a1" },
  { id: "pawn", position: "b1" },
  { id: "pawn", position: "c1" },
  { id: "pawn", position: "d1" },
  // Пятая пешка даёт ровно 24 — потолок лёгкого режима.
  { id: "pawn", position: "e2" },
  { id: "striker", position: "f1" },
  { id: "archer", position: "g1" },
  { id: "iceMage", position: "h1" },
  { id: "shieldbearer", position: "c2" },
  { id: "knight", position: "b2" },
  { id: "priest", position: "d2" },
];

/** Клетка стандартной армии для стороны: Янтарь — низ доски, Циан — верх. */
const sideSquare = (square: string, side: Color): string =>
  side === "black" ? `${square[0]}${9 - Number(square[1])}` : square;

/**
 * Стандартная армия — лёгкая колода новичка: командир e1, пять пешек,
 * ударник, лучник, маг льда, щитоносец, конь и жрец. Дракона и кристалла
 * маны нет — иначе армия не влезает в лёгкий режим (24).
 *
 * Вес: 0 + 5×1 + 2 + 3 + 5 + 2 + 3 + 4 = ровно 24 — потолок лёгкого класса,
 * проходит `validateArmy` под лимит 24 (12 фигур, ровно один командир,
 * без кристалла и фигур весом ≥ 8).
 */
export function getStandardPieces(side: Color = "white"): PresetPiece[] {
  return STANDARD_PIECES.map((piece) => ({ ...piece, position: sideSquare(piece.position, side) }));
}

/** Предопределённая стандартная армия (isDefault: true, id "standard"). */
export function getStandardArmy(side: Color = "white"): ArmyPreset {
  const now = Date.now();
  return {
    id: STANDARD_PRESET_ID,
    name: "Стандартная",
    pieces: getStandardPieces(side),
    createdAt: now,
    updatedAt: now,
    isDefault: true,
    // Стандарт — лёгкая колода: лимит лёгкого режима и класс по весу фигур.
    weightLimit: WEIGHT_LIMITS[0],
    weightClass: weightClassOf(armyWeightOf(STANDARD_PIECES)),
  };
}

/* ── Валидация и нормализация ─────────────────────────────────────────────── */

const SQUARE = /^[a-h][1-8]$/;

export const emptyStats = (): ArmyPresetStats => ({ wins: 0, losses: 0 });

function normalizePieces(value: unknown): PresetPiece[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (typeof item !== "object" || item === null) return [];
    const id = (item as { id?: unknown }).id;
    const position = (item as { position?: unknown }).position;
    if (typeof id !== "string" || typeof position !== "string") return [];
    if (!SQUARE.test(position)) return [];
    return [{ id, position }];
  });
}

function normalizeStats(value: unknown): ArmyPresetStats | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const wins = Number((value as { wins?: unknown }).wins);
  const losses = Number((value as { losses?: unknown }).losses);
  if (!Number.isFinite(wins) || !Number.isFinite(losses)) return undefined;
  return { wins: Math.max(0, Math.trunc(wins)), losses: Math.max(0, Math.trunc(losses)) };
}

/** Приводит произвольный объект из localStorage к валидному пресету. */
export function normalizePreset(value: unknown): ArmyPreset | null {
  if (typeof value !== "object" || value === null) return null;
  const raw = value as Partial<ArmyPreset>;
  if (typeof raw.id !== "string" || raw.id.length === 0) return null;
  const now = Date.now();
  const stats = normalizeStats(raw.stats);
  const normalizeLimit =
    raw.weightLimit === undefined ? DEFAULT_WEIGHT_LIMIT : normalizeWeightLimit(raw.weightLimit);
  const pieces = normalizePieces(raw.pieces);
  const weight = armyWeightOf(pieces);
  return {
    id: raw.id,
    name: normalizeName(typeof raw.name === "string" ? raw.name : "Армия"),
    pieces,
    createdAt: Number.isFinite(raw.createdAt) ? Number(raw.createdAt) : now,
    updatedAt: Number.isFinite(raw.updatedAt) ? Number(raw.updatedAt) : now,
    isDefault: raw.isDefault === true || raw.id === STANDARD_PRESET_ID,
    // Обратная совместимость: у старых пресетов weightLimit нет → 50.
    // Класс всегда выводится из фактического веса фигур — данные из
    // localStorage не доверяем. У пустой армии веса нет — берём класс лимита.
    weightLimit: normalizeLimit,
    weightClass: weight > 0 ? weightClassOf(weight) : weightClassOf(normalizeLimit),
    ...(stats ? { stats } : {}),
  };
}

/** Игровой id: `white-archer-g1-6` → `archer`; `commander`/`queen` проходят как есть. */
export function pieceTypeOfId(id: string): string {
  const parts = id.split("-");
  if (parts.length <= 1) return id;
  return parts[1] ?? id;
}

/** `ArmyUnit[]` движка → куски пресета. */
export function armyToPieces(units: ArmyUnit[]): PresetPiece[] {
  return units.map((unit) => ({ id: pieceTypeOfId(unit.type), position: unit.square }));
}

/** Куски пресета → `ArmyUnit[]` движка. */
export function piecesToArmy(pieces: PresetPiece[]): ArmyUnit[] {
  return pieces.map((piece) => ({ type: piece.id, square: piece.position }));
}

/** Уникальный id пресета без crypto.randomUUID (есть не везде). */
function newId(): string {
  const random = Math.random().toString(36).slice(2, 8);
  return `preset-${Date.now().toString(36)}-${random}`;
}

/** Обрезает и нормализует название пресета (max 20 символов). */
export function normalizeName(name: string): string {
  const trimmed = name.trim().replace(/\s+/g, " ");
  return (trimmed.length > 0 ? trimmed : "Армия").slice(0, PRESET_NAME_MAX);
}

/* ── Загрузка/сохранение ──────────────────────────────────────────────────── */

/**
 * Читает пресеты. При первом запуске (ключа нет) создаёт стандартную армию
 * и сохраняет её; повреждённый/пустой список тоже восстанавливает стандартную.
 */
export function loadPresets(): ArmyPreset[] {
  const raw = readRaw(PRESETS_KEY);
  // Первый запуск: список пуст — создаём стартовую (стандартную) армию.
  if (raw === null) {
    const seeded = [getStandardArmy()];
    savePresets(seeded);
    return seeded;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    parsed = null;
  }
  const list = Array.isArray(parsed)
    ? parsed.map(normalizePreset).filter((preset): preset is ArmyPreset => preset !== null)
    : [];
  // Стандарт больше не воскрешается: если игрок удалил все армии, список
  // остаётся пустым (экран покажет «Нет доступных армий»).
  return list;
}

let armySyncTimer: ReturnType<typeof setTimeout> | undefined;

/** Отправляет локальные армии в аккаунт с небольшой задержкой после правок. */
function scheduleAccountArmySync(presets: ArmyPreset[]): void {
  if (typeof window === "undefined") return;
  let sessionId: string | null = null;
  try { sessionId = window.localStorage.getItem(AUTH_SESSION_KEY); } catch { return; }
  if (!sessionId) return;
  if (armySyncTimer !== undefined) clearTimeout(armySyncTimer);
  const snapshot = JSON.stringify(presets);
  armySyncTimer = setTimeout(() => {
    void fetch("/auth/armies", {
      method: "PUT",
      headers: { "content-type": "application/json", "x-session-id": sessionId! },
      body: JSON.stringify({ armies: JSON.parse(snapshot) as ArmyPreset[] }),
    }).catch(() => undefined);
  }, 400);
}

/** Пишет пресеты локально и синхронизирует с аккаунтом, если пользователь вошёл. */
export function savePresets(presets: ArmyPreset[]): void {
  writeRaw(PRESETS_KEY, JSON.stringify(presets));
  scheduleAccountArmySync(presets);
}

/** Создаёт пресет (не сохраняет — вызывает savePresets вызывающий). */
export function createPreset(
  name: string,
  pieces: Array<{ id: string; position: string }>,
  options: { isDefault?: boolean; id?: string; stats?: ArmyPresetStats; weightLimit?: number } = {},
): ArmyPreset {
  const now = Date.now();
  const weightLimit =
    options.weightLimit === undefined ? DEFAULT_WEIGHT_LIMIT : normalizeWeightLimit(options.weightLimit);
  const normalizedPieces = normalizePieces(pieces);
  const weight = armyWeightOf(normalizedPieces);
  return {
    id: options.id ?? newId(),
    name: normalizeName(name),
    pieces: normalizedPieces,
    createdAt: now,
    updatedAt: now,
    isDefault: options.isDefault === true,
    weightLimit,
    // Класс армии выводится из фактического веса фигур (пустая — из лимита).
    weightClass: weight > 0 ? weightClassOf(weight) : weightClassOf(weightLimit),
    ...(options.stats ? { stats: { ...options.stats } } : {}),
  };
}

/**
 * Обновляет пресет и сохраняет список. Стандартный пресет не теряет
 * `isDefault` и id; пустые обновления игнорируются.
 */
export function updatePreset(id: string, updates: Partial<ArmyPreset>): void {
  const presets = loadPresets();
  let changed = false;
  const next = presets.map((preset) => {
    if (preset.id !== id) return preset;
    changed = true;
    const merged: ArmyPreset = {
      ...preset,
      ...updates,
      id: preset.id,
      isDefault: preset.isDefault,
      createdAt: preset.createdAt,
      updatedAt: Date.now(),
    };
    if (updates.name !== undefined) merged.name = normalizeName(updates.name);
    if (updates.weightLimit !== undefined) merged.weightLimit = normalizeWeightLimit(updates.weightLimit);
    if (updates.pieces !== undefined) merged.pieces = normalizePieces(updates.pieces);
    if (updates.weightLimit !== undefined || updates.pieces !== undefined) {
      // Класс всегда из фактического веса; пустая армия — из лимита.
      const weight = armyWeightOf(merged.pieces);
      merged.weightClass = weight > 0 ? weightClassOf(weight) : weightClassOf(merged.weightLimit);
    }
    if (updates.stats !== undefined) {
      const stats = normalizeStats(updates.stats);
      if (stats) merged.stats = stats;
      else delete merged.stats;
    }
    return merged;
  });
  if (changed) savePresets(next);
}

/**
 * Удаляет пресет — любой, включая стандартный. Если удалили выбранную
 * колоду, выбор сбрасывается (останется getDefaultPreset на чтение).
 */
export function deletePreset(id: string): boolean {
  const presets = loadPresets();
  const target = presets.find((preset) => preset.id === id);
  if (!target) return false;
  const next = presets.filter((preset) => preset.id !== id);
  savePresets(next);
  if (getSelectedPresetId() === id) setSelectedPresetId(next[0]?.id ?? null);
  return true;
}

/**
 * «Армия по умолчанию» для подстановки: стандарт, иначе первая в списке,
 * иначе предопределённая заготовка (например, для пустого списка).
 */
export function getDefaultPreset(presets: ArmyPreset[] = loadPresets()): ArmyPreset {
  return presets.find((preset) => preset.id === STANDARD_PRESET_ID) ?? presets[0] ?? getStandardArmy();
}

/** Пресет по id или null. */
export function findPreset(id: string | null | undefined, presets: ArmyPreset[] = loadPresets()): ArmyPreset | null {
  if (!id) return null;
  return presets.find((preset) => preset.id === id) ?? null;
}

/** Хватит ли места для ещё одной армии. */
export function canCreatePreset(presets: ArmyPreset[] = loadPresets()): boolean {
  return presets.length < MAX_PRESETS;
}

/* ── Выбранный пресет (для меню и режимов игры) ───────────────────────────── */

export function getSelectedPresetId(): string | null {
  const raw = readRaw(SELECTED_PRESET_KEY);
  return raw && raw.length > 0 ? raw : null;
}

export function setSelectedPresetId(id: string | null): void {
  if (id === null) {
    if (typeof window !== "undefined") {
      try {
        window.localStorage.removeItem(SELECTED_PRESET_KEY);
      } catch {
        /* приватный режим */
      }
    }
    return;
  }
  writeRaw(SELECTED_PRESET_KEY, id);
}

/**
 * Гарантирует выбранный пресет: если сохранённый id не существует,
 * выбирает стандартную армию (как «дефолтная колода»).
 */
export function ensureSelectedPreset(): ArmyPreset {
  const presets = loadPresets();
  const selected = findPreset(getSelectedPresetId(), presets);
  if (selected) return selected;
  // Пустой список: возвращаем заготовку, но в localStorage ничего не пишем —
  // иначе удалённые армии «появятся» снова.
  const fallback = getDefaultPreset(presets);
  setSelectedPresetId(fallback.id);
  return fallback;
}

/* ── Операции поверх списка (чистые, удобны для UI и тестов) ──────────────── */

/** Добавляет пресет в список (не больше MAX_PRESETS). */
export function addPresetToList(presets: ArmyPreset[], preset: ArmyPreset): ArmyPreset[] {
  if (presets.length >= MAX_PRESETS) return presets;
  return [...presets, preset];
}

/**
 * Сохраняет состав текущей армии: обновляет пресет, если он не стандартный,
 * иначе создаёт копию (редактирование стандартной колоды → новая).
 */
export function saveArmyToPreset(
  presets: ArmyPreset[],
  presetId: string,
  pieces: PresetPiece[],
): { presets: ArmyPreset[]; preset: ArmyPreset } {
  const target = presets.find((preset) => preset.id === presetId);
  const now = Date.now();
  // Любой существующий пресет (включая стандарт) сохраняется на месте.
  if (target) {
    const normalized = normalizePieces(pieces);
    const weight = armyWeightOf(normalized);
    const updated: ArmyPreset = {
      ...target,
      pieces: normalized,
      updatedAt: now,
      weightClass: weight > 0 ? weightClassOf(weight) : target.weightClass,
    };
    return {
      presets: presets.map((preset) => (preset.id === target.id ? updated : preset)),
      preset: updated,
    };
  }
  // Пресета с таким id нет — создаём новый.
  const copy = createPreset("Моя армия", pieces);
  return { presets: addPresetToList(presets, copy), preset: copy };
}

/** Вес армии по каталогу. */
export function armyWeight(units: Array<{ type: string }>, weightOf: (type: string) => number): number {
  return units.reduce((sum, unit) => sum + weightOf(unit.type), 0);
}

/* ── Совместимость с лимитом режима ───────────────────────────────────────── */

/**
 * Стандартная армия весит 24 и сама проходит лёгкий лимит 24. Если колода
 * тяжелее лимита (например, пресет под 50 в комнате на 24), убираем самые
 * тяжёлые «не-обязательные» фигуры (кристалл маны, маг льда), затем пешки,
 * чтобы армия всегда была валидной.
 */
export function fitPiecesToLimit(pieces: PresetPiece[], limit: number, weightOf: (type: string) => number): PresetPiece[] {
  const total = pieces.reduce((sum, piece) => sum + weightOf(piece.id), 0);
  if (total <= limit) return pieces;
  // Обязательный минимум: командир + лучник/конь/щитоносец/жрец — убираем
  // сначала кристалл, мага льда, ударника и пешек (с конца), пока не влезем.
  const trimOrder = ["manaCrystal", "iceMage", "striker", "pawn", "archer", "knight", "shieldbearer", "priest"];
  let result = [...pieces];
  let weight = total;
  for (const type of trimOrder) {
    if (weight <= limit) break;
    const index = [...result].reverse().findIndex((piece) => piece.id === type);
    if (index === -1) continue;
    const actual = result.length - 1 - index;
    const removed = result[actual];
    if (!removed) continue;
    weight -= weightOf(removed.id);
    result = result.filter((_, i) => i !== actual);
    if (result.filter((piece) => piece.id === "commander").length === 1 && result.length <= 4) break;
  }
  return result;
}

/** Армия из пресета, гарантированно проходящая лимит режима. */
export function presetArmyForLimit(
  preset: ArmyPreset,
  limit: number,
  side: Color,
  weightOf: (type: string) => number,
): ArmyUnit[] {
  const rotated = preset.pieces.map((piece) => ({
    ...piece,
    position: side === "black" ? `${piece.position[0]}${9 - Number(piece.position[1])}` : piece.position,
  }));
  return piecesToArmy(fitPiecesToLimit(rotated, limit, weightOf));
}

/**
 * Урезает состав пресета под другой лимит режима.
 *
 * Если армия уже проходит лимит — возвращается тот же объект (ничего не
 * «пересобираем» без нужды). Если нет — убираются самые тяжёлые не-обязательные
 * фигуры через `fitPiecesToLimit`, чтобы в Builder переключатель 24/36/50
 * всегда открывался на валидной армии под этот лимит.
 */
export function clampPiecesToLimit(
  preset: ArmyPreset,
  limit: number,
  weightOf: (type: string) => number,
): ArmyPreset {
  const target = normalizeWeightLimit(limit);
  const pieces = clampPiecesToLimitPieces(preset.pieces, target, weightOf);
  return pieces === preset.pieces ? preset : { ...preset, pieces };
}

/** Состав, урезанный до лимита (тот же массив, если перевеса нет). */
export function clampPiecesToLimitPieces(
  pieces: PresetPiece[],
  limit: number,
  weightOf: (type: string) => number,
): PresetPiece[] {
  const total = pieces.reduce((sum, piece) => sum + weightOf(piece.id), 0);
  return total <= limit ? pieces : fitPiecesToLimit(pieces, limit, weightOf);
}

/**
 * Метаданные армии для сохранения: `weightLimit` — выбранный лимит режима,
 * `weightClass` — класс по ФАКТИЧЕСКОМУ весу состава (≤24 light, 25–36 medium,
 * 37–50 heavy), а не по лимиту.
 */
export function withArmyMeta(pieces: PresetPiece[], weightLimit: number): {
  weightLimit: number;
  weightClass: WeightClass;
} {
  const limit = normalizeWeightLimit(weightLimit);
  const weight = armyWeightOf(pieces);
  return { weightLimit: limit, weightClass: weight > 0 ? weightClassOf(weight) : weightClassOf(limit) };
}

/* ── Сохранение состава из Builder (с немедленной записью в localStorage) ─── */

/**
 * Сохраняет армию в существующий пресет. Стандартную колоду не перезаписывает:
 * создаёт копию («Стандартная (копия)»). Возвращает обновлённый список и
 * итоговый пресет (или null, если пресета нет и копию создать нельзя).
 */
export function savePiecesToPreset(
  presetId: string,
  pieces: PresetPiece[],
  copyName?: string,
  weightLimit?: number,
): { presets: ArmyPreset[]; preset: ArmyPreset } | null {
  const presets = loadPresets();
  const target = findPreset(presetId, presets);
  if (!target) return null;
  const result = saveArmyToPreset(presets, presetId, pieces);
  let preset = result.preset;
  if (copyName && preset.id !== presetId) {
    // Копия стандарта: имя из интерфейса («Стандартная (копия)»).
    preset = { ...preset, name: normalizeName(copyName) };
  }
  // Лимит режима, под который сохраняли (если передан).
  if (weightLimit !== undefined) preset = { ...preset, weightLimit: normalizeWeightLimit(weightLimit) };
  // Класс пересчитываем по сохранённому составу (не по лимиту режима).
  {
    const weight = armyWeightOf(preset.pieces);
    preset = {
      ...preset,
      weightClass: weight > 0 ? weightClassOf(weight) : weightClassOf(preset.weightLimit),
    };
  }
  const list = result.presets.map((item) => (item.id === preset.id ? preset : item));
  savePresets(list);
  return { presets: list, preset };
}

/** Создаёт новый пресет из состава Builder и сразу сохраняет его. */
export function createPresetFromPieces(
  name: string,
  pieces: PresetPiece[],
  weightLimit: number = DEFAULT_WEIGHT_LIMIT,
): { presets: ArmyPreset[]; preset: ArmyPreset } | null {
  const presets = loadPresets();
  if (!canCreatePreset(presets)) return null;
  const preset = createPreset(name, pieces, { weightLimit });
  const list = addPresetToList(presets, preset);
  savePresets(list);
  return { presets: list, preset };
}
