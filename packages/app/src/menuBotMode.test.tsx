// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Menu, { BOT_MODES, BOT_MODE_ORDER } from "./Menu";
import { WEIGHT_LIMITS, type WeightLimit } from "./armyPresetsStore";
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

  it("названия режимов локализованы (Новичок/Опытный/Мастер)", () => {
    const el = mountMenu();
    act(() => el.querySelector<HTMLButtonElement>('[data-tutorial-target="menu-bot"]')!.click());
    expect(text(card(el, "bot-mode-novice")!)).toContain("Новичок");
    expect(text(card(el, "bot-mode-expert")!)).toContain("Опытный");
    expect(text(card(el, "bot-mode-master")!)).toContain("Мастер");
    // Подписи лимита: 24 / 36 / 50.
    expect(text(el)).toContain("Лимит 24");
    expect(text(el)).toContain("Лимит 36");
    expect(text(el)).toContain("Лимит 50");
    // «Любителя» (30) больше нет.
    expect(text(el)).not.toContain("Любитель");
  });

  it("«Опытный» → выбор сложности → onBotMode получает лимит 36", () => {
    const onBotMode = vi.fn();
    const onBotGame = vi.fn();
    const el = mountMenu({ onBotMode, onBotGame });
    act(() => el.querySelector<HTMLButtonElement>('[data-tutorial-target="menu-bot"]')!.click());
    act(() => card(el, "bot-mode-expert")!.click());
    // Открылась модалка сложности бота.
    expect(el.querySelector(".bot-modal")).not.toBeNull();
    expect(el.querySelector('[data-testid="bot-mode-modal"]')).toBeNull();
    // Выбираем сложность.
    act(() => el.querySelector<HTMLButtonElement>(".bot-level-card")!.click());
    expect(onBotMode).toHaveBeenCalledTimes(1);
    const [level, limit] = onBotMode.mock.calls[0] as [string, WeightLimit];
    expect(typeof level).toBe("string");
    expect(limit).toBe(36);
    expect(onBotGame).toHaveBeenCalledWith(level);
  });

  it.each([
    ["novice", 24],
    ["expert", 36],
    ["master", 50],
  ])("режим %s передаёт лимит %i", (mode, limit) => {
    const onBotMode = vi.fn();
    const el = mountMenu({ onBotMode });
    act(() => el.querySelector<HTMLButtonElement>('[data-tutorial-target="menu-bot"]')!.click());
    act(() => card(el, `bot-mode-${mode}`)!.click());
    act(() => el.querySelector<HTMLButtonElement>(".bot-level-card")!.click());
    expect(onBotMode.mock.calls[0]?.[1]).toBe(limit);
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

  it("без onBotMode старый onBotGame всё равно вызывается", () => {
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
    expect(text(el)).toContain("Novice");
    expect(text(el)).toContain("Expert");
    expect(text(el)).toContain("Master");
    expect(text(el)).toContain("Limit 24");
    expect(text(el)).toContain("Limit 36");
    expect(text(el)).toContain("Limit 50");
    expect(text(el)).not.toContain("Amateur");
    expect(text(el)).not.toContain("Любитель");
  });

  it("карточка режима показывает подсказку о лимите веса", () => {
    const el = mountMenu();
    act(() => el.querySelector<HTMLButtonElement>('[data-tutorial-target="menu-bot"]')!.click());
    const badge = card(el, "bot-mode-expert")!.querySelector(".bot-mode-limit")!;
    expect(badge.getAttribute("aria-label")).toContain("Вес армии до 36");
    expect(badge.textContent).toContain("Лимит 36");
  });

  it("модалка режимов доступна по клавиатуре (кнопки, не div)", () => {
    const el = mountMenu();
    act(() => el.querySelector<HTMLButtonElement>('[data-tutorial-target="menu-bot"]')!.click());
    for (const mode of BOT_MODE_ORDER) {
      expect(card(el, `bot-mode-${mode}`)!.tagName).toBe("BUTTON");
    }
  });
});
