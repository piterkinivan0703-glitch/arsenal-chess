// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import Collection from "./Collection";
import {
  COSMETIC_ITEMS,
  createAccount,
  isFreeItem,
} from "@arsenal/cosmetics";
import type { CosmeticAccount, CosmeticItem, CosmeticType } from "@arsenal/cosmetics";
import { setLanguage } from "./i18n";

/**
 * Task 34: новые предметы кастомизации в «Коллекции».
 *
 * Доски (поляна/замок/море/космос/сакура), наборы фигур (фэнтези/роботы/
 * нежить/стража/ниндзя/пираты/животные) и бесплатные цветовые темы:
 * вкладка, карточки, цены, бейдж «Бесплатно» и отсутствие покупки для тем.
 */

let root: Root | null = null;
let host: HTMLElement | null = null;
const noop = () => undefined;

function mountCollection(account: CosmeticAccount, onBuy: (item: CosmeticItem) => void = noop): HTMLElement {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => {
    root!.render(
      createElement(Collection, {
        account,
        onBack: noop,
        onBuy,
        onEquip: noop,
        onUnequip: noop,
        onClaimDaily: noop,
      }),
    );
  });
  return host;
}

function tab(el: HTMLElement, label: string): HTMLElement {
  const button = [...el.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((entry) =>
    (entry.textContent ?? "").includes(label),
  );
  if (!button) throw new Error(`Нет вкладки «${label}»`);
  return button;
}

const card = (el: HTMLElement, id: string): HTMLElement | null =>
  el.querySelector<HTMLElement>(`[data-cosmetic-id="${id}"]`);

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

describe("Коллекция: новые доски", () => {
  it("пять новых досок показаны с ценами из ТЗ", () => {
    const el = mountCollection(createAccount("p_test", 1000));
    const expected: Array<[string, number]> = [
      ["board-forest", 75],
      ["board-castle", 100],
      ["board-ocean", 80],
      ["board-cosmos", 120],
      ["board-sakura", 90],
    ];
    for (const [id, price] of expected) {
      const item = card(el, id);
      expect(item, id).not.toBeNull();
      expect(item!.textContent).toContain(String(price));
      // Превью доски — сетка 4×4.
      expect(item!.querySelector(".board-preview")).not.toBeNull();
    }
  });
});

describe("Коллекция: новые наборы фигур", () => {
  it("семь наборов на вкладке «Фигуры» с превью глифов", () => {
    const el = mountCollection(createAccount("p_test", 1000));
    act(() => tab(el, "Фигуры").click());
    const ids = [
      "figures-fantasy",
      "figures-robots",
      "figures-undead",
      "figures-royal",
      "figures-ninja",
      "figures-pirates",
      "figures-animals",
    ];
    for (const id of ids) {
      const item = card(el, id);
      expect(item, id).not.toBeNull();
      expect(item!.querySelector(".figure-preview")).not.toBeNull();
    }
    expect(card(el, "figures-fantasy")!.textContent).toContain("200");
    expect(card(el, "figures-robots")!.textContent).toContain("250");
  });

  it("наборы фигур применяют палитру: глиф помечен data-skinned", () => {
    const el = mountCollection(createAccount("p_test", 1000));
    act(() => tab(el, "Фигуры").click());
    const glyph = card(el, "figures-ninja")!.querySelector("[data-skinned]");
    expect(glyph).not.toBeNull();
    expect(glyph!.getAttribute("data-skinned")).toBe("true");
    expect(glyph!.getAttribute("data-skin")).toBe("ninja");
  });
});

describe("Коллекция: бесплатные цветовые темы", () => {
  it("вкладка «Темы» показывает 5 бесплатных тем с бейджем", () => {
    const el = mountCollection(createAccount("p_test", 0));
    const themesTab = tab(el, "Темы");
    act(() => themesTab.click());
    const themes = COSMETIC_ITEMS.filter((item) => item.type === "color_theme");
    expect(themes).toHaveLength(5);
    for (const theme of themes) {
      const item = card(el, theme.id);
      expect(item, theme.id).not.toBeNull();
      expect(item!.textContent).toContain("Бесплатно");
      expect(item!.querySelector(".theme-preview")).not.toBeNull();
    }
  });

  it("бесплатную тему нельзя «купить» кнопкой: сразу «Экипировать», даже с 0 золота", () => {
    const el = mountCollection(createAccount("p_test", 0));
    act(() => tab(el, "Темы").click());
    const item = card(el, "theme-crimson")!;
    // Без золота карточка всё равно даёт «Экипировать», а не «Мало золота».
    expect(item.textContent).toContain("Экипировать");
    expect(item.textContent).not.toContain("Мало золота");
    const buyButtons = [...item.querySelectorAll("button")].filter((button) =>
      (button.textContent ?? "").includes("Купить"),
    );
    expect(buyButtons).toHaveLength(0);
  });

  it("экипировка бесплатной темы доступна сразу (owns без покупки)", () => {
    const account = createAccount("p_test", 0);
    expect(isFreeItem(COSMETIC_ITEMS.find((item) => item.id === "theme-mono")!)).toBe(true);
    // Аккаунт без покупок: вкладка показывает кнопку «Экипировать».
    const el = mountCollection(account);
    act(() => tab(el, "Темы").click());
    const item = card(el, "theme-mono")!;
    expect(item.textContent).toContain("Экипировать");
    // В owned темы нет — они бесплатны по каталогу.
    expect(account.owned).toHaveLength(0);
  });
});

describe("Коллекция: регрессия старых предметов", () => {
  it("старые доски и фигуры на месте со своими ценами", () => {
    const el = mountCollection(createAccount("p_test", 1000));
    expect(card(el, "board-graphite")!.textContent).toContain("50");
    expect(card(el, "board-neon")!.textContent).toContain("300");
    act(() => tab(el, "Фигуры").click());
    expect(card(el, "figures-classic")).not.toBeNull();
    expect(card(el, "figures-neon")!.textContent).toContain("200");
  });

  it("тип вкладки color_theme не ломает остальные вкладки", () => {
    const types: CosmeticType[] = [
      "board_skin",
      "figure_skin",
      "color_theme",
      "site_theme",
      "capture_effect",
      "emoji_pack",
    ];
    const el = mountCollection(createAccount("p_test", 1000));
    expect([...el.querySelectorAll('[role="tab"]')]).toHaveLength(types.length);
    act(() => tab(el, "Эффекты").click());
    expect(card(el, "effect-wave")).not.toBeNull();
    act(() => tab(el, "Эмодзи").click());
    expect(card(el, "emoji-gold")).not.toBeNull();
  });
});
