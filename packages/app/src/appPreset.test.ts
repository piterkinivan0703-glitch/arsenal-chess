// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { appReducer, initialAppState } from "./App";
import { STANDARD_PRESET_ID, createPreset, getStandardArmy, savePresets } from "./armyPresetsStore";

/**
 * Редьюсер App: выбор пресета, открытие Builder с колодой, «создать новую»
 * (пустая армия), старт хотсита и бота с выбранной армией.
 */

beforeEach(() => {
  window.localStorage.clear();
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
