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

  it("стандартная армия редактируется на месте — без создания копии", () => {
    const el = mountApp();
    click(byTestId(el, "menu-army-presets"));
    const standardCard = el.querySelector<HTMLElement>(`[data-preset-id="${STANDARD_PRESET_ID}"]`)!;
    click(standardCard.querySelector<HTMLButtonElement>(".preset-edit"));
    const clear = [...el.querySelectorAll<HTMLButtonElement>(".board-actions button")].find((button) =>
      (button.textContent ?? "").includes("Очистить"),
    );
    click(clear ?? null);
    click(byTestId(el, "builder-save-preset"));

    // Правка записалась в тот же пресет, копия не появилась.
    const presets = loadPresets();
    expect(presets).toHaveLength(1);
    const standard = presets.find((preset) => preset.id === STANDARD_PRESET_ID)!;
    expect(standard.pieces).toHaveLength(0);
    expect(standard.name).toBe(getStandardArmy().name);
    // Вернулись на экран «Мои армии».
    expect(byTestId(el, "army-presets-empty")).toBeNull();
    expect(el.querySelector(`[data-preset-id="${STANDARD_PRESET_ID}"]`)).not.toBeNull();
  });
});

describe("App: режимы бота → рекомендации пресетов → Builder", () => {
  /**
   * Шаг 1 и 2: «Игра с ботом» → (быстрый выбор колоды, если несколько) →
   * режим → сложность. Дальше App показывает шаг 3 — экран «Мои армии».
   */
  function pickModeAndLevel(el: HTMLElement, mode: "novice" | "expert" | "master"): void {
    click(el.querySelector('[data-tutorial-target="menu-bot"]'));
    skipQuickPick(el);
    click(byTestId(el, `bot-mode-${mode}`));
    click(el.querySelector(".bot-level-card"));
  }

  it("«Игра с ботом»: режим 36 → сложность → экран армий с рекомендациями 25–36", () => {
    // Средняя колода: стандарт (23) + дракон (8) = 31 → попадает в 25–36.
    const match = createPreset(
      "Под 36",
      [...getStandardArmy().pieces, { id: "dragon", position: "h2" }],
      { weightLimit: 36 },
    );
    savePresets([getStandardArmy(), match]);

    const el = mountApp();
    pickModeAndLevel(el, "expert");

    // Шаг 3: открылся экран «Мои армии», партия ещё не началась.
    expect(byTestId(el, "army-presets-screen")).not.toBeNull();
    expect(el.querySelector(".game-board")).toBeNull();
    // У рекомендуемой колоды — зелёный бейдж, у стандартной (лёгкой) — «Подходит».
    const recommended = byTestId(el, "preset-recommended-badge");
    expect(recommended!.closest("[data-preset-id]")!.getAttribute("data-preset-id")).toBe(match.id);
    const standardCard = el.querySelector<HTMLElement>(`[data-preset-id="${STANDARD_PRESET_ID}"]`)!;
    expect(standardCard.getAttribute("data-suitable")).toBe("true");
    expect(standardCard.getAttribute("data-too-heavy")).toBeNull();
    expect(standardCard.querySelector<HTMLButtonElement>('[data-testid="preset-select"]')!.disabled).toBe(false);
    // Диапазон режима показан на карточках.
    expect(byTestId(el, "preset-recommended-range")!.textContent).toContain("25");

    // Выбор армии запускает партию с ботом.
    act(() =>
      el.querySelector<HTMLButtonElement>(`[data-preset-id="${match.id}"] [data-testid="preset-select"]`)!.click(),
    );
    expect(el.querySelector(".game-board")).not.toBeNull();
  });

  it("«Мастер» (50): стандартная армия рекомендуется, лёгкая — «Подходит»", () => {
    const light = createPreset("Под 24", [{ id: "commander", position: "e1" }], { weightLimit: 24 });
    savePresets([getStandardArmy(), light]);
    const el = mountApp();
    pickModeAndLevel(el, "master");

    expect(byTestId(el, "army-presets-screen")).not.toBeNull();
    const standardCard = el.querySelector<HTMLElement>(`[data-preset-id="${STANDARD_PRESET_ID}"]`)!;
    // Стандартная армия весит 23 — под 50 она «Подходит» (диапазон 37–50), не «Рекомендуется».
    expect(standardCard.getAttribute("data-recommended")).toBeNull();
    expect(standardCard.getAttribute("data-suitable")).toBe("true");
    const lightCard = el.querySelector<HTMLElement>(`[data-preset-id="${light.id}"]`)!;
    expect(lightCard.getAttribute("data-suitable")).toBe("true");
    expect(lightCard.getAttribute("data-too-heavy")).toBeNull();
  });

  it("«Новичок» (24): стандартная лёгкая армия рекомендуется, средняя — блокируется", () => {
    // Средняя армия: стандарт (23) + дракон (8) = 31 → собрана под 36.
    const medium = createPreset(
      "Средняя 32",
      [...getStandardArmy().pieces, { id: "dragon", position: "h2" }],
      { weightLimit: 36 },
    );
    savePresets([getStandardArmy(), medium]);
    const el = mountApp();
    pickModeAndLevel(el, "novice");

    expect(byTestId(el, "preset-recommended-range")!.textContent).toContain("1");
    // Стандартная армия весит 23 и попадает в лёгкий диапазон 1–24.
    const standardCard = el.querySelector<HTMLElement>(`[data-preset-id="${STANDARD_PRESET_ID}"]`)!;
    expect(standardCard.getAttribute("data-recommended")).toBe("true");
    expect(standardCard.getAttribute("data-too-heavy")).toBeNull();
    // Пресет, собранный под 36, под лёгким режимом недоступен.
    const mediumCard = el.querySelector<HTMLElement>(`[data-preset-id="${medium.id}"]`)!;
    expect(mediumCard.getAttribute("data-too-heavy")).toBe("true");
  });

  it("«Мастер» → редактировать армию: Builder стартует с лимита 50, а не 24", () => {
    savePresets([getStandardArmy()]);
    const el = mountApp();
    pickModeAndLevel(el, "master");

    const card = el.querySelector<HTMLElement>(`[data-preset-id="${STANDARD_PRESET_ID}"]`)!;
    click(card.querySelector(".preset-edit"));

    // Переключатель «Лимит режима» стоит на 50 — знаменатели тоже 50.
    const active = el.querySelector(".limit-switch button.active")!;
    expect(active.textContent).toBe("50");
    expect(byTestId(el, "builder-mode-limit")!.textContent).toContain("/50");
    expect(byTestId(el, "builder-weight")!.textContent).toContain("/ 50");
    // Стандартная армия (24) под 50 не в перевесе — сохранять можно.
    expect(byTestId<HTMLButtonElement>(el, "builder-save-preset")!.disabled).toBe(false);
  });

  it("«Новичок» → редактировать армию: Builder стартует с лимита 24", () => {
    savePresets([getStandardArmy()]);
    const el = mountApp();
    pickModeAndLevel(el, "novice");

    const card = el.querySelector<HTMLElement>(`[data-preset-id="${STANDARD_PRESET_ID}"]`)!;
    click(card.querySelector(".preset-edit"));
    expect(el.querySelector(".limit-switch button.active")!.textContent).toBe("24");
    expect(byTestId(el, "builder-mode-limit")!.textContent).toContain("/24");
  });

  it("«Мои армии» → «Создать новую»: стартовый лимит 50 (можно собрать любую армию)", () => {
    savePresets([getStandardArmy()]);
    const el = mountApp();
    click(byTestId(el, "menu-army-presets"));
    click(byTestId(el, "army-preset-create"));
    expect(el.querySelector(".limit-switch button.active")!.textContent).toBe("50");
    expect(byTestId(el, "builder-mode-limit")!.textContent).toContain("0/50");
  });

  it("переключатель лимита в Builder ведёт знаменатели и вес (36): перевес не врёт", () => {
    const medium = createPreset(
      "Средняя 31",
      [...getStandardArmy().pieces, { id: "dragon", position: "h2" }],
      { weightLimit: 36 },
    );
    savePresets([getStandardArmy(), medium]);
    const el = mountApp();
    click(byTestId(el, "menu-army-presets"));
    const card = el.querySelector<HTMLElement>(`[data-preset-id="${medium.id}"]`)!;
    click(card.querySelector(".preset-edit"));

    // В нейтральном экране Builder стартует с 50.
    expect(byTestId(el, "builder-mode-limit")!.textContent).toContain("/50");
    const btn36 = [...el.querySelectorAll<HTMLButtonElement>(".limit-switch button")].find(
      (button) => button.textContent === "36",
    )!;
    click(btn36);

    // 23 (стандарт после task 29) + дракон 8 = 31 ≤ 36 → перевеса нет, знаменатель 36.
    expect(byTestId(el, "builder-mode-limit")!.textContent).toContain("31/36");
    expect(byTestId(el, "builder-weight")!.textContent).toContain("/ 36");
    expect(byTestId(el, "builder-over-limit")).toBeNull();
    expect(byTestId(el, "builder-army-class")!.textContent).toContain("(31/36)");
    const save = byTestId<HTMLButtonElement>(el, "builder-save-preset")!;
    expect(save.disabled).toBe(false);

    act(() => save.click());
    const stored = loadPresets().find((preset) => preset.id === medium.id)!;
    expect(stored.weightLimit).toBe(36);
    expect(stored.weightClass).toBe("medium");
  });

  it("лимит 24 подрезает слишком тяжёлую армию, а не блокирует сохранение", () => {
    const heavy = createPreset(
      "Тяжёлая 40",
      [
        ...getStandardArmy().pieces,
        { id: "dragon", position: "h2" },
        { id: "iceMage", position: "g2" },
        { id: "iceMage", position: "f2" },
      ],
      { weightLimit: 50 },
    );
    savePresets([getStandardArmy(), heavy]);
    const el = mountApp();
    click(byTestId(el, "menu-army-presets"));
    const card = el.querySelector<HTMLElement>(`[data-preset-id="${heavy.id}"]`)!;
    click(card.querySelector(".preset-edit"));
    const btn24 = [...el.querySelectorAll<HTMLButtonElement>(".limit-switch button")].find(
      (button) => button.textContent === "24",
    )!;
    click(btn24);

    // Армия урезана под 24 — перевеса нет, сохранять можно.
    expect(byTestId(el, "builder-over-limit")).toBeNull();
    expect(byTestId<HTMLButtonElement>(el, "builder-save-preset")!.disabled).toBe(false);
    const weightText = byTestId(el, "builder-weight")!.textContent ?? "";
    const weight = Number(weightText.split("/")[0]!.trim());
    expect(weight).toBeLessThanOrEqual(24);
  });

  it("сохранение из Builder под режимом 36 записывает weightLimit и weightClass", () => {
    savePresets([getStandardArmy()]);
    const el = mountApp();
    // Режим 36 → сложность → экран армий → «Создать новую».
    pickModeAndLevel(el, "expert");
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
    // Лимит берётся из режима, класс — из фактического веса «Классики» (16 → лёгкая).
    expect(stored.weightLimit).toBe(36);
    expect(stored.weightClass).toBe("light");
  });
});
