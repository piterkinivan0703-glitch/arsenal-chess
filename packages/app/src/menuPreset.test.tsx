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

  it("хотсит с единственным пресетом стартует сразу (без модалки) и выбирает стандарт", () => {
    const onHotseat = vi.fn();
    const el = mountMenu({ onHotseat });
    act(() => el.querySelector<HTMLButtonElement>('[data-tutorial-target="menu-hotseat"]')!.click());
    expect(onHotseat).toHaveBeenCalledTimes(1);
    expect(window.localStorage.getItem("selectedPresetId")).toBe(STANDARD_PRESET_ID);
    expect(el.querySelector('[data-testid="preset-picker-card"]')).toBeNull();
  });

  it("при нескольких пресетах показывает быстрый выбор перед игрой", () => {
    savePresets([getStandardArmy(), createPreset("Вторая", [{ id: "commander", position: "e1" }])]);
    const onHotseat = vi.fn();
    const el = mountMenu({ onHotseat });
    act(() => el.querySelector<HTMLButtonElement>('[data-tutorial-target="menu-hotseat"]')!.click());
    expect(onHotseat).not.toHaveBeenCalled();
    expect(el.querySelectorAll('[data-testid="preset-picker-card"]').length).toBe(2);
    // «Играть с последней» → запускает режим с последним выбранным пресетом.
    const play = [...el.querySelectorAll<HTMLButtonElement>(".preset-picker-actions .primary")][0]!;
    act(() => play.click());
    expect(onHotseat).toHaveBeenCalledTimes(1);
  });

  it("выбор колоды в модалке сохраняется и ведёт к выбору режима бота", () => {
    const custom = createPreset("Моя", [{ id: "commander", position: "e1" }]);
    savePresets([getStandardArmy(), custom]);
    const onBotGame = vi.fn();
    const el = mountMenu({ onBotGame });
    act(() => el.querySelector<HTMLButtonElement>('[data-tutorial-target="menu-bot"]')!.click());
    // Модалка быстрого выбора колоды (несколько пресетов).
    expect(el.querySelectorAll('[data-testid="preset-picker-card"]').length).toBe(2);
    act(() =>
      el
        .querySelector<HTMLButtonElement>(`[data-testid="preset-picker-card"][data-preset-id="${custom.id}"]`)!
        .click(),
    );
    // Затем — выбор режима с ботом (лимит веса), сложность идёт после него.
    expect(el.querySelector('[data-testid="bot-mode-modal"]')).not.toBeNull();
    expect(window.localStorage.getItem("selectedPresetId")).toBe(custom.id);
  });

  it("selectedPresetId из пропсов имеет приоритет над сохранённым", () => {
    setSelectedPresetId(STANDARD_PRESET_ID);
    const custom = createPreset("Проп", [{ id: "commander", position: "e1" }]);
    savePresets([getStandardArmy(), custom]);
    const onHotseat = vi.fn();
    const el = mountMenu({ onHotseat, selectedPresetId: custom.id });
    act(() => el.querySelector<HTMLButtonElement>('[data-tutorial-target="menu-hotseat"]')!.click());
    const play = [...el.querySelectorAll<HTMLButtonElement>(".preset-picker-actions .primary")][0]!;
    act(() => play.click());
    expect(onHotseat).toHaveBeenCalled();
    expect(window.localStorage.getItem("selectedPresetId")).toBe(custom.id);
  });

  it("onSelectPreset вызывается при выборе колоды", () => {
    const custom = createPreset("ПП", [{ id: "commander", position: "e1" }]);
    savePresets([getStandardArmy(), custom]);
    const onSelectPreset = vi.fn();
    const el = mountMenu({ onSelectPreset });
    act(() => el.querySelector<HTMLButtonElement>('[data-tutorial-target="menu-online"]')!.click());
    act(() =>
      el
        .querySelector<HTMLButtonElement>(`[data-testid="preset-picker-card"][data-preset-id="${custom.id}"]`)!
        .click(),
    );
    expect(onSelectPreset).toHaveBeenCalledWith(custom.id);
  });
});
