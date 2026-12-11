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

beforeEach(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  setLanguage("ru");
});

afterEach(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = false;
  if (root) act(() => root!.unmount());
  if (host) host.remove();
  root = null;
  host = null;
  document.body.innerHTML = "";
  setLanguage("ru");
});

/** Обучение, поставленное на шаг конструктора (пропускаем игровые шаги). */
function mountAtBuilder(): HTMLElement {
  const builderStep = tutorialSteps.findIndex((item) => !!item.builder);
  expect(builderStep).toBe(5);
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

describe("шаг «Конструктор»: drag&drop и подсказки", () => {
  it("drop лучника на клетку пехотинца засчитывает шаг (был баг с валидацией)", async () => {
    mountAtBuilder();
    const step = tutorialSteps[5]!;
    const pawnSquare = step.builder!.targetSquare!;
    expect(pawnSquare).toBe("a2");

    // Шаг стартует с карточки лучника: армия ещё невалидна.
    expect(stepTitle()).toContain("ШАГ 6 / 7");
    expect(document.querySelector(".tutorial-flash.ok")).toBeNull();

    // Тащим лучника из каталога на клетку пехотинца (формат drag Builder).
    drop(cell(pawnSquare), "archer|");

    // Армия обновилась: лучник стоит на a2.
    const archer = document.querySelector(`[data-square="a2"] [data-tutorial-target-piece="archer"]`);
    expect(archer).not.toBeNull();

    // Валидация шага сработала от drop, а не только от клика:
    // «Верно!» и переход к шагу 7.
    expect(document.querySelector(".tutorial-flash.ok")?.textContent).toBe("Верно!");
    await act(async () => {
      const deadline = Date.now() + 3000;
      while (stepNumber() !== 7 && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
    });
    expect(stepNumber()).toBe(7);
    expect(stepTitle()).toContain("ФИНАЛ");
  });

  it("drop не той фигуры не засчитывает шаг и подсвечивает место пехотинца", () => {
    mountAtBuilder();
    const step = tutorialSteps[5]!;
    const pawnSquare = step.builder!.targetSquare!;

    // Ставим пехотинца вместо лучника — армия прежняя, шаг остаётся.
    drop(cell(pawnSquare), "pawn|");

    expect(stepNumber()).toBe(6);
    expect(document.querySelector(".tutorial-flash.ok")).toBeNull();
    // Задание продолжает светить на клетку пехотинца.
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
    expect(stepNumber()).toBe(6);
  });

  it("перетаскивание пехотинца внутри поля не путает шаг (клетка цели помечена)", () => {
    mountAtBuilder();
    // Пехотинца a2 тащим на b2: клетка a2 перестаёт быть целью задания.
    drop(cell("b2"), "pawn|a2");
    // Армия изменилась (две пешки не могут стоять на одной клетке)...
    const atB2 = document.querySelector('[data-square="b2"] [data-tutorial-target-piece="pawn"]');
    expect(atB2).not.toBeNull();
    // ...но шаг всё ещё не засчитан: лучника в армии нет.
    expect(stepNumber()).toBe(6);
  });
});

describe("счётчик шагов", () => {
  it("обучение показывает «ШАГ 1 / 7» и 7 точек прогресса (этап «Кулдаун» удалён)", () => {
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    act(() => {
      root!.render(createElement(Tutorial, { onComplete: noop, onSkip: noop }));
    });
    expect(stepTitle()).toContain("ШАГ 1 / 7");
    // Прогресс-бар: ровно 7 точек, первая — активная.
    const dots = document.querySelectorAll(".tutorial-progress i");
    expect(dots).toHaveLength(7);
    expect(dots[0]!.className).toBe("active");
    expect(document.querySelector(".tutorial-progress")?.getAttribute("aria-label")).toBe("Шаг 1 из 7");
  });
});
