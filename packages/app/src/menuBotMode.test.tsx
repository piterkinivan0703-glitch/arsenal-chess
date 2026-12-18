// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BOT_LEVEL_ORDER } from "@arsenal/bot";
import Menu, { BOT_MODES, BOT_MODE_ORDER, weightRangeForMode } from "./Menu";
import {
  WEIGHT_LIMITS,
  createPreset,
  getStandardArmy,
  savePresets,
  type WeightLimit,
} from "./armyPresetsStore";
import { setLanguage } from "./i18n";

/**
 * Режимы игры с ботом: модалка с тремя лимитами веса (24/36/50),
 * передача лимита наружу вместе со сложностью, RU/EN.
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

const card = (el: ParentNode, id: string): HTMLButtonElement | null =>
  el.querySelector<HTMLButtonElement>(`[data-testid="${id}"]`);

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

describe("Menu: режимы игры с ботом", () => {
  it("«Игра с ботом» открывает модалку режимов", () => {
    const el = mountMenu();
    expect(el.querySelector('[data-testid="bot-mode-modal"]')).toBeNull();
    act(() => el.querySelector<HTMLButtonElement>('[data-tutorial-target="menu-bot"]')!.click());
    expect(el.querySelector('[data-testid="bot-mode-modal"]')).not.toBeNull();
  });

  it("показывает 3 режима с лимитами 24/36/50", () => {
    const el = mountMenu();
    act(() => el.querySelector<HTMLButtonElement>('[data-tutorial-target="menu-bot"]')!.click());
    const modes = [...el.querySelectorAll<HTMLElement>('[data-testid^="bot-mode-"]')].filter(
      (node) => node.getAttribute("data-testid") !== "bot-mode-modal",
    );
    expect(modes).toHaveLength(3);
    expect(modes.map((node) => Number(node.getAttribute("data-weight-limit")))).toEqual([24, 36, 50]);
  });

  it("три карточки веса у бота совпадают с хотситом", () => {
    const el=mountMenu();
    act(()=>el.querySelector<HTMLButtonElement>('[data-tutorial-target="menu-bot"]')!.click());
    const bot=[...el.querySelectorAll('.bot-mode-card')].map(x=>x.textContent);
    act(()=>el.querySelector<HTMLButtonElement>('[data-testid="weight-mode-cancel"]')!.click());
    act(()=>el.querySelector<HTMLButtonElement>('[data-tutorial-target="menu-hotseat"]')!.click());
    const hotseat=[...el.querySelectorAll('.bot-mode-card')].map(x=>x.textContent);
    expect(bot).toEqual(hotseat);
    expect(bot).toHaveLength(3);
  });

  it("BOT_MODES соответствует трём типам колод: 24 / 36 / 50", () => {
    expect(BOT_MODE_ORDER).toEqual(["novice", "expert", "master"]);
    expect(BOT_MODES.novice.limit).toBe(24);
    expect(BOT_MODES.expert.limit).toBe(36);
    expect(BOT_MODES.master.limit).toBe(50);
    expect([...WEIGHT_LIMITS]).toEqual([24, 36, 50]);
    // Режимов «Любитель» (30) и старого «Опытного» (40) больше нет.
    expect(Object.keys(BOT_MODES)).toHaveLength(3);
    expect((BOT_MODES as Record<string, unknown>).amateur).toBeUndefined();
  });

  it("названия режимов как в хотсите (Лёгкий/Средний/Тяжёлый)", () => {
    const el = mountMenu();
    act(() => el.querySelector<HTMLButtonElement>('[data-tutorial-target="menu-bot"]')!.click());
    expect(text(card(el, "bot-mode-novice")!)).toContain("Лёгкий");
    expect(text(card(el, "bot-mode-expert")!)).toContain("Средний");
    expect(text(card(el, "bot-mode-master")!)).toContain("Тяжёлый");
    // Подписи лимита: 24 / 36 / 50.
    expect(text(el)).toContain("Вес армии 0–24");
    expect(text(el)).toContain("Вес армии 25–36");
    expect(text(el)).toContain("Вес армии 37–50");
    // «Любителя» (30) больше нет.
    expect(text(el)).not.toContain("Любитель");
  });

  it("строгий порядок: первый экран после клика — режим, без выбора армии", () => {
    // Несколько пресетов не должны провоцировать быстрый выбор колоды.
    savePresets([
      getStandardArmy(),
      createPreset("Вторая", [{ id: "commander", position: "e1" }]),
    ]);
    const el = mountMenu({ onBotMode: vi.fn(), onBotGame: vi.fn() });
    act(() => el.querySelector<HTMLButtonElement>('[data-tutorial-target="menu-bot"]')!.click());
    // Шаг 1 — модалка режима; пикера колоды и модалки сложности нет.
    expect(el.querySelector('[data-testid="bot-mode-modal"]')).not.toBeNull();
    expect(el.querySelectorAll('[data-testid="preset-picker-card"]')).toHaveLength(0);
    expect(el.querySelector("[data-testid='bot-mode-modal'] .bot-level-card")).toBeNull();
    // Шаг 2 — модалка сложности; пикера колоды всё ещё нет.
    act(() => card(el, "bot-mode-novice")!.click());
    expect(el.querySelectorAll(".bot-level-card")).toHaveLength(5);
    expect(el.querySelectorAll('[data-testid="preset-picker-card"]')).toHaveLength(0);
  });

  it("порядок: режим → сложность → экран армий (партия не стартует)", () => {
    const onBotMode = vi.fn();
    const onBotGame = vi.fn();
    const onOpenPresetsAfterLevel = vi.fn();
    const el = mountMenu({ onBotMode, onBotGame, onOpenPresetsAfterLevel });
    act(() => el.querySelector<HTMLButtonElement>('[data-tutorial-target="menu-bot"]')!.click());
    // Шаг 1: модалка режима.
    expect(el.querySelector('[data-testid="bot-mode-modal"]')).not.toBeNull();
    act(() => card(el, "bot-mode-expert")!.click());
    // Шаг 2: модалка сложности (режима уже нет).
    expect(el.querySelector(".bot-modal")).not.toBeNull();
    expect(el.querySelector('[data-testid="bot-mode-modal"]')).toBeNull();
    expect(el.querySelectorAll(".bot-level-card")).toHaveLength(BOT_LEVEL_ORDER.length);
    // Шаг 3: сложность выбрана → открывается выбор армии, игра не начинается.
    act(() => el.querySelector<HTMLButtonElement>(".bot-level-card")!.click());
    expect(onBotMode).toHaveBeenCalledTimes(1);
    const [level, limit, range] = onBotMode.mock.calls[0] as [string, WeightLimit, { min: number; max: number }];
    expect(level).toBe(BOT_LEVEL_ORDER[0]);
    expect(limit).toBe(36);
    expect(range).toEqual({ min: 25, max: 36 });
    expect(onOpenPresetsAfterLevel).toHaveBeenCalledWith(36);
    expect(onBotGame).not.toHaveBeenCalled();
    // Модалки закрыты — дальше пользователь видит «Мои армии».
    expect(el.querySelector(".bot-modal")).toBeNull();
    expect(el.querySelector('[data-testid="bot-mode-modal"]')).toBeNull();
  });

  it.each([
    ["novice", 24, { min: 1, max: 24 }],
    ["expert", 36, { min: 25, max: 36 }],
    ["master", 50, { min: 37, max: 50 }],
  ])("режим %s передаёт лимит %i и диапазон веса", (mode, limit, range) => {
    const onBotMode = vi.fn();
    const el = mountMenu({ onBotMode });
    act(() => el.querySelector<HTMLButtonElement>('[data-tutorial-target="menu-bot"]')!.click());
    act(() => card(el, `bot-mode-${mode}`)!.click());
    act(() => el.querySelector<HTMLButtonElement>(".bot-level-card")!.click());
    expect(onBotMode.mock.calls[0]?.[1]).toBe(limit);
    expect(onBotMode.mock.calls[0]?.[2]).toEqual(range);
  });

  it("weightRangeForMode: 24 → 1–24, 36 → 25–36, 50 → 37–50", () => {
    expect(weightRangeForMode("novice")).toEqual({ min: 1, max: 24 });
    expect(weightRangeForMode("expert")).toEqual({ min: 25, max: 36 });
    expect(weightRangeForMode("master")).toEqual({ min: 37, max: 50 });
    // Класс режима совпадает с классом армии.
    expect(BOT_MODES.novice.weightClass).toBe("light");
    expect(BOT_MODES.expert.weightClass).toBe("medium");
    expect(BOT_MODES.master.weightClass).toBe("heavy");
  });

  it("карточка режима показывает класс и диапазон армии", () => {
    const el = mountMenu();
    act(() => el.querySelector<HTMLButtonElement>('[data-tutorial-target="menu-bot"]')!.click());
    expect(text(card(el, "bot-mode-novice")!)).toContain("Вес армии 0–24");
    expect(text(card(el, "bot-mode-expert")!)).toContain("Вес армии 25–36");
    expect(text(card(el, "bot-mode-master")!)).toContain("Вес армии 37–50");
  });

  it("отмена модалки режимов закрывает её без запуска игры", () => {
    const onBotMode = vi.fn();
    const onBotGame = vi.fn();
    const el = mountMenu({ onBotMode, onBotGame });
    act(() => el.querySelector<HTMLButtonElement>('[data-tutorial-target="menu-bot"]')!.click());
    act(() => el.querySelector<HTMLButtonElement>('[data-testid="bot-mode-modal"] .cancel-turn')!.click());
    expect(el.querySelector('[data-testid="bot-mode-modal"]')).toBeNull();
    expect(onBotMode).not.toHaveBeenCalled();
    expect(onBotGame).not.toHaveBeenCalled();
  });

  it("без новых колбэков (только onBotGame) игра стартует сразу", () => {
    const onBotGame = vi.fn();
    const el = mountMenu({ onBotGame });
    act(() => el.querySelector<HTMLButtonElement>('[data-tutorial-target="menu-bot"]')!.click());
    act(() => card(el, "bot-mode-master")!.click());
    act(() => el.querySelector<HTMLButtonElement>(".bot-level-card")!.click());
    expect(onBotGame).toHaveBeenCalledTimes(1);
  });

  it("локализуется на английский", () => {
    setLanguage("en");
    const el = mountMenu();
    act(() => el.querySelector<HTMLButtonElement>('[data-tutorial-target="menu-bot"]')!.click());
    expect(text(el)).toContain("Bot game mode");
    expect(text(el)).toContain("Light");
    expect(text(el)).toContain("Medium");
    expect(text(el)).toContain("Heavy");
    expect(text(el)).toContain("Army weight 0–24");
    expect(text(el)).toContain("Army weight 25–36");
    expect(text(el)).toContain("Army weight 37–50");
    expect(text(el)).not.toContain("Amateur");
    expect(text(el)).not.toContain("Любитель");
  });

  it("карточка режима показывает подсказку о лимите веса", () => {
    const el = mountMenu();
    act(() => el.querySelector<HTMLButtonElement>('[data-tutorial-target="menu-bot"]')!.click());
    const badge = card(el, "bot-mode-expert")!.querySelector(".bot-mode-limit")!;
    expect(badge.textContent).toContain("36");
    expect(text(card(el, "bot-mode-expert")!)).toContain("Вес армии 25–36");
  });

  it("модалка режимов доступна по клавиатуре (кнопки, не div)", () => {
    const el = mountMenu();
    act(() => el.querySelector<HTMLButtonElement>('[data-tutorial-target="menu-bot"]')!.click());
    for (const mode of BOT_MODE_ORDER) {
      expect(card(el, `bot-mode-${mode}`)!.tagName).toBe("BUTTON");
    }
  });
});
