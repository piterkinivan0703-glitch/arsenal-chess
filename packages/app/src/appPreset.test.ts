// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { appReducer, initialAppState } from "./App";
import { setLanguage } from "./i18n";
import {
  MAX_PRESETS,
  STANDARD_PRESET_ID,
  createPreset,
  getStandardArmy,
  loadPresets,
  savePresets,
} from "./armyPresetsStore";

/**
 * Редьюсер App: выбор пресета, открытие Builder с колодой, «создать новую»
 * (пустая армия), старт хотсита и бота с выбранной армией.
 */

beforeEach(() => {
  window.localStorage.clear();
  // jsdom-навигатор английский: тосты проверяем на детерминированном русском.
  setLanguage("ru");
});

describe("App: пресеты армий в редьюсере", () => {
  it("selectPreset сохраняет выбор в localStorage и state", () => {
    savePresets([getStandardArmy()]);
    const state = appReducer(initialAppState, { type: "selectPreset", id: "abc" });
    expect(state.selectedPresetId).toBe("abc");
    expect(window.localStorage.getItem("selectedPresetId")).toBe("abc");
  });

  it("editPreset открывает Builder с армией пресета", () => {
    const custom = createPreset("Моя", [
      { id: "commander", position: "e1" },
      { id: "dragon", position: "h1" },
    ]);
    savePresets([getStandardArmy(), custom]);
    const state = appReducer(initialAppState, { type: "editPreset", id: custom.id });
    expect(state.screen).toBe("builder");
    expect(state.builderPresetId).toBe(custom.id);
    expect(state.builderEmptyArmy).toBe(false);
    expect(state.armies[state.side]).toHaveLength(2);
  });

  it("editPreset с empty создаёт пустую армию для новой колоды", () => {
    savePresets([getStandardArmy()]);
    const state = appReducer(initialAppState, { type: "editPreset", id: null, empty: true });
    expect(state.screen).toBe("builder");
    expect(state.builderEmptyArmy).toBe(true);
    expect(state.builderPresetId).toBeNull();
    expect(state.armies[state.side]).toEqual([]);
  });

  it("hotseatStart подставляет выбранную колоду обеим сторонам", () => {
    savePresets([getStandardArmy()]);
    const opened = appReducer(initialAppState, { type: "selectPreset", id: STANDARD_PRESET_ID });
    const state = appReducer(opened, { type: "hotseatStart" });
    expect(state.screen).toBe("builder");
    expect(state.mode).toBe("hotseat");
    expect(state.builderPresetId).toBe(STANDARD_PRESET_ID);
    expect(state.armies.white.length).toBeGreaterThanOrEqual(8);
    expect(state.armies.black.length).toBeGreaterThanOrEqual(8);
    // Чёрные зеркалены по вертикали.
    expect(state.armies.black.every((unit) => Number(unit.square[1]) >= 5)).toBe(true);
  });

  it("botStart с выбранным пресетом берёт армию игрока из колоды", () => {
    const custom = createPreset("Лёгкая", [
      { id: "commander", position: "e1" },
      { id: "pawn", position: "a1" },
      { id: "archer", position: "g1" },
      { id: "knight", position: "b1" },
      { id: "shieldbearer", position: "c1" },
      { id: "priest", position: "d1" },
      { id: "striker", position: "f1" },
      { id: "iceMage", position: "h1" },
    ]);
    savePresets([getStandardArmy(), custom]);
    const opened = appReducer(initialAppState, { type: "selectPreset", id: custom.id });
    const state = appReducer(opened, { type: "botStart", level: "novice" });
    expect(state.screen).toBe("game");
    expect(state.armies.white).toHaveLength(8);
    expect(state.armies.white.every((unit) => Number(unit.square[1]) <= 2)).toBe(true);
  });

  it("боевой состав стандартной колоды укладывается в лимит 24", () => {
    savePresets([getStandardArmy()]);
    const opened = appReducer(initialAppState, { type: "selectPreset", id: STANDARD_PRESET_ID });
    const state = appReducer(opened, { type: "botStart", level: "novice" });
    expect(state.game).not.toBeNull();
    expect(state.game!.status).toBe("ongoing");
  });

  it("без сохранённых пресетов бот стартует на классической армии", () => {
    const state = appReducer({ ...initialAppState, selectedPresetId: null }, { type: "botStart", level: "novice" });
    expect(state.game).not.toBeNull();
    expect(state.armies.black.length).toBeGreaterThan(0);
  });
});

describe("App: сохранение армии из Builder (баг «нельзя сохранить пресет»)", () => {
  it("«Создать новую» → сборка → «Сохранить как новый» → пресет в списке, возврат к «Моим армиям»", () => {
    savePresets([getStandardArmy()]);
    // 1) экран «Мои армии» → «Создать новую»
    let state = appReducer(initialAppState, { type: "editPreset", id: null, empty: true });
    expect(state.screen).toBe("builder");
    expect(state.armies[state.side]).toEqual([]);

    // 2) игрок собирает армию (как это делает Builder через setArmy)
    const pieces = [
      { id: "commander", position: "e1" },
      { id: "pawn", position: "a1" },
      { id: "pawn", position: "b1" },
      { id: "pawn", position: "c1" },
      { id: "pawn", position: "d1" },
      { id: "archer", position: "g1" },
      { id: "knight", position: "b2" },
      { id: "shieldbearer", position: "c2" },
      { id: "priest", position: "d2" },
    ];
    state = appReducer(state, {
      type: "army",
      color: state.side,
      value: pieces.map((piece) => ({ type: piece.id, square: piece.position })),
    });

    // 3) «Сохранить как новый» → модалка имени → подтверждение
    state = appReducer(state, { type: "createPresetPieces", pieces, name: "Моя новая" });

    // 4) пресет существует в localStorage, экран — «Мои армии», выбран новый
    const stored = loadPresets().find((preset) => preset.name === "Моя новая");
    expect(stored).toBeDefined();
    expect(stored!.pieces).toHaveLength(pieces.length);
    expect(stored!.isDefault).toBe(false);
    expect(state.screen).toBe("presets");
    expect(state.selectedPresetId).toBe(stored!.id);
    expect(state.toast).toBe("Новый пресет создан");
  });

  it("«Редактировать» → изменения → «Сохранить в пресет» обновляют существующий пресет", () => {
    const custom = createPreset("Правка", [{ id: "commander", position: "e1" }]);
    savePresets([getStandardArmy(), custom]);
    let state = appReducer(initialAppState, { type: "editPreset", id: custom.id });
    expect(state.screen).toBe("builder");
    expect(state.builderPresetId).toBe(custom.id);

    const pieces = [
      { id: "commander", position: "e1" },
      { id: "archer", position: "g1" },
      { id: "knight", position: "b2" },
    ];
    state = appReducer(state, { type: "savePresetPieces", pieces });

    const stored = loadPresets().find((preset) => preset.id === custom.id)!;
    expect(stored.pieces).toEqual(pieces);
    expect(stored.name).toBe("Правка");
    expect(loadPresets()).toHaveLength(2);
    expect(state.screen).toBe("presets");
    expect(state.selectedPresetId).toBe(custom.id);
  });

  it("сохранение стандартной армии пишет правки в неё саму", () => {
    const standard = getStandardArmy();
    savePresets([standard]);
    let state = appReducer(initialAppState, { type: "editPreset", id: standard.id });
    state = appReducer(state, {
      type: "savePresetPieces",
      pieces: [{ id: "commander", position: "e1" }],
    });
    const presets = loadPresets();
    // Стандартная армия — обычный пресет: список не вырос, правка на месте.
    expect(presets).toHaveLength(1);
    const saved = presets.find((preset) => preset.id === STANDARD_PRESET_ID)!;
    expect(saved.isDefault).toBe(true);
    expect(saved.pieces).toEqual([{ id: "commander", position: "e1" }]);
    expect(state.screen).toBe("presets");
    expect(state.selectedPresetId).toBe(STANDARD_PRESET_ID);
  });

  it("пресет сверх лимита не создаётся: показывается лимит", () => {
    const list = [getStandardArmy()];
    for (let i = 1; i < MAX_PRESETS; i += 1) list.push(createPreset(`A${i}`, []));
    savePresets(list);
    const state = appReducer(initialAppState, { type: "createPresetPieces", pieces: [], name: "Лишняя" });
    expect(loadPresets()).toHaveLength(MAX_PRESETS);
    expect(loadPresets().some((preset) => preset.name === "Лишняя")).toBe(false);
    expect(state.toast).toContain(`Достигнут лимит (${MAX_PRESETS})`);
  });

  it("армия не теряется: после сохранения и выхода в меню пресет на месте", () => {
    savePresets([getStandardArmy()]);
    let state = appReducer(initialAppState, { type: "editPreset", id: null, empty: true });
    const pieces = [
      { id: "commander", position: "e1" },
      { id: "dragon", position: "h1" },
    ];
    state = appReducer(state, { type: "createPresetPieces", pieces, name: "С драконом" });
    state = appReducer(state, { type: "screen", value: "menu" });
    const stored = loadPresets().find((preset) => preset.name === "С драконом")!;
    expect(stored.pieces).toEqual(pieces);
  });

  it("«Играть» — отдельное действие: сохранение не меняет экран на игру", () => {
    savePresets([getStandardArmy()]);
    let state = appReducer(initialAppState, { type: "editPreset", id: null, empty: true });
    state = appReducer(state, { type: "createPresetPieces", pieces: [{ id: "commander", position: "e1" }], name: "X" });
    expect(state.screen).toBe("presets");
    expect(state.game).toBeNull();
    // Явный старт — только через отдельное действие.
    state = appReducer(state, { type: "screen", value: "builder" });
    expect(state.game).toBeNull();
  });

  it("поток бота: режим → сложность → армия → партия", () => {
    savePresets([getStandardArmy()]);
    // Шаг 2: сложность выбрана — открывается «Мои армии», партия не начата.
    let state = appReducer(initialAppState, {
      type: "botLevelChosen",
      level: "tactician",
      weightLimit: 36,
    });
    expect(state.screen).toBe("presets");
    expect(state.modeWeightLimit).toBe(36);
    expect(state.pendingBotLevel).toBe("tactician");
    expect(state.game).toBeNull();
    // Шаг 3: выбор армии → партия с ботом и выбранной сложностью.
    state = appReducer(state, { type: "selectPreset", id: STANDARD_PRESET_ID });
    state = appReducer(state, { type: "botStart", level: state.pendingBotLevel! });
    expect(state.screen).toBe("game");
    expect(state.mode).toBe("bot");
    expect(state.botLevel).toBe("tactician");
    expect(state.limit).toBe(36);
    expect(state.pendingBotLevel).toBeNull();
  });

  it("уход с экрана армий отменяет отложенный старт бота", () => {
    savePresets([getStandardArmy()]);
    let state = appReducer(initialAppState, {
      type: "botLevelChosen",
      level: "novice",
      weightLimit: 24,
    });
    expect(state.pendingBotLevel).toBe("novice");
    // «← В меню» → отложенный старт сбрасывается, игра не начинается.
    state = appReducer(state, { type: "screen", value: "menu" });
    expect(state.pendingBotLevel).toBeNull();
    expect(state.screen).toBe("menu");
    expect(state.game).toBeNull();
  });

  it("botStart использует лимит выбранного режима (24/36/50)", () => {
    savePresets([getStandardArmy()]);
    for (const limit of [24, 36, 50]) {
      const state = appReducer(
        { ...initialAppState, modeWeightLimit: limit },
        { type: "botStart", level: "novice" },
      );
      expect(state.limit).toBe(limit);
      expect(state.screen).toBe("game");
    }
  });

  it("партия с ботом стартует во всех режимах с лёгким стандартом", () => {
    for (const limit of [24, 36, 50]) {
      savePresets([getStandardArmy()]);
      let state = appReducer(initialAppState, {
        type: "botLevelChosen",
        level: "novice",
        weightLimit: limit,
      });
      state = appReducer(state, { type: "selectPreset", id: STANDARD_PRESET_ID });
      state = appReducer(state, { type: "botStart", level: "novice" });
      // Стандартная армия (23) проходит любой лимит — партия создаётся.
      expect(state.screen).toBe("game");
      expect(state.game).not.toBeNull();
      expect(state.error).toBeNull();
      expect(state.limit).toBe(limit);
    }
  });
});
