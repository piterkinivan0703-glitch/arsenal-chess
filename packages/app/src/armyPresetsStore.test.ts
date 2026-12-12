// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  MAX_PRESETS,
  PRESETS_KEY,
  PRESET_NAME_MAX,
  SELECTED_PRESET_KEY,
  STANDARD_PRESET_ID,
  addPresetToList,
  armyToPieces,
  armyWeight,
  canCreatePreset,
  createPreset,
  createPresetFromPieces,
  savePiecesToPreset,
  deletePreset,
  ensureSelectedPreset,
  findPreset,
  fitPiecesToLimit,
  clampPiecesToLimit,
  clampPiecesToLimitPieces,
  withArmyMeta,
  getDefaultPreset,
  getSelectedPresetId,
  getStandardArmy,
  getStandardPieces,
  loadPresets,
  normalizeWeightLimit,
  weightClassOf,
  getWeightClassLabel,
  recommendedWeightRange,
  WEIGHT_CLASS_RANGES,
  normalizeName,
  piecesToArmy,
  presetArmyForLimit,
  saveArmyToPreset,
  savePresets,
  setSelectedPresetId,
  updatePreset,
  WEIGHT_LIMITS,
  DEFAULT_WEIGHT_LIMIT,
  KNOWN_WEIGHT_LIMITS,
  LEGACY_WEIGHT_LIMITS,
} from "./armyPresetsStore";
import { defaultCatalog } from "@arsenal/catalog";
import { validateArmy } from "@arsenal/rules-engine";

/**
 * Домен «Мои армии»: стандартная колода, CRUD, лимит 15, защита стандарта
 * от удаления, выбор в localStorage и подгонка под лимит режима.
 */

const weightOf = (type: string): number =>
  defaultCatalog.pieces.find((piece) => piece.type === type)?.weight ?? 0;

/** Вес пресета по каталогу. */
const weightOfPreset = (preset: { pieces: Array<{ id: string }> }): number =>
  preset.pieces.reduce((sum, piece) => sum + weightOf(piece.id), 0);

const pieces = [
  { id: "commander", position: "e1" },
  { id: "pawn", position: "a1" },
];

beforeEach(() => {
  window.localStorage.clear();
  vi.restoreAllMocks();
});

describe("armyPresets: стандартная армия", () => {
  it("стандартная армия — лёгкая, 23 веса и валидна", () => {
    const army = getStandardArmy("white");
    expect(army.id).toBe(STANDARD_PRESET_ID);
    expect(army.isDefault).toBe(true);
    // Task 29: маг льда подешевел (5 → 4), поэтому стандарт весит 23, а не 24.
    expect(weightOfPreset(army)).toBe(23);
    expect(army.pieces).toHaveLength(12);
    expect(army.weightClass).toBe("light");
    expect(army.weightLimit).toBe(24);
    // Валидна под лёгкий лимит для обеих сторон.
    expect(validateArmy(piecesToArmy(army.pieces), "white", 24, defaultCatalog)).toEqual([]);
    expect(validateArmy(piecesToArmy(getStandardPieces("black")), "black", 24, defaultCatalog)).toEqual([]);
  });

  it("у стандартной армии уникальные клетки", () => {
    const squares = getStandardPieces("white").map((piece) => piece.position);
    expect(new Set(squares).size).toBe(squares.length);
  });

  it("первый запуск создаёт стандартную армию в localStorage", () => {
    expect(window.localStorage.getItem(PRESETS_KEY)).toBeNull();
    const presets = loadPresets();
    expect(presets).toHaveLength(1);
    expect(presets[0]!.id).toBe(STANDARD_PRESET_ID);
    expect(presets[0]!.isDefault).toBe(true);
    expect(window.localStorage.getItem(PRESETS_KEY)).not.toBeNull();
  });

  it("повторная загрузка не дублирует стандартную армию", () => {
    loadPresets();
    const second = loadPresets();
    expect(second.filter((preset) => preset.isDefault)).toHaveLength(1);
  });

  it("стандартная армия зеркалится для чёрных", () => {
    const black = getStandardPieces("black");
    const white = getStandardPieces("white");
    expect(black.map((p) => p.position)).toEqual(
      white.map((p) => `${p.position[0]}${9 - Number(p.position[1])}`),
    );
    const army = piecesToArmy(black);
    expect(validateArmy(army, "black", 50, defaultCatalog)).toEqual([]);
  });

  it("повреждённый localStorage не воскрешает армии: список пуст", () => {
    window.localStorage.setItem(PRESETS_KEY, "{не json");
    const presets = loadPresets();
    // Битые данные = пустой список; экран покажет «Нет доступных армий».
    expect(presets).toHaveLength(0);
    // Заготовка для подстановки всё ещё доступна без записи в список.
    expect(getDefaultPreset(presets).id).toBe(STANDARD_PRESET_ID);
  });
});

describe("armyPresets: CRUD", () => {
  it("createPreset создаёт пресет с валидными полями", () => {
    const preset = createPreset("  Моя армия  ", pieces);
    expect(preset.name).toBe("Моя армия");
    expect(preset.id).not.toBe(STANDARD_PRESET_ID);
    expect(preset.isDefault).toBe(false);
    expect(preset.pieces).toEqual(pieces);
    expect(preset.createdAt).toBeGreaterThan(0);
  });

  it("createPreset обрезает имя до 20 символов", () => {
    const preset = createPreset("Очень длинное название армии", pieces);
    expect(preset.name.length).toBeLessThanOrEqual(PRESET_NAME_MAX);
  });

  it("normalizeName подставляет имя при пустой строке", () => {
    expect(normalizeName("   ")).toBe("Армия");
    expect(normalizeName("")) .not.toBe("");
  });

  it("savePresets/loadPresets сохраняют список", () => {
    const standard = getStandardArmy();
    const custom = createPreset("Кастом", pieces);
    savePresets([standard, custom]);
    const loaded = loadPresets();
    expect(loaded.map((preset) => preset.id)).toEqual([standard.id, custom.id]);
    expect(loaded[1]!.name).toBe("Кастом");
  });

  it("updatePreset меняет имя и сохраняет id/isDefault", () => {
    loadPresets();
    const custom = createPreset("Старое", pieces);
    savePresets([getStandardArmy(), custom]);
    updatePreset(custom.id, { name: "Новое" });
    const loaded = findPreset(custom.id, loadPresets());
    expect(loaded?.name).toBe("Новое");
    expect(loaded?.isDefault).toBe(false);
    expect(loaded?.createdAt).toBe(custom.createdAt);
  });

  it("updatePreset не делает стандартную армию обычной", () => {
    loadPresets();
    updatePreset(STANDARD_PRESET_ID, { isDefault: false, name: "Хак" });
    const standard = findPreset(STANDARD_PRESET_ID, loadPresets());
    expect(standard?.isDefault).toBe(true);
  });

  it("deletePreset удаляет обычную армию", () => {
    const standard = getStandardArmy();
    const custom = createPreset("Удаляемая", pieces);
    savePresets([standard, custom]);
    expect(deletePreset(custom.id)).toBe(true);
    expect(findPreset(custom.id, loadPresets())).toBeNull();
  });

  it("deletePreset удаляет стандартную армию, как и любую другую", () => {
    loadPresets();
    expect(deletePreset(STANDARD_PRESET_ID)).toBe(true);
    expect(findPreset(STANDARD_PRESET_ID, loadPresets())).toBeNull();
    // Повторное открытие списка не возвращает удалённую армию.
    expect(loadPresets()).toHaveLength(0);
  });

  it("после удаления всех армий список остаётся пустым", () => {
    loadPresets();
    const extra = createPreset("Вторая", pieces);
    savePresets([getStandardArmy(), extra]);
    expect(deletePreset(STANDARD_PRESET_ID)).toBe(true);
    expect(deletePreset(extra.id)).toBe(true);
    expect(loadPresets()).toHaveLength(0);
    // Выбор сброшен — иначе «висящий» id указывал бы в никуда.
    expect(getSelectedPresetId()).toBeNull();
  });

  it("лимит — 10 армий", () => {
    const list = [getStandardArmy()];
    for (let i = 1; i < MAX_PRESETS; i += 1) {
      list.push(createPreset(`Армия ${i}`, pieces));
    }
    expect(canCreatePreset(list)).toBe(false);
    const created = createPreset("Лишняя", pieces);
    expect(addPresetToList(list, created)).toHaveLength(MAX_PRESETS);
    expect(addPresetToList(list, created)).not.toContain(created);
  });

  it("canCreatePreset разрешает меньше 10", () => {
    expect(canCreatePreset([getStandardArmy()])).toBe(true);
  });

  it("saveArmyToPreset обновляет обычный пресет", () => {
    const custom = createPreset("Свой", pieces);
    const next = saveArmyToPreset([getStandardArmy(), custom], custom.id, [
      { id: "archer", position: "g1" },
    ]);
    expect(next.presets.find((p) => p.id === custom.id)?.pieces).toEqual([
      { id: "archer", position: "g1" },
    ]);
  });

  it("saveArmyToPreset сохраняет правки прямо в стандартную армию", () => {
    const standard = getStandardArmy();
    const next = saveArmyToPreset([standard], standard.id, pieces);
    // Пресет тот же: никакой копии не появляется.
    expect(next.presets).toHaveLength(1);
    expect(next.preset.id).toBe(STANDARD_PRESET_ID);
    expect(next.preset.name).toBe(standard.name);
    expect(next.preset.pieces).toEqual(pieces);
  });

  it("saveArmyToPreset не создаёт 11-й пресет", () => {
    const list = [getStandardArmy()];
    for (let i = 1; i < MAX_PRESETS; i += 1) list.push(createPreset(`A${i}`, pieces));
    const next = saveArmyToPreset(list, STANDARD_PRESET_ID, pieces);
    expect(next.presets).toHaveLength(MAX_PRESETS);
  });
});

describe("armyPresets: выбранный пресет", () => {
  it("selectedPresetId сохраняется и читается", () => {
    setSelectedPresetId("abc");
    expect(getSelectedPresetId()).toBe("abc");
    expect(window.localStorage.getItem(SELECTED_PRESET_KEY)).toBe("abc");
  });

  it("null сбрасывает выбор", () => {
    setSelectedPresetId("abc");
    setSelectedPresetId(null);
    expect(getSelectedPresetId()).toBeNull();
  });

  it("ensureSelectedPreset возвращает стандарт при пустом выборе", () => {
    const preset = ensureSelectedPreset();
    expect(preset.id).toBe(STANDARD_PRESET_ID);
    expect(getSelectedPresetId()).toBe(STANDARD_PRESET_ID);
  });

  it("ensureSelectedPreset отбрасывает удалённый id", () => {
    setSelectedPresetId("удалённый");
    expect(ensureSelectedPreset().id).toBe(STANDARD_PRESET_ID);
  });

  it("deletePreset сбрасывает выбор на стандарт", () => {
    const custom = createPreset("Временная", pieces);
    savePresets([getStandardArmy(), custom]);
    setSelectedPresetId(custom.id);
    deletePreset(custom.id);
    expect(getSelectedPresetId()).toBe(STANDARD_PRESET_ID);
  });

  it("ensureSelectedPreset возвращает существующий выбор", () => {
    const custom = createPreset("Выбранная", pieces);
    savePresets([getStandardArmy(), custom]);
    setSelectedPresetId(custom.id);
    expect(ensureSelectedPreset().id).toBe(custom.id);
    expect(ensureSelectedPreset().name).toBe("Выбранная");
  });
});

describe("armyPresets: конверсия и лимит", () => {
  it("armyToPieces/piecesToArmy сохраняют состав", () => {
    const army = piecesToArmy(getStandardPieces("white"));
    expect(army.map((unit) => unit.type)).toEqual(getStandardPieces("white").map((p) => p.id));
    expect(armyToPieces(army)).toEqual(getStandardPieces("white"));
  });

  it("presetArmyForLimit ужимает стандарт под лимит 24", () => {
    const army = presetArmyForLimit(getStandardArmy(), 24, "white", weightOf);
    const weight = armyWeight(army, weightOf);
    expect(weight).toBeLessThanOrEqual(24);
    expect(validateArmy(army, "white", 24, defaultCatalog)).toEqual([]);
  });

  it("presetArmyForLimit не трогает состав, который уже влезает", () => {
    const standard = getStandardArmy();
    const army = presetArmyForLimit(standard, 50, "white", weightOf);
    expect(army).toHaveLength(standard.pieces.length);
  });

  it("presetArmyForLimit зеркалит клетки для чёрных", () => {
    const army = presetArmyForLimit(getStandardArmy(), 50, "black", weightOf);
    expect(validateArmy(army, "black", 50, defaultCatalog)).toEqual([]);
    expect(army.every((unit) => Number(unit.square[1]) >= 7)).toBe(true);
  });

  it("fitPiecesToLimit не оставляет дублей клеток", () => {
    const fit = fitPiecesToLimit(getStandardPieces("white"), 20, weightOf);
    expect(new Set(fit.map((piece) => piece.position)).size).toBe(fit.length);
  });
});

describe("armyPresetsStore: сохранение из Builder попадает в список", () => {
  const pieces = [
    { id: "commander", position: "e1" },
    { id: "archer", position: "g1" },
    { id: "knight", position: "b2" },
  ];

  it("createPresetFromPieces сохраняет и возвращает список с новым пресетом", () => {
    loadPresets();
    const result = createPresetFromPieces("Новый из Builder", pieces);
    expect(result).not.toBeNull();
    expect(result!.presets.map((preset) => preset.name)).toContain("Новый из Builder");
    // И в localStorage — армия не теряется.
    const stored = loadPresets().find((preset) => preset.name === "Новый из Builder");
    expect(stored).toBeDefined();
    expect(stored!.pieces).toEqual(pieces);
    expect(stored!.isDefault).toBe(false);
  });

  it("createPresetFromPieces уважает лимит 10 (возвращает null)", () => {
    const list = [getStandardArmy()];
    for (let i = 1; i < MAX_PRESETS; i += 1) list.push(createPreset(`A${i}`, []));
    savePresets(list);
    expect(createPresetFromPieces("Лишний", pieces)).toBeNull();
    expect(loadPresets()).toHaveLength(MAX_PRESETS);
  });

  it("savePiecesToPreset обновляет существующий и сохраняет в localStorage", () => {
    const custom = createPreset("Свой", [{ id: "commander", position: "e1" }]);
    savePresets([getStandardArmy(), custom]);
    const result = savePiecesToPreset(custom.id, pieces);
    expect(result).not.toBeNull();
    expect(result!.preset.id).toBe(custom.id);
    expect(loadPresets().find((preset) => preset.id === custom.id)!.pieces).toEqual(pieces);
    expect(loadPresets()).toHaveLength(2);
  });

  it("savePiecesToPreset пишет правки в саму стандартную армию", () => {
    loadPresets();
    const result = savePiecesToPreset(STANDARD_PRESET_ID, pieces);
    expect(result).not.toBeNull();
    expect(result!.preset.id).toBe(STANDARD_PRESET_ID);
    // Копий не появилось: в списке по-прежнему одна армия.
    expect(loadPresets()).toHaveLength(1);
    const standard = loadPresets().find((preset) => preset.id === STANDARD_PRESET_ID)!;
    expect(standard.pieces).toEqual(pieces);
    // Пустой состав у стандарта даёт лёгкий класс по лимиту 24.
    expect(standard.weightLimit).toBe(24);
  });

  it("savePiecesToPreset для несуществующего пресета возвращает null", () => {
    loadPresets();
    expect(savePiecesToPreset("нет-такого", pieces)).toBeNull();
    expect(loadPresets()).toHaveLength(1);
  });
});

describe("armyPresetsStore: weightLimit пресета", () => {
  const pieces = [
    { id: "commander", position: "e1" },
    { id: "archer", position: "g1" },
  ];

  it("createPresetFromPieces записывает лимит режима (30)", () => {
    loadPresets();
    const result = createPresetFromPieces("Под 30", pieces, 30);
    expect(result).not.toBeNull();
    expect(result!.preset.weightLimit).toBe(30);
    expect(loadPresets().find((preset) => preset.name === "Под 30")!.weightLimit).toBe(30);
  });

  it("createPresetFromPieces без лимита ставит 50", () => {
    loadPresets();
    const result = createPresetFromPieces("Без лимита", pieces);
    expect(result!.preset.weightLimit).toBe(50);
  });

  it("createPreset по умолчанию тоже 50", () => {
    expect(createPreset("Обычный", pieces).weightLimit).toBe(50);
    expect(createPreset("С лимитом", pieces, { weightLimit: 24 }).weightLimit).toBe(24);
  });

  it("старые пресеты без weightLimit получают 50 (обратная совместимость)", () => {
    // Пишем «старый» формат в localStorage — без поля weightLimit.
    const legacy = [
      {
        id: STANDARD_PRESET_ID,
        name: "Стандартная",
        pieces,
        createdAt: 1,
        updatedAt: 1,
        isDefault: true,
      },
      { id: "preset-old", name: "Старая", pieces, createdAt: 2, updatedAt: 2, isDefault: false },
    ];
    window.localStorage.setItem(PRESETS_KEY, JSON.stringify(legacy));
    const loaded = loadPresets();
    expect(loaded).toHaveLength(2);
    expect(loaded.every((preset) => preset.weightLimit === 50)).toBe(true);
  });

  it("неизвестный/битый weightLimit нормализуется к 50", () => {
    const broken = [
      { id: "preset-x", name: "X", pieces, createdAt: 1, updatedAt: 1, isDefault: false, weightLimit: 999 },
      { id: "preset-y", name: "Y", pieces, createdAt: 1, updatedAt: 1, isDefault: false, weightLimit: "abc" },
    ];
    window.localStorage.setItem(PRESETS_KEY, JSON.stringify(broken));
    // Стандарт больше не добавляется сам — в списке ровно две армии.
    expect(loadPresets().map((preset) => preset.weightLimit)).toEqual([50, 50]);
    expect(loadPresets()).toHaveLength(2);
  });

  it("стандартная армия объявлена под лёгкий лимит 24", () => {
    expect(getStandardArmy().weightLimit).toBe(24);
  });

  it("savePiecesToPreset сохраняет переданный лимит", () => {
    const custom = createPreset("Свой", pieces, { weightLimit: 50 });
    savePresets([getStandardArmy(), custom]);
    const result = savePiecesToPreset(custom.id, pieces, undefined, 36);
    expect(result!.preset.weightLimit).toBe(36);
    expect(loadPresets().find((preset) => preset.id === custom.id)!.weightLimit).toBe(36);
  });

  it("savePiecesToPreset без лимита не трогает прежний (в т.ч. legacy 40)", () => {
    const custom = createPreset("Свой", pieces, { weightLimit: 40 });
    savePresets([getStandardArmy(), custom]);
    savePiecesToPreset(custom.id, pieces);
    expect(loadPresets().find((preset) => preset.id === custom.id)!.weightLimit).toBe(40);
  });

  it("withArmyMeta: weightLimit — выбранный лимит, weightClass — по фактическому весу", () => {
    // Стандарт 24 → light, даже если выбрали лимит 36.
    expect(withArmyMeta(getStandardArmy().pieces, 36)).toEqual({ weightLimit: 36, weightClass: "light" });
    // 24 + дракон 8 = 32 → medium под лимитом 50.
    const medium = [...getStandardArmy().pieces, { id: "dragon", position: "h2" }];
    expect(withArmyMeta(medium, 50)).toEqual({ weightLimit: 50, weightClass: "medium" });
    // 32 + маг льда 5 + жрец 4 = 41 → heavy.
    const heavy = [...medium, { id: "iceMage", position: "g2" }, { id: "priest", position: "f2" }];
    expect(withArmyMeta(heavy, 50)).toEqual({ weightLimit: 50, weightClass: "heavy" });
    // Лимит нормализуется (999 → 50).
    expect(withArmyMeta(getStandardArmy().pieces, 999).weightLimit).toBe(50);
  });

  it("clampPiecesToLimitPieces урезает состав до лимита и не трогает влезающий", () => {
    const pieces = [
      ...getStandardArmy().pieces,
      { id: "dragon", position: "h2" },
      { id: "iceMage", position: "g2" },
    ];
    const weighs = (items: Array<{ id: string }>): number =>
      items.reduce((sum, item) => sum + weightOf(item.id), 0);
    // Уже влезает — тот же массив (одна и та же ссылка).
    const standardPieces = getStandardArmy().pieces;
    expect(clampPiecesToLimitPieces(standardPieces, 24, weightOf)).toBe(standardPieces);
    const fitted = clampPiecesToLimitPieces(pieces, 24, weightOf);
    expect(fitted.length).toBeLessThan(pieces.length);
    expect(weighs(fitted)).toBeLessThanOrEqual(24);
  });

  it("clampPiecesToLimit возвращает тот же пресет, если армия проходит лимит", () => {
    const preset = createPreset("Стандарт 24", getStandardArmy().pieces, { weightLimit: 50 });
    expect(clampPiecesToLimit(preset, 50, weightOf)).toBe(preset);
    const clamped = clampPiecesToLimit(preset, 24, weightOf);
    expect(clamped.weightLimit).toBe(50);
    expect(clamped.pieces).toHaveLength(preset.pieces.length);
  });

  it("updatePreset меняет weightLimit и нормализует его", () => {
    const custom = createPreset("Свой", pieces);
    savePresets([getStandardArmy(), custom]);
    updatePreset(custom.id, { weightLimit: 36 });
    expect(loadPresets().find((preset) => preset.id === custom.id)!.weightLimit).toBe(36);
    updatePreset(custom.id, { weightLimit: 33 });
    expect(loadPresets().find((preset) => preset.id === custom.id)!.weightLimit).toBe(50);
  });

  it("normalizeWeightLimit пропускает режимы 24/36/50 и старые 30/40", () => {
    // Актуальные режимы.
    expect(normalizeWeightLimit(24)).toBe(24);
    expect(normalizeWeightLimit(36)).toBe(36);
    expect(normalizeWeightLimit(50)).toBe(50);
    // Старые пресеты (30/40) читаются как есть, чтобы не «прыгать» после апдейта.
    expect(normalizeWeightLimit(30)).toBe(30);
    expect(normalizeWeightLimit(40)).toBe(40);
    // Неизвестные значения → лимит по умолчанию.
    expect(normalizeWeightLimit(33)).toBe(50);
    expect(normalizeWeightLimit(undefined)).toBe(50);
    expect(normalizeWeightLimit(null)).toBe(50);
    expect(normalizeWeightLimit("36")).toBe(36);
    expect(normalizeWeightLimit("30")).toBe(30);
  });

  it("WEIGHT_LIMITS содержит три типа колод: 24/36/50", () => {
    expect([...WEIGHT_LIMITS]).toEqual([24, 36, 50]);
    expect(WEIGHT_LIMITS).toHaveLength(3);
    expect(DEFAULT_WEIGHT_LIMIT).toBe(50);
    // 30 и 40 остались только как legacy-лимиты.
    expect((WEIGHT_LIMITS as readonly number[]).includes(30)).toBe(false);
    expect((WEIGHT_LIMITS as readonly number[]).includes(40)).toBe(false);
    expect([...LEGACY_WEIGHT_LIMITS]).toEqual([30, 40]);
  });

  it("KNOWN_WEIGHT_LIMITS = режимы + legacy", () => {
    expect([...KNOWN_WEIGHT_LIMITS]).toEqual([24, 36, 50, 30, 40]);
  });
});

describe("Классификация армий по весу (weightClass)", () => {
  const pieces = [{ id: "commander", position: "e1" }];

  it("weightClassOf: строгие границы 24 / 25–36 / 37–50", () => {
    // Каждое число диапазона 1–24 — лёгкая.
    for (let w = 1; w <= 24; w += 1) expect(weightClassOf(w)).toBe("light");
    // 25–36 — средняя (включая обе границы).
    for (let w = 25; w <= 36; w += 1) expect(weightClassOf(w)).toBe("medium");
    // 37–50 — тяжёлая (включая обе границы).
    for (let w = 37; w <= 50; w += 1) expect(weightClassOf(w)).toBe("heavy");
    // Сразу за границами.
    expect(weightClassOf(24)).toBe("light");
    expect(weightClassOf(25)).toBe("medium");
    expect(weightClassOf(36)).toBe("medium");
    expect(weightClassOf(37)).toBe("heavy");
    expect(weightClassOf(50)).toBe("heavy");
  });

  it("вес вне 1–50 приводится к heavy", () => {
    expect(weightClassOf(51)).toBe("heavy");
    expect(weightClassOf(999)).toBe("heavy");
    expect(weightClassOf(0)).toBe("light"); // пустая армия — не тяжелее лёгкой
    expect(weightClassOf(-5)).toBe("light");
    expect(weightClassOf(Number.NaN)).toBe("heavy");
    expect(weightClassOf(Number.POSITIVE_INFINITY)).toBe("heavy");
  });

  it("класс считается по весу фигур, а не по лимиту режима", () => {
    // Средний по весу набор: дракон 8 + 5 магов льда по 4 = 28.
    const heavyPieces = [
      { id: "commander", position: "e1" },
      { id: "dragon", position: "h1" },
      ...Array.from({ length: 5 }, (_, i) => ({ id: "iceMage", position: `${"abcde"[i]}1` })),
    ];
    const heavy = createPreset("Тяжёлая по весу", heavyPieces, { weightLimit: 24 });
    expect(weightOfPreset(heavy)).toBe(28);
    // Лимит лёгкий (24), но дракон весит 8 → средняя.
    expect(heavy.weightClass).toBe("medium");
  });

  it("createPreset определяет класс автоматически по лимиту", () => {
    expect(createPreset("Л", pieces, { weightLimit: 24 }).weightClass).toBe("light");
    expect(createPreset("С", pieces, { weightLimit: 36 }).weightClass).toBe("medium");
    expect(createPreset("Т", pieces, { weightLimit: 50 }).weightClass).toBe("heavy");
    // Без лимита — 50 (тяжёлая).
    expect(createPreset("Без", pieces).weightClass).toBe("heavy");
    // Legacy 30/40 получают класс своего диапазона.
    expect(createPreset("30", pieces, { weightLimit: 30 }).weightClass).toBe("medium");
    expect(createPreset("40", pieces, { weightLimit: 40 }).weightClass).toBe("heavy");
  });

  it("стандартная армия — лёгкая (вес 23 < 24)", () => {
    expect(getStandardArmy().weightClass).toBe("light");
  });

  it("weightClass пересчитывается по составу при updatePreset", () => {
    const custom = createPreset("Своя", pieces, { weightLimit: 24 });
    savePresets([getStandardArmy(), custom]);
    // Пустая армия (только командир = 0) наследует класс лимита.
    updatePreset(custom.id, { weightLimit: 36 });
    expect(loadPresets().find((preset) => preset.id === custom.id)!.weightClass).toBe("medium");
    updatePreset(custom.id, { weightLimit: 50 });
    expect(loadPresets().find((preset) => preset.id === custom.id)!.weightClass).toBe("heavy");
    // Состав из одних пешек (вес 3) → лёгкая, независимо от лимита.
    updatePreset(custom.id, { pieces: [ { id: "pawn", position: "a1" }, { id: "pawn", position: "b1" }, { id: "pawn", position: "c1" } ] });
    expect(loadPresets().find((preset) => preset.id === custom.id)!.weightClass).toBe("light");
  });

  it("savePiecesToPreset пишет класс под лимит режима", () => {
    const custom = createPreset("Своя", pieces, { weightLimit: 50 });
    savePresets([getStandardArmy(), custom]);
    const saved = savePiecesToPreset(custom.id, pieces, undefined, 24);
    expect(saved!.preset.weightLimit).toBe(24);
    expect(saved!.preset.weightClass).toBe("light");
    expect(loadPresets().find((preset) => preset.id === custom.id)!.weightClass).toBe("light");
  });

  it("createPresetFromPieces пишет класс из лимита", () => {
    savePresets([getStandardArmy()]);
    const created = createPresetFromPieces("Новая", pieces, 36);
    expect(created!.preset.weightClass).toBe("medium");
    expect(loadPresets().find((preset) => preset.id === created!.preset.id)!.weightClass).toBe("medium");
  });

  it("старые пресеты без weightClass получают класс при загрузке", () => {
    // Имитируем данные из прошлой версии: поля weightClass нет.
    const legacy = { ...createPreset("Старый", pieces, { weightLimit: 24 }) } as Record<string, unknown>;
    delete legacy.weightClass;
    window.localStorage.setItem(PRESETS_KEY, JSON.stringify([getStandardArmy(), legacy]));
    const loaded = loadPresets().find((preset) => preset.id === legacy.id)!;
    expect(loaded.weightClass).toBe("light");
  });

  it("неверный weightClass из localStorage игнорируется — считается из лимита", () => {
    const wrong = { ...createPreset("Кривой", pieces, { weightLimit: 50 }), weightClass: "light" };
    window.localStorage.setItem(PRESETS_KEY, JSON.stringify([getStandardArmy(), wrong]));
    const loaded = loadPresets().find((preset) => preset.id === wrong.id)!;
    expect(loaded.weightClass).toBe("heavy");
  });

  it("getWeightClassLabel: RU Лёгкая/Средняя/Тяжёлая, EN Light/Medium/Heavy", () => {
    expect(getWeightClassLabel("light", "ru")).toBe("Лёгкая");
    expect(getWeightClassLabel("medium", "ru")).toBe("Средняя");
    expect(getWeightClassLabel("heavy", "ru")).toBe("Тяжёлая");
    expect(getWeightClassLabel("light", "en")).toBe("Light");
    expect(getWeightClassLabel("medium", "en")).toBe("Medium");
    expect(getWeightClassLabel("heavy", "en")).toBe("Heavy");
    // По умолчанию — русский.
    expect(getWeightClassLabel("medium")).toBe("Средняя");
  });

  it("диапазоны классов и рекомендованный вес режима", () => {
    expect(WEIGHT_CLASS_RANGES.light).toEqual({ min: 1, max: 24 });
    expect(WEIGHT_CLASS_RANGES.medium).toEqual({ min: 25, max: 36 });
    expect(WEIGHT_CLASS_RANGES.heavy).toEqual({ min: 37, max: 50 });
    expect(recommendedWeightRange(24)).toEqual({ min: 1, max: 24 });
    expect(recommendedWeightRange(36)).toEqual({ min: 25, max: 36 });
    expect(recommendedWeightRange(50)).toEqual({ min: 37, max: 50 });
  });

  it("лимит пресетов увеличен до 15", () => {
    expect(MAX_PRESETS).toBe(15);
    const list = [getStandardArmy()];
    for (let i = 1; i < MAX_PRESETS; i += 1) list.push(createPreset(`A${i}`, pieces));
    expect(canCreatePreset(list)).toBe(false);
    expect(addPresetToList(list, createPreset("Лишняя", pieces))).toHaveLength(MAX_PRESETS);
    // 14 из 15 — ещё можно.
    expect(canCreatePreset(list.slice(0, MAX_PRESETS - 1))).toBe(true);
  });
});
