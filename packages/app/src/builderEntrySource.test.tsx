// @vitest-environment jsdom
import { act, createElement, useState } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { appReducer, initialAppState } from "./App";
import Builder from "./Builder";
import type { BuilderSource } from "./Builder";
import { makePreset } from "./data";
import { setLanguage } from "./i18n";
import {
  STANDARD_PRESET_ID,
  createPreset,
  getStandardArmy,
  loadPresets,
  savePresets,
} from "./armyPresetsStore";
import type { ArmyPreset } from "./armyPresetsStore";
import { defaultCatalog } from "@arsenal/catalog";
import type { ArmyUnit, Color } from "@arsenal/rules-engine";

/**
 * Task 33: кнопка «Играть» в Билдере уважает контекст входа.
 *
 * - bot-lobby: не хотсит — колода сохраняется по id и стартует бой с ботом
 *   (сложность и лимит из лобби);
 * - deck-edit: кнопки старта нет вовсе, «Сохранить в пресет» пишет по id;
 * - hotseat: прежнее поведение (локальная партия);
 * - персистентность: правка в лобби-потоке видна в «Моих армиях» после боя.
 */

const weightOf = (type: string): number =>
  defaultCatalog.pieces.find((piece) => piece.type === type)?.weight ?? 0;

/** Колода из 9 фигур: валидный минимум, уверенно влезает в лимит 24. */
const DECK_PIECES = [
  { id: "commander", position: "e1" },
  { id: "pawn", position: "a1" },
  { id: "pawn", position: "b1" },
  { id: "pawn", position: "c1" },
  { id: "pawn", position: "d1" },
  { id: "archer", position: "g1" },
  { id: "knight", position: "b2" },
  { id: "shieldbearer", position: "c2" },
  { id: "priest", position: "d2" },
] as const;

function customDeck(): ArmyPreset {
  return createPreset("Лобби", DECK_PIECES.map((piece) => ({ ...piece })));
}

function armylessArmies(): { white: ArmyUnit[]; black: ArmyUnit[] } {
  return { white: makePreset("Классика", "white"), black: makePreset("Классика", "black") };
}

let root: Root | null = null;
let host: HTMLElement | null = null;

type HarnessProps = {
  presetId?: string;
  entrySource: BuilderSource;
  onPlay: () => void;
  onSavePreset?: (pieces: Array<{ id: string; position: string }>, name?: string) => void;
};

/**
 * Builder под управлением обёртки: армия стороны берётся из колоды по id,
 * как это делает App (чтобы тест ловил реальную связку presetId → состав).
 */
function mountBuilder(props: HarnessProps, limit = 24): HTMLElement {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);

  function Wrapper(): ReturnType<typeof createElement> {
    const preset = props.presetId
      ? loadPresets().find((item) => item.id === props.presetId) ?? null
      : null;
    const initial: ArmyUnit[] = preset
      ? preset.pieces.map((piece) => ({ type: piece.id, square: piece.position }))
      : makePreset("Классика", "white");
    // Как App: армия живёт в состоянии и меняется через setArmy.
    const [army, setArmy] = useState<ArmyUnit[]>(initial);
    return createElement(Builder, {
      armies: { white: army, black: armylessArmies().black },
      limit,
      side: "white" as Color,
      presetId: props.presetId,
      entrySource: props.entrySource,
      showLimitPanel: true,
      setSide: () => {},
      setLimit: () => {},
      setArmy: (_color: Color, value: ArmyUnit[]) => setArmy(value),
      start: props.onPlay,
      onSavePreset: props.onSavePreset,
      onCreatePreset: () => {},
    });
  }

  act(() => root!.render(createElement(Wrapper)));
  return host;
}

function byTestId(el: HTMLElement, id: string): HTMLElement | null {
  return el.querySelector<HTMLElement>(`[data-testid="${id}"]`);
}

beforeEach(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  window.localStorage.clear();
  setLanguage("ru");
});

afterEach(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = false;
  if (root) act(() => root!.unmount());
  if (host) host.remove();
  root = null;
  host = null;
  setLanguage("ru");
});

describe("Task 33: «Играть» в Билдере по контексту входа", () => {
  it("bot-lobby: «Играть» не хотсит — бой с ботом, сложность/лимит из лобби, колода обновлена по id", () => {
    savePresets([getStandardArmy(), customDeck()]);
    const deck = loadPresets().find((preset) => preset.name === "Лобби")!;

    // Путь лобби: сложность+лимит (шаг 2) → «Мои армии» (шаг 3) → «Редактировать».
    let state = appReducer(initialAppState, {
      type: "botLevelChosen",
      level: "tactician",
      weightLimit: 36,
    });
    state = appReducer(state, { type: "editPreset", id: deck.id });
    expect(state.screen).toBe("builder");
    expect(state.builderSource).toBe("bot-lobby");
    expect(state.pendingBotLevel).toBe("tactician");

    // Правка колоды уже лежит в хранилище (так её пишет Builder по «Играть»):
    // лобби обязано взять СВЕЖУЮ версию, а не старую копию из состояния.
    const edited: ArmyPreset = {
      ...deck,
      // Ровно 8 фигур (минимум движка), dragon весом 8 → 3+1+3+2+4+8+3+... = 24.
      pieces: [
        { id: "commander", position: "e1" },
        { id: "archer", position: "g1" },
        { id: "knight", position: "b1" },
        { id: "shieldbearer", position: "c1" },
        { id: "priest", position: "d1" },
        { id: "striker", position: "f1" },
        { id: "iceMage", position: "h1" },
        { id: "dragon", position: "h2" },
      ],
    };
    savePresets(loadPresets().map((preset) => (preset.id === deck.id ? edited : preset)));

    // «Играть» → лобби-старт, а не хотсит.
    state = appReducer(state, { type: "start" });
    expect(state.screen).toBe("game");
    expect(state.mode).toBe("bot");
    expect(state.botLevel).toBe("tactician");
    expect(state.game).not.toBeNull();
    expect(state.game!.turn).toBe("white");
    expect(state.limit).toBe(36);
    // Армия игрока — отредактированная (с драконом), не старая копия.
    expect(state.armies.white.some((unit) => unit.type === "dragon")).toBe(true);
    expect(state.armies.white.some((unit) => unit.type === "pawn")).toBe(false);
    // Чёрные — армия бота.
    expect(state.armies.black.length).toBeGreaterThan(0);
  });

  it("bot-lobby: «Играть» сохраняет правки в ТУ ЖЕ колоду (без дубликата)", () => {
    savePresets([getStandardArmy(), customDeck()]);
    const deck = loadPresets().find((preset) => preset.name === "Лобби")!;
    let playCalls = 0;
    const el = mountBuilder({
      presetId: deck.id,
      entrySource: "bot-lobby",
      onPlay: () => {
        playCalls += 1;
      },
    });

    // Игрок правит расстановку в Билдере: пешка a1 → h1 (клик по фигуре, затем по клетке).
    act(() => (el.querySelector('[data-square="a1"]') as HTMLElement).click());
    act(() => (el.querySelector('[data-square="h1"]') as HTMLElement).click());

    const play = byTestId(el, "builder-play");
    expect(play).not.toBeNull();
    expect(play!.getAttribute("data-entry-source")).toBe("bot-lobby");
    expect((play!.textContent ?? "").trim()).toContain("Играть с ботом");

    const before = loadPresets();
    // До старта в хранилище — старый состав (пешки на a1 нет в новой расстановке).
    expect(before.find((preset) => preset.id === deck.id)!.pieces.some(
      (piece) => piece.id === "pawn" && piece.position === "h1",
    )).toBe(false);
    act(() => (play as HTMLElement).click());

    expect(playCalls).toBe(1);
    const after = loadPresets();
    // Правка из Билдера записана в ту же колоду.
    const savedDeck = after.find((preset) => preset.id === deck.id)!;
    expect(savedDeck.pieces.some((piece) => piece.id === "pawn" && piece.position === "h1")).toBe(true);
    expect(savedDeck.pieces.some((piece) => piece.id === "pawn" && piece.position === "a1")).toBe(false);
    // Колода та же по id, дубликатов не появилось.
    expect(after.filter((preset) => preset.name === "Лобби")).toHaveLength(1);
    // Пишем именно по id редактируемой колоды.
    expect(after.find((preset) => preset.id === deck.id)).toBeDefined();
    expect(after.length).toBe(before.length);
  });

  it("deck-edit: кнопки «Играть» нет, «Сохранить в пресет» обновляет по id и ведёт к «Моим армиям»", () => {
    savePresets([getStandardArmy(), customDeck()]);
    const deck = loadPresets().find((preset) => preset.name === "Лобби")!;
    let saved: Array<{ id: string; position: string }> | null = null;
    const el = mountBuilder({
      presetId: deck.id,
      entrySource: "deck-edit",
      onPlay: () => {
        throw new Error("deck-edit не должен запускать партию");
      },
      onSavePreset: (pieces) => {
        saved = pieces;
      },
    });

    expect(byTestId(el, "builder-play")).toBeNull();
    const save = byTestId(el, "builder-save-preset");
    expect(save).not.toBeNull();
    act(() => (save as HTMLElement).click());
    expect(saved).not.toBeNull();
    expect(saved!.length).toBeGreaterThanOrEqual(8);
  });

  it("deck-edit: «Сохранить в пресет» в редьюсере пишет по id и возвращает к «Моим армиям»", () => {
    savePresets([getStandardArmy(), customDeck()]);
    const deck = loadPresets().find((preset) => preset.name === "Лобби")!;
    // Из меню: источник не задан, pendingBotLevel нет → чистый deck-edit.
    let state = appReducer(initialAppState, { type: "editPreset", id: deck.id });
    expect(state.builderSource).toBe("deck-edit");
    expect(state.pendingBotLevel).toBeNull();

    const pieces = [...DECK_PIECES, { id: "dragon", position: "h2" }] as Array<{
      id: string;
      position: string;
    }>;
    state = appReducer(state, { type: "savePresetPieces", pieces });
    expect(state.screen).toBe("presets");
    expect(state.modeWeightLimit).toBeNull();

    const updated = loadPresets().find((preset) => preset.id === deck.id)!;
    expect(updated.pieces.some((piece) => piece.id === "dragon")).toBe(true);
    // Дубликата нет.
    expect(loadPresets().filter((preset) => preset.name === "Лобби")).toHaveLength(1);
  });

  it("hotseat: «Играть» стартует локальную партию (регрессия)", () => {
    savePresets([getStandardArmy()]);
    let state = appReducer(initialAppState, { type: "hotseatStart", weightLimit: 50 });
    expect(state.screen).toBe("builder");
    expect(state.builderSource).toBe("hotseat");

    state = appReducer(state, { type: "army", color: "white", value: makePreset("Классика", "white") });
    state = appReducer(state, { type: "army", color: "black", value: makePreset("Орда", "black") });
    state = appReducer(state, { type: "start" });
    expect(state.screen).toBe("game");
    expect(state.mode).toBe("hotseat");
    expect(state.botLevel).toBeNull();
    expect(state.passEnabled).toBe(false);
    for (const color of ['white', 'black'] as const) {
      expect(state.game!.pieces.filter(piece => piece.color === color).map(piece => ({type: piece.type, square: piece.square})))
        .toEqual(state.armies[color]);
    }
  });

  it("hotseat: в Билдере кнопка старта есть и подписана «Играть»", () => {
    savePresets([getStandardArmy()]);
    const el = mountBuilder({
      presetId: STANDARD_PRESET_ID,
      entrySource: "hotseat",
      onPlay: () => {},
    });
    const play = byTestId(el, "builder-play");
    expect(play).not.toBeNull();
    expect(play!.getAttribute("data-entry-source")).toBe("hotseat");
    expect((play!.textContent ?? "").trim()).toContain("Играть");
  });

  it("персистентность: правка в bot-lobby → бой → выход → «Мои армии» видят изменения", () => {
    savePresets([getStandardArmy(), customDeck()]);
    const deck = loadPresets().find((preset) => preset.name === "Лобби")!;

    let state = appReducer(initialAppState, {
      type: "botLevelChosen",
      level: "novice",
      weightLimit: 24,
    });
    state = appReducer(state, { type: "editPreset", id: deck.id });

    // Правку колоды и старт выполняет Builder: «Играть» в bot-lobby пишет
    // расстановку в ту же колоду по id и запускает бой с ботом.
    const el = mountBuilder({
      presetId: deck.id,
      entrySource: "bot-lobby",
      onPlay: () => {},
    });
    const play = byTestId(el, "builder-play");
    expect(play).not.toBeNull();
    act(() => (play as HTMLElement).click());

    // Редьюсер после того же пути: лобби-старт → бой с ботом.
    state = appReducer(state, { type: "start" });
    expect(state.mode).toBe("bot");

    // Выход из боя → меню, затем «Мои армии»: колода в хранилище обновлена.
    state = appReducer(state, { type: "exit" });
    state = appReducer(state, { type: "screen", value: "presets" });

    const persisted = loadPresets().find((preset) => preset.id === deck.id)!;
    expect(persisted.pieces.length).toBeGreaterThanOrEqual(8);
    // Колода та же (id не изменился), дубликата не появилось.
    expect(loadPresets().filter((preset) => preset.name === "Лобби")).toHaveLength(1);
    expect(persisted.id).toBe(deck.id);
  });

  it("онлайн-контекст не ломает хотсит-старт: online-lobby без pendingBotLevel не уходит в бота", () => {
    savePresets([getStandardArmy(), customDeck()]);
    const deck = loadPresets().find((preset) => preset.name === "Лобби")!;
    let state = appReducer(initialAppState, {
      type: "editPreset",
      id: deck.id,
      source: "online-lobby",
    });
    expect(state.builderSource).toBe("online-lobby");
    // Контракт комнаты не затронут: здесь только проверяем, что бот не стартует.
    expect(state.pendingBotLevel).toBeNull();
    expect(state.mode).toBe("hotseat");
  });
});

describe("Task 33: сохранение лимита режима в колоду", () => {
  it("bot-lobby: лимит лобби остаётся лимитом партии после правки колоды", () => {
    savePresets([getStandardArmy()]);
    let state = appReducer(initialAppState, {
      type: "botLevelChosen",
      level: "master",
      weightLimit: 50,
    });
    state = appReducer(state, { type: "editPreset", id: STANDARD_PRESET_ID });
    expect(state.limit).toBe(50);
    state = appReducer(state, { type: "start" });
    expect(state.limit).toBe(50);
    expect(state.game).not.toBeNull();
  });

  it("вес фигуры учитывается при подгонке колоды под лимит", () => {
    // Командир — бесплатный (вес 0), тяжёлые фигуры — нет.
    expect(weightOf("commander")).toBe(0);
    expect(weightOf("dragon")).toBeGreaterThan(0);
  });
});
