// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// initialAppState вычисляется при импорте App, поэтому флаг обучения ставим ДО него.
vi.hoisted(() => {
  window.localStorage.setItem("tutorialCompleted", "true");
});

import App from "./App";
import { STANDARD_PRESET_ID, createPreset, getStandardArmy, loadPresets, savePresets } from "./armyPresetsStore";
import { TUTORIAL_KEY } from "./storage";
import { setLanguage } from "./i18n";

/**
 * Сквозной сценарий в реальном App (регрессия «нельзя сохранить армию»):
 * меню → «Мои армии» → «Создать новую» → строитель → «Сохранить как новый»
 * → имя → возврат к «Моим армиям» с новым пресетом в списке.
 */

let root: Root | null = null;
let host: HTMLElement | null = null;

function mountApp(): HTMLElement {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => {
    root!.render(createElement(App));
  });
  return host;
}

const byTestId = <T extends HTMLElement>(el: ParentNode, id: string): T | null =>
  el.querySelector<T>(`[data-testid="${id}"]`);

function click(el: Element | null | undefined): void {
  expect(el).not.toBeNull();
  act(() => (el as HTMLElement).click());
}


/** Выход из партии в главное меню. */
function exitToMenu(el: HTMLElement): void {
  const exit = [...el.querySelectorAll<HTMLButtonElement>("button")].find((button) =>
    (button.textContent ?? "").includes("В меню"),
  );
  if (exit) act(() => exit.click());
}

/** Если открылся быстрый выбор колоды (несколько пресетов) — идём дальше. */
function skipQuickPick(el: HTMLElement): void {
  const playWithLast = [...el.querySelectorAll<HTMLButtonElement>(".preset-picker-actions .primary")][0];
  if (playWithLast) act(() => playWithLast.click());
}

function setInput(input: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  act(() => {
    setter.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

beforeEach(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  // Стартовое состояние уже «меню» (флаг выставлен до импорта App).
  window.localStorage.setItem(TUTORIAL_KEY, "true");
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

describe("App: сохранение пресета из Builder (сквозной сценарий)", () => {
  it("«Мои армии» → «Создать новую» → сохранить как новый → пресет в списке", () => {
    const el = mountApp();

    // Меню → «Мои армии»
    click(byTestId(el, "menu-army-presets"));
    expect(byTestId(el, "army-presets-screen")).not.toBeNull();

    // «Создать новую» → Builder с пустой доской и кнопками сохранения
    click(byTestId(el, "army-preset-create"));
    expect(byTestId(el, "builder-preset-bar")).not.toBeNull();
    expect(byTestId(el, "builder-save-new")).not.toBeNull();

    // Собираем армию: автозаполнение через кнопку пресета «Классика».
    const classic = [...el.querySelectorAll<HTMLButtonElement>(".preset-row button")].find((button) =>
      (button.textContent ?? "").includes("Классика"),
    );
    click(classic ?? null);

    // «Сохранить как новый» → модалка имени
    click(byTestId(el, "builder-save-new"));
    const nameInput = byTestId<HTMLInputElement>(el, "builder-new-preset-name");
    expect(nameInput).not.toBeNull();
    setInput(nameInput!, "Моя первая колода");
    click(byTestId(el, "builder-new-preset-confirm"));

    // Вернулись к «Моим армиям», пресет есть в списке и в localStorage.
    expect(byTestId(el, "army-presets-screen")).not.toBeNull();
    expect(el.textContent).toContain("Моя первая колода");
    const stored = loadPresets().find((preset) => preset.name === "Моя первая колода");
    expect(stored).toBeDefined();
    expect(stored!.pieces.length).toBeGreaterThan(0);
    expect(stored!.isDefault).toBe(false);
  });

  it("«Редактировать» существующий пресет → «Сохранить в пресет» обновляет его", () => {
    const el = mountApp();
    click(byTestId(el, "menu-army-presets"));

    // Сначала создаём пресет через UI.
    click(byTestId(el, "army-preset-create"));
    click(
      [...el.querySelectorAll<HTMLButtonElement>(".preset-row button")].find((b) =>
        (b.textContent ?? "").includes("Классика"),
      ) ?? null,
    );
    click(byTestId(el, "builder-save-new"));
    setInput(byTestId<HTMLInputElement>(el, "builder-new-preset-name")!, "Правка UI");
    click(byTestId(el, "builder-new-preset-confirm"));

    const created = loadPresets().find((preset) => preset.name === "Правка UI")!;
    expect(created).toBeDefined();

    // «Редактировать» → меняем состав (очистить) → «Сохранить в пресет».
    const card = el.querySelector<HTMLElement>(`[data-preset-id="${created.id}"]`)!;
    click(card.querySelector<HTMLButtonElement>(".preset-edit"));
    expect(byTestId(el, "builder-save-preset")).not.toBeNull();
    const clear = [...el.querySelectorAll<HTMLButtonElement>(".board-actions button")].find((button) =>
      (button.textContent ?? "").includes("Очистить"),
    );
    click(clear ?? null);
    click(byTestId(el, "builder-save-preset"));

    expect(byTestId(el, "army-presets-screen")).not.toBeNull();
    const updated = loadPresets().find((preset) => preset.id === created.id)!;
    expect(updated.pieces).toHaveLength(0);
    expect(updated.name).toBe("Правка UI");
  });

  it("сохранение не запускает партию: экран остаётся «Моими армиями»", () => {
    const el = mountApp();
    click(byTestId(el, "menu-army-presets"));
    click(byTestId(el, "army-preset-create"));
    click(byTestId(el, "builder-save-new"));
    setInput(byTestId<HTMLInputElement>(el, "builder-new-preset-name")!, "Без старта");
    click(byTestId(el, "builder-new-preset-confirm"));

    expect(byTestId(el, "army-presets-screen")).not.toBeNull();
    // Никакой доски/партии — мы в списке пресетов.
    expect(el.querySelector(".game-board")).toBeNull();
    expect(el.querySelector(".builder-layout")).toBeNull();
  });

  it("выход из Builder не теряет уже сохранённую армию", () => {
    const el = mountApp();
    click(byTestId(el, "menu-army-presets"));
    click(byTestId(el, "army-preset-create"));
    click(
      [...el.querySelectorAll<HTMLButtonElement>(".preset-row button")].find((b) =>
        (b.textContent ?? "").includes("Классика"),
      ) ?? null,
    );
    click(byTestId(el, "builder-save-new"));
    setInput(byTestId<HTMLInputElement>(el, "builder-new-preset-name")!, "Живучая");
    click(byTestId(el, "builder-new-preset-confirm"));

    // Уходим в меню и возвращаемся — пресет на месте.
    click(el.querySelector<HTMLButtonElement>(".screen-bar .text-button"));
    click(byTestId(el, "menu-army-presets"));
    expect(el.textContent).toContain("Живучая");
    expect(loadPresets().some((preset) => preset.name === "Живучая")).toBe(true);
  });

  it("стандартная армия не перезаписывается при сохранении её правок", () => {
    const el = mountApp();
    click(byTestId(el, "menu-army-presets"));
    const standardCard = el.querySelector<HTMLElement>(`[data-preset-id="${STANDARD_PRESET_ID}"]`)!;
    click(standardCard.querySelector<HTMLButtonElement>(".preset-edit"));
    const clear = [...el.querySelectorAll<HTMLButtonElement>(".board-actions button")].find((button) =>
      (button.textContent ?? "").includes("Очистить"),
    );
    click(clear ?? null);
    click(byTestId(el, "builder-save-preset"));

    const presets = loadPresets();
    expect(presets).toHaveLength(2);
    expect(presets.find((preset) => preset.id === STANDARD_PRESET_ID)!.pieces.length).toBe(12);
    const copy = presets.find((preset) => !preset.isDefault)!;
    expect(copy.name).toContain("копия");
    expect(copy.pieces).toHaveLength(0);
  });
});

describe("App: режимы бота → рекомендации пресетов → Builder", () => {
  it("«Игра с ботом» → «Опытный» (36) → пресеты под 36 рекомендуются, тяжёлые заблокированы", () => {
    // Колода под 36 и стандартная (50).
    const match = createPreset("Под 30", [
      { id: "commander", position: "e1" },
      { id: "pawn", position: "a1" },
      { id: "pawn", position: "b1" },
      { id: "archer", position: "g1" },
      { id: "knight", position: "b2" },
      { id: "shieldbearer", position: "c2" },
      { id: "priest", position: "d2" },
      { id: "striker", position: "f1" },
    ], { weightLimit: 36 });
    savePresets([getStandardArmy(), match]);

    const el = mountApp();
    // Меню → «Игра с ботом» → (быстрый выбор колоды) → режим «Опытный» (36).
    click(el.querySelector('[data-tutorial-target="menu-bot"]'));
    skipQuickPick(el);
    click(byTestId(el, "bot-mode-expert"));
    click(el.querySelector(".bot-level-card"));
    // Игра с ботом стартует с лимитом 36.
    expect(el.querySelector(".game-board")).not.toBeNull();

    // «Мои армии» из меню — рекомендации под текущий режим (36).
    exitToMenu(el);
    click(byTestId(el, "menu-army-presets"));

    const recommended = el.querySelectorAll('[data-testid="preset-recommended-badge"]');
    expect(recommended).toHaveLength(1);
    expect(recommended[0]!.closest("[data-preset-id]")!.getAttribute("data-preset-id")).toBe(match.id);

    const standardCard = el.querySelector<HTMLElement>(`[data-preset-id="${STANDARD_PRESET_ID}"]`)!;
    expect(standardCard.getAttribute("data-too-heavy")).toBe("true");
    expect(standardCard.querySelector<HTMLButtonElement>('[data-testid="preset-select"]')!.disabled).toBe(true);
  });

  it("режим «Мастер» (50): стандартная армия рекомендуется, лёгкая — нет", () => {
    const light = createPreset("Под 24", [{ id: "commander", position: "e1" }], { weightLimit: 24 });
    savePresets([getStandardArmy(), light]);
    const el = mountApp();
    click(el.querySelector('[data-tutorial-target="menu-bot"]'));
    skipQuickPick(el);
    click(byTestId(el, "bot-mode-master"));
    click(el.querySelector(".bot-level-card"));
    // После партии — снова «Мои армии».
    exitToMenu(el);
    click(byTestId(el, "menu-army-presets"));

    const standardCard = el.querySelector<HTMLElement>(`[data-preset-id="${STANDARD_PRESET_ID}"]`)!;
    expect(standardCard.getAttribute("data-recommended")).toBe("true");
    const lightCard = el.querySelector<HTMLElement>(`[data-preset-id="${light.id}"]`)!;
    expect(lightCard.getAttribute("data-recommended")).toBeNull();
    expect(lightCard.getAttribute("data-too-heavy")).toBeNull();
  });

  it("сохранение из Builder под режимом 36 записывает weightLimit=36", () => {
    savePresets([getStandardArmy()]);
    const el = mountApp();
    // Включаем режим 30/36 через меню «Игра с ботом» → «Опытный» → любая сложность.
    click(el.querySelector('[data-tutorial-target="menu-bot"]'));
    skipQuickPick(el);
    click(byTestId(el, "bot-mode-expert"));
    click(el.querySelector(".bot-level-card"));
    // Партия с ботом началась — выходим в меню (режим 30 остаётся в state).
    exitToMenu(el);
    // Создаём новую колоду и сохраняем.
    click(byTestId(el, "menu-army-presets"));
    click(byTestId(el, "army-preset-create"));
    const classic = [...el.querySelectorAll<HTMLButtonElement>(".preset-row button")].find((button) =>
      (button.textContent ?? "").includes("Классика"),
    );
    click(classic);
    click(byTestId(el, "builder-save-new"));
    const input = byTestId<HTMLInputElement>(el, "builder-new-preset-name")!;
    setInput(input, "Под режим 36");
    click(byTestId(el, "builder-new-preset-confirm"));

    const stored = loadPresets().find((preset) => preset.name === "Под режим 36")!;
    expect(stored).toBeDefined();
    expect(stored.weightLimit).toBe(36);
  });
});
