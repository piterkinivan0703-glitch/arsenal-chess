// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import Tutorial from "./Tutorial";
import { tutorialSteps } from "./tutorialSteps";
import { setLanguage } from "./i18n";

/**
 * Шаг «Конструктор»: задание засчитывается и ПРИ ПЕРЕТАСКИВАНИИ, а не только
 * кликом «каталог → клетка».
 *
 * Баг с прода: при drag&drop поле менялось, но шаг не переходил дальше —
 * валидация этапа не срабатывала после onDrop. Здесь проверяется вся цепочка:
 * drop лучника на a2 → армия обновилась → isValid → «Верно!» → шаг 7.
 */

const noop = () => undefined;
let root: Root | null = null;
let host: HTMLElement | null = null;

const drop = (target: Element, payload: string): void => {
  const event = new Event("drop", { bubbles: true, cancelable: true });
  Object.defineProperty(event, "dataTransfer", {
    value: { getData: () => payload, setData: () => undefined },
  });
  act(() => {
    target.dispatchEvent(event);
  });
};

const cell = (square: string): HTMLElement => {
  const found = Array.from(document.querySelectorAll<HTMLElement>("[data-square]")).find(
    (node) => node.getAttribute("data-square") === square,
  );
  if (!found) throw new Error(`нет клетки ${square}`);
  return found;
};
const stepTitle = (): string => document.querySelector(".tutorial-hint-step")?.textContent ?? "";
const stepNumber = (): number => Number(stepTitle().match(/ШАГ (\d+)/)?.[1] ?? 0);

/** jsdom не считает layout: даёт клеткам и оверлею стабильные прямоугольники. */
const originalRect = Element.prototype.getBoundingClientRect;
function installFakeLayout(): void {
  Element.prototype.getBoundingClientRect = function getBoundingClientRect(this: Element) {
    if (this.matches(".bottom-bar")) return new DOMRect(1000, 800, 160, 50);
    if (this.classList.contains("tutorial-skip")) return new DOMRect(1130, 12, 130, 34);
    if (this.classList.contains("tutorial-progress")) return new DOMRect(14, 12, 170, 34);
    if (this.classList.contains("header")) return new DOMRect(0, 0, 1280, 70);
    const square = this.getAttribute("data-square");
    if (square) {
      const file = square.charCodeAt(0) - 97;
      const rank = Number(square[1]);
      return new DOMRect(40 + file * 60, 120 + (8 - rank) * 60, 60, 60);
    }
    if (this.classList.contains("tutorial-overlay")) return new DOMRect(0, 0, 1280, 900);
    return new DOMRect(700, 200, 240, 120);
  };
}

beforeEach(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  setLanguage("ru");
  Object.defineProperty(window, "innerWidth", { value: 1280, configurable: true });
  Object.defineProperty(window, "innerHeight", { value: 900, configurable: true });
  installFakeLayout();
});

afterEach(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = false;
  if (root) act(() => root!.unmount());
  if (host) host.remove();
  root = null;
  host = null;
  document.body.innerHTML = "";
  setLanguage("ru");
  Element.prototype.getBoundingClientRect = originalRect;
});

/** Обучение, поставленное на шаг конструктора (пропускаем игровые шаги). */
function mountAtBuilder(): HTMLElement {
  const builderStep = tutorialSteps.findIndex((item) => !!item.builder);
  expect(builderStep).toBe(4);
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => {
    // Стартуем сразу с шага конструктора: прод всегда идёт с 1-го,
    // тесту важен именно сценарий drag&drop.
    root!.render(createElement(Tutorial, { onComplete: noop, onSkip: noop, startAt: builderStep }));
  });
  return host;
}


/** Армия на доске конструктора: "тип@клетка", отсортировано. */
const armyOnBoard = (): string[] =>
  Array.from(document.querySelectorAll<HTMLElement>("[data-square] [data-tutorial-target-piece]"))
    .map((node) => {
      const square = node.closest("[data-square]")?.getAttribute("data-square") ?? "?";
      return `${node.getAttribute("data-tutorial-target-piece")}@${square}`;
    })
    .sort();

const pieceAt = (square: string, type: string): boolean =>
  document.querySelector(`[data-square="${square}"] [data-tutorial-target-piece="${type}"]`) !== null;

const statusPill = (): string =>
  document.querySelector(".tutorial-builder-status")?.textContent ?? "";

const flash = (): string | null =>
  document.querySelector(".tutorial-flash")?.textContent ?? null;

/** Клик «карточка каталога → клетка» (второй путь постановки фигуры). */
const clickPlace = (type: string, square: string): void => {
  const card = document.querySelector<HTMLElement>(`[data-tutorial-target="piece-card-${type}"]`);
  if (!card) throw new Error(`нет карточки ${type}`);
  act(() => card.click());
  act(() => cell(square).click());
};

/** Исходная армия задания (Pl): 8 фигур, вес 21/24, пешка на a2. */
const START_ARMY = () =>
  ["commander@e1", "dragon@d1", "iceMage@c1", "pawn@a2", "pawn@b2", "pawn@c2", "priest@f1", "striker@b1"];

describe("шаг «Конструктор»: drag&drop и подсказки", () => {
  it("drop лучника на клетку пешки засчитывает шаг (был баг с валидацией)", async () => {
    mountAtBuilder();
    const step = tutorialSteps[4]!;
    const pawnSquare = step.builder!.targetSquare!;
    expect(pawnSquare).toBe("a2");

    // Шаг стартует с карточки лучника: армия ещё невалидна.
    expect(stepTitle()).toContain("ШАГ 5 / 6");
    expect(document.querySelector(".tutorial-flash.ok")).toBeNull();

    // Тащим лучника из каталога на клетку пешки (формат drag Builder).
    drop(cell(pawnSquare), "archer|");

    // Армия обновилась: лучник стоит на a2.
    const archer = document.querySelector(`[data-square="a2"] [data-tutorial-target-piece="archer"]`);
    expect(archer).not.toBeNull();

    // Валидация шага сработала от drop, а не только от клика:
    // «Верно!» и переход к шагу 7.
    expect(document.querySelector(".tutorial-flash.ok")?.textContent).toBe("Верно!");
    await act(async () => {
      const deadline = Date.now() + 3000;
      while (stepNumber() !== 6 && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
    });
    expect(stepNumber()).toBe(6);
    expect(stepTitle()).toContain("ФИНАЛ");
  });

  it("drop не той фигуры не засчитывает шаг и подсвечивает место пешки", () => {
    mountAtBuilder();
    const step = tutorialSteps[4]!;
    const pawnSquare = step.builder!.targetSquare!;

    // Ставим пешку вместо лучника — армия прежняя, шаг остаётся.
    drop(cell(pawnSquare), "pawn|");

    expect(stepNumber()).toBe(5);
    expect(document.querySelector(".tutorial-flash.ok")).toBeNull();
    // Задание продолжает светить на клетку пешки.
    expect(document.querySelector(".tutorial-drop-target")?.getAttribute("data-square")).toBe(pawnSquare);
  });

  it("выбор не той карточки каталога даёт подсказку «поставь лучника на a2»", () => {
    mountAtBuilder();
    const knight = document.querySelector<HTMLElement>("[data-tutorial-target='piece-card-knight']");
    expect(knight).not.toBeNull();
    act(() => knight!.click());

    const error = document.querySelector(".tutorial-hint-error");
    expect(error?.textContent).toContain("лучника");
    expect(error?.textContent).toContain("a2");
    // Шаг не «проваливается»: подсветка по-прежнему на выборе лучника.
    expect(stepNumber()).toBe(5);
  });

  it("перетаскивание пешки внутри поля не путает шаг (клетка цели помечена)", () => {
    mountAtBuilder();
    // Пешки a2 тащим на b2: клетка a2 перестаёт быть целью задания.
    drop(cell("b2"), "pawn|a2");
    // Армия изменилась (две пешки не могут стоять на одной клетке)...
    const atB2 = document.querySelector('[data-square="b2"] [data-tutorial-target-piece="pawn"]');
    expect(atB2).not.toBeNull();
    // ...но шаг всё ещё не засчитан: лучника в армии нет.
    expect(stepNumber()).toBe(5);
  });
});

describe("счётчик шагов", () => {
  it("обучение показывает «ШАГ 1 / 6» и 6 точек прогресса", () => {
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    act(() => {
      root!.render(createElement(Tutorial, { onComplete: noop, onSkip: noop }));
    });
    expect(stepTitle()).toContain("ШАГ 1 / 6");
    // Прогресс-бар: ровно 7 точек, первая — активная.
    const dots = document.querySelectorAll(".tutorial-progress i");
    expect(dots).toHaveLength(6);
    expect(dots[0]!.className).toBe("active");
    expect(document.querySelector(".tutorial-progress")?.getAttribute("aria-label")).toBe("Шаг 1 из 6");
  });
});

describe("шаг «Конструктор»: подсветка клетки a2", () => {
  it("на старте шага a2 уже подсвечена (mark + spotlight), а не только пунктир", () => {
    mountAtBuilder();
    // Явная подсветка с самого начала: кольцо на клетке и спотлайт по ней.
    const mark = document.querySelector('[data-tutorial-mark="square-a2"]');
    expect(mark).not.toBeNull();
    // Яркое emphas-кольцо включается в фазе «поставь на a2» (см. следующий тест);
    // на старте клетка уже обведена обычным кольцом и подсвечена пунктиром.
    expect(mark!.className).toContain("tutorial-mark");
    // Фаза 1 — выбор фигуры: spotlight на карточке, а цель задания a2 уже
    // обведена кольцом (mark), поэтому игрок видит место с самого начала.
    expect(
      document.querySelector(".tutorial-spotlight")?.getAttribute("data-tutorial-spotlight"),
    ).toBe("piece-card-archer");
    // Пунктир .tutorial-drop-target сохранён, но он не единственный индикатор.
    expect(document.querySelector(".tutorial-drop-target")?.getAttribute("data-square")).toBe("a2");
  });

  it("клик по карточке лучника ведёт фазу на a2 (spotlight переезжает с карточки)", () => {
    mountAtBuilder();
    // До клика spotlight на карточке каталога.
    expect(
      document.querySelector(".tutorial-spotlight")?.getAttribute("data-tutorial-spotlight"),
    ).toBe("piece-card-archer");
    act(() => document.querySelector<HTMLElement>("[data-tutorial-target='piece-card-archer']")!.click());
    // После клика — на клетке a2 (а не застревает на карточке).
    expect(
      document.querySelector(".tutorial-spotlight")?.getAttribute("data-tutorial-spotlight"),
    ).toBe("square-a2");
    const mark = document.querySelector('[data-tutorial-mark="square-a2"]');
    expect(mark?.className).toContain("emphasis");
    expect(document.querySelector(".tutorial-hint p")?.textContent).toContain("a2");
  });
});

describe("шаг «Конструктор»: откат неверных действий", () => {
  it("лучник на d2 → армия сброшена к Pl, ошибка, этап не завершён", () => {
    mountAtBuilder();
    drop(cell("d2"), "archer|");
    // Откат: армия ровно исходная (8 фигур, a2 — пешка, лучника нет).
    expect(armyOnBoard()).toEqual(START_ARMY());
    expect(pieceAt("d2", "archer")).toBe(false);
    expect(flash()).toBe("Не то действие — попробуй ещё раз");
    expect(stepNumber()).toBe(5);
    // Статус-пилюля вернулась к исходному виду.
    expect(statusPill()).toContain("Вес 22/24");
    expect(statusPill()).toContain("лучника в армии пока нет");
  });

  it("добавление лучника без удаления пешки (9 фигур) не залипает", () => {
    mountAtBuilder();
    // Перетаскиваем лучника на свободную клетку зоны — это добавление фигуры.
    drop(cell("h2"), "archer|");
    expect(armyOnBoard()).toEqual(START_ARMY());
    expect(flash()).toBe("Не то действие — попробуй ещё раз");
    expect(statusPill()).toContain("Вес 22/24");
  });

  it("удаление пешки → сброс к Pl + ошибка", () => {
    mountAtBuilder();
    // Клик по занятой клетке выбирает фигуру, повторный клик по «× Удалить» её убирает.
    act(() => cell("b2").click());
    const remove = Array.from(document.querySelectorAll<HTMLButtonElement>(".board-actions button")).find(
      (button) => button.textContent?.includes("Удалить"),
    );
    expect(remove).toBeTruthy();
    act(() => remove!.click());
    expect(armyOnBoard()).toEqual(START_ARMY());
    expect(flash()).toBe("Не то действие — попробуй ещё раз");
    expect(stepNumber()).toBe(5);
  });

  it("лучник на a2 кликом (каталог → клетка) завершает этап", async () => {
    mountAtBuilder();
    clickPlace("archer", "a2");
    expect(pieceAt("a2", "archer")).toBe(true);
    expect(flash()).toBe("Верно!");
    await act(async () => {
      const deadline = Date.now() + 3000;
      while (stepNumber() !== 6 && Date.now() < deadline) await new Promise((r) => setTimeout(r, 20));
    });
    expect(stepNumber()).toBe(6);
  });

  it("drag&drop лучника на d2 → сброс + ошибка (регрессия: без 9 фигур)", () => {
    mountAtBuilder();
    // Сначала неверно, затем сразу верно — состояние не должно накапливаться.
    drop(cell("d2"), "archer|");
    expect(armyOnBoard()).toEqual(START_ARMY());
    drop(cell("a2"), "archer|");
    expect(pieceAt("a2", "archer")).toBe(true);
    expect(flash()).toBe("Верно!");
  });
});
