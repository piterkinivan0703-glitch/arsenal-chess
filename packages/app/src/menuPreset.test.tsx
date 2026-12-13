// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Menu from "./Menu";
import {
  MAX_PRESETS,
  STANDARD_PRESET_ID,
  createPreset,
  getStandardArmy,
  savePresets,
  setSelectedPresetId,
} from "./armyPresetsStore";
import { setLanguage } from "./i18n";

/**
 * Меню и пресеты: кнопка «Мои армии», сохранение выбора в localStorage,
 * быстрый выбор колоды перед режимом и стандартная армия по умолчанию.
 */

let root: Root | null = null;
let host: HTMLElement | null = null;
const noop = () => undefined;
const text = (el: ParentNode): string => el.textContent ?? "";

function mountMenu(props: Record<string, unknown> = {}): HTMLElement {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => {
    root!.render(
      createElement(Menu, {
        title: "Новичок",
        onBotGame: noop,
        onHotseat: noop,
        onOnline: noop,
        onSettings: noop,
        onRated: noop,
        onProfile: noop,
        onLeaderboard: noop,
        onCollection: noop,
        rating: null,
        season: null,
        gold: 100,
        ...props,
      } as never),
    );
  });
  return host;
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
  window.localStorage.clear();
});

describe("Menu: «Мои армии»", () => {
  it("показывает кнопку «Мои армии» рядом с настройками, если передан onArmyPresets", () => {
    const onArmyPresets = vi.fn();
    const el = mountMenu({ onArmyPresets });
    const button = el.querySelector<HTMLButtonElement>('[data-testid="menu-army-presets"]');
    expect(button).not.toBeNull();
    expect(text(button!)).toContain("Мои армии");
    act(() => button!.click());
    expect(onArmyPresets).toHaveBeenCalledTimes(1);
  });

  it("без onArmyPresets кнопки нет (обратная совместимость)", () => {
    const el = mountMenu();
    expect(el.querySelector('[data-testid="menu-army-presets"]')).toBeNull();
  });

  it("в подписи показывает количество пресетов", () => {
    savePresets([getStandardArmy(), createPreset("Вторая", [{ id: "commander", position: "e1" }])]);
    const el = mountMenu({ onArmyPresets: noop });
    expect(text(el.querySelector('[data-testid="menu-army-presets"]')!)).toContain(`2 из ${MAX_PRESETS}`);
  });

  it("хотсит с единственным пресетом стартует без модалки", () => {
    const onHotseat = vi.fn();
    const el = mountMenu({ onHotseat });
    act(() => el.querySelector<HTMLButtonElement>('[data-tutorial-target="menu-hotseat"]')!.click());
    expect(onHotseat).toHaveBeenCalledTimes(1);
    expect(window.localStorage.getItem("selectedPresetId")).toBeNull();
    expect(el.querySelector('[data-testid="preset-picker-card"]')).toBeNull();
  });

  it("при нескольких пресетах хотсит открывается сразу без выбора колоды", () => {
    savePresets([getStandardArmy(), createPreset("Вторая", [{ id: "commander", position: "e1" }])]);
    const onHotseat = vi.fn();
    const el = mountMenu({ onHotseat });
    act(() => el.querySelector<HTMLButtonElement>('[data-tutorial-target="menu-hotseat"]')!.click());
    expect(onHotseat).toHaveBeenCalledTimes(1);
    expect(el.querySelectorAll('[data-testid="preset-picker-card"]')).toHaveLength(0);
  });

  it("«Игра с ботом» сразу открывает выбор режима — без выбора колоды", () => {
    const custom = createPreset("Моя", [{ id: "commander", position: "e1" }]);
    savePresets([getStandardArmy(), custom]);
    const el = mountMenu({ onBotGame: vi.fn() });
    act(() => el.querySelector<HTMLButtonElement>('[data-tutorial-target="menu-bot"]')!.click());
    // Первый шаг — режим (24/36/50). Быстрого выбора колоды здесь быть не должно.
    expect(el.querySelector('[data-testid="bot-mode-modal"]')).not.toBeNull();
    expect(el.querySelectorAll('[data-testid="preset-picker-card"]')).toHaveLength(0);
  });

  /*
   * Онлайн-режимы: армия выбирается в фазе армии лобби по лимиту комнаты,
   * поэтому быстрый выбор колоды перед лобби — лишний шаг.
   *
   * Баг с прода: клик «Игра с друзьями» открывал модалку «Пресеты армий»
   * ПЕРЕД лобби.
   */
  it("«Игра с друзьями» при 2+ пресетах идёт в лобби без модалки", () => {
    const custom = createPreset("Вторая", [{ id: "commander", position: "e1" }]);
    savePresets([getStandardArmy(), custom]);
    const onOnline = vi.fn();
    const el = mountMenu({ onOnline });

    act(() => el.querySelector<HTMLButtonElement>('[data-tutorial-target="menu-online"]')!.click());

    // Сразу в лобби, модалки нет.
    expect(onOnline).toHaveBeenCalledTimes(1);
    expect(el.querySelectorAll('[data-testid="preset-picker-card"]')).toHaveLength(0);
    // Последний пресет всё равно запоминается — лобби возьмёт его как стартовую армию.
    expect(window.localStorage.getItem("selectedPresetId")).toBe(STANDARD_PRESET_ID);
  });

  it("«Рейтинг» при 2+ пресетах идёт в rated без модалки", () => {
    const custom = createPreset("Вторая", [{ id: "commander", position: "e1" }]);
    savePresets([getStandardArmy(), custom]);
    const onRated = vi.fn();
    const el = mountMenu({ onRated });

    act(() => el.querySelector<HTMLButtonElement>('[data-tutorial-target="menu-rated"]')!.click());

    expect(onRated).toHaveBeenCalledTimes(1);
    expect(el.querySelectorAll('[data-testid="preset-picker-card"]')).toHaveLength(0);
  });

  it("онлайн-вход запоминает уже выбранный пресет, а не сбрасывает на стандарт", () => {
    const custom = createPreset("Моя", [{ id: "commander", position: "e1" }]);
    savePresets([getStandardArmy(), custom]);
    setSelectedPresetId(custom.id);
    const onOnline = vi.fn();
    const el = mountMenu({ onOnline, selectedPresetId: custom.id });

    act(() => el.querySelector<HTMLButtonElement>('[data-tutorial-target="menu-online"]')!.click());

    expect(onOnline).toHaveBeenCalledTimes(1);
    expect(window.localStorage.getItem("selectedPresetId")).toBe(custom.id);
  });

  it("хотсит не меняет выбранный пресет и не вызывает onSelectPreset", () => {
    const custom = createPreset("ПП", [{ id: "commander", position: "e1" }]);
    savePresets([getStandardArmy(), custom]);
    setSelectedPresetId(STANDARD_PRESET_ID);
    const onSelectPreset = vi.fn();
    const el = mountMenu({ onSelectPreset, selectedPresetId: custom.id });
    act(() => el.querySelector<HTMLButtonElement>('[data-tutorial-target="menu-hotseat"]')!.click());
    expect(onSelectPreset).not.toHaveBeenCalled();
    expect(window.localStorage.getItem("selectedPresetId")).toBe(STANDARD_PRESET_ID);
  });
});
