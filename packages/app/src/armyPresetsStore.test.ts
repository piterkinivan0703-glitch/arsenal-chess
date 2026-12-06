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
  getDefaultPreset,
  getSelectedPresetId,
  getStandardArmy,
  getStandardPieces,
  loadPresets,
  normalizeWeightLimit,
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
 * Домен «Мои армии»: стандартная колода, CRUD, лимит 10, защита стандарта
 * от удаления, выбор в localStorage и подгонка под лимит режима.
 */

const weightOf = (type: string): number =>
  defaultCatalog.pieces.find((piece) => piece.type === type)?.weight ?? 0;

const pieces = [
  { id: "commander", position: "e1" },
  { id: "pawn", position: "a1" },
];

beforeEach(() => {
  window.localStorage.clear();
  vi.restoreAllMocks();
});

describe("armyPresets: стандартная армия", () => {
  it("стандартная армия валидна и весит 26 из 50", () => {
    const army = getStandardArmy("white");
    expect(army.id).toBe(STANDARD_PRESET_ID);
    expect(army.isDefault).toBe(true);
    expect(army.pieces).toHaveLength(12);
    const weight = army.pieces.reduce((sum, piece) => sum + weightOf(piece.id), 0);
    expect(weight).toBeGreaterThanOrEqual(25);
    expect(weight).toBeLessThanOrEqual(30);
    expect(validateArmy(piecesToArmy(army.pieces), "white", 50, defaultCatalog)).toEqual([]);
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

  it("повреждённый localStorage восстанавливается", () => {
    window.localStorage.setItem(PRESETS_KEY, "{не json");
    const presets = loadPresets();
    expect(presets).toHaveLength(1);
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

  it("deletePreset отказывает для стандартной армии", () => {
    loadPresets();
    expect(deletePreset(STANDARD_PRESET_ID)).toBe(false);
    expect(findPreset(STANDARD_PRESET_ID, loadPresets())).not.toBeNull();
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

  it("saveArmyToPreset копирует стандартную армию в новый пресет", () => {
    const standard = getStandardArmy();
    const next = saveArmyToPreset([standard], standard.id, pieces);
    expect(next.presets).toHaveLength(2);
    expect(next.preset.isDefault).toBe(false);
    expect(next.preset.id).not.toBe(STANDARD_PRESET_ID);
    expect(next.preset.name).toContain("копия");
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

  it("savePiecesToPreset для стандарта создаёт копию с переданным именем", () => {
    loadPresets();
    const result = savePiecesToPreset(STANDARD_PRESET_ID, pieces, "Стандартная (копия)");
    expect(result).not.toBeNull();
    expect(result!.preset.isDefault).toBe(false);
    expect(result!.preset.name).toBe("Стандартная (копия)");
    const standard = loadPresets().find((preset) => preset.id === STANDARD_PRESET_ID)!;
    expect(standard.pieces).toHaveLength(getStandardArmy().pieces.length);
    expect(loadPresets()).toHaveLength(2);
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
    // Стандарт добавляется автоматически (его не было в списке) — тоже 50.
    expect(loadPresets().map((preset) => preset.weightLimit)).toEqual([50, 50, 50]);
    expect(loadPresets().filter((preset) => preset.id !== STANDARD_PRESET_ID)).toHaveLength(2);
  });

  it("стандартная армия объявлена под лимит 50", () => {
    expect(getStandardArmy().weightLimit).toBe(50);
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
