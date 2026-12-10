// @vitest-environment jsdom
import { act, createElement, useState } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import Builder from "./Builder";
import { makePreset } from "./data";
import { setLanguage } from "./i18n";
import type { ArmyUnit, Color } from "@arsenal/rules-engine";

/**
 * Ориентация доски Builder.
 *
 * Баг: игрок за Циан (чёрные) в лобби ставил фигуры на ряды 1–2, хотя
 * стартовая зона чёрных — 7–8. Валидация давала 14 ошибок «фигура вне
 * стартовой зоны», играть было невозможно: доска нигде не переворачивалась.
 *
 * Требование: свои фигуры и своя стартовая зона — внизу экрана.
 */

let root: Root | null = null;
let host: HTMLElement | null = null;

type Harness = { armies: { white: ArmyUnit[]; black: ArmyUnit[] }; side: Color; limit: number };

function makeHarness(limit = 24): Harness {
  return {
    armies: { white: makePreset("Классика", "white"), black: makePreset("Классика", "black") },
    side: "white",
    limit,
  };
}

const noop = () => undefined;

/** Builder с рабочей моделью армий: клики по клеткам реально меняют состояние. */
function BuilderHost({ h }: { h: Harness }) {
  const [armies, setArmies] = useState(h.armies);
  const [side, setSide] = useState<Color>(h.side);
  return createElement(Builder, {
    armies,
    limit: h.limit,
    side,
    setSide: (c: Color) => setSide(c),
    setLimit: noop,
    setArmy: (color: Color, units: ArmyUnit[]) => setArmies((prev) => ({ ...prev, [color]: units })),
    start: noop,
  } as never);
}

function mount(h: Harness): HTMLElement {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => {
    root!.render(createElement(BuilderHost, { h }));
  });
  return host;
}

const boardSquares = (el: HTMLElement): HTMLButtonElement[] => [
  ...el.querySelectorAll<HTMLButtonElement>(".builder-board .square"),
];
const rankLabels = (el: HTMLElement): string[] =>
  [...el.querySelectorAll<HTMLElement>(".rank-labels span")].map((s) => s.textContent ?? "");
const fileLabels = (el: HTMLElement): string[] =>
  [...el.querySelectorAll<HTMLElement>(".file-labels span")].map((s) => s.textContent ?? "");
const squareOf = (el: HTMLElement, index: number): string =>
  boardSquares(el)[index]!.getAttribute("data-square") ?? "";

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

describe("Builder: ориентация доски для белых", () => {
  it("первый отрендеренный квадрат — a8, последний — h1", () => {
    const el = mount(makeHarness());
    expect(squareOf(el, 0)).toBe("a8");
    expect(squareOf(el, 63)).toBe("h1");
  });

  it("подписи рангов идут 8..1 сверху вниз, файлов a..h", () => {
    const el = mount(makeHarness());
    expect(rankLabels(el)).toEqual(["8", "7", "6", "5", "4", "3", "2", "1"]);
    expect(fileLabels(el)).toEqual(["a", "b", "c", "d", "e", "f", "g", "h"]);
  });

  it("стартовая зона (ряды 1–2) у белых внизу экрана", () => {
    const el = mount(makeHarness());
    const zoneRows = new Set(
      boardSquares(el)
        .slice(48)
        .map((sq) => Number(sq.getAttribute("data-square")![1])),
    );
    expect(zoneRows).toEqual(new Set([1, 2]));
  });
});

describe("Builder: ориентация доски для чёрных", () => {
  it("первый отрендеренный квадрат — h1, последний — a8 (разворот 180°)", () => {
    const el = mount({ ...makeHarness(), side: "black" });
    expect(squareOf(el, 0)).toBe("h1");
    expect(squareOf(el, 63)).toBe("a8");
  });

  it("подписи рангов идут 1..8 сверху вниз, файлов h..a", () => {
    const el = mount({ ...makeHarness(), side: "black" });
    expect(rankLabels(el)).toEqual(["1", "2", "3", "4", "5", "6", "7", "8"]);
    expect(fileLabels(el)).toEqual(["h", "g", "f", "e", "d", "c", "b", "a"]);
  });

  it("стартовая зона чёрных (ряды 7–8) оказывается внизу экрана", () => {
    const el = mount({ ...makeHarness(), side: "black" });
    const bottomRows = new Set(
      boardSquares(el)
        .slice(48)
        .map((sq) => Number(sq.getAttribute("data-square")![1])),
    );
    expect(bottomRows).toEqual(new Set([7, 8]));
  });

  it("верх доски у чёрных — это зона соперника (ряды 1–2), подсвечена как outside", () => {
    const el = mount({ ...makeHarness(), side: "black" });
    const top = boardSquares(el).slice(0, 16);
    expect(top.every((sq) => sq.classList.contains("outside"))).toBe(true);
  });

  it("нижние два ряда у чёрных — активная зона (class zone)", () => {
    const el = mount({ ...makeHarness(), side: "black" });
    const bottom = boardSquares(el).slice(48);
    expect(bottom.every((sq) => sq.classList.contains("zone"))).toBe(true);
  });
});

describe("Builder: регрессия выбора клетки в перевёрнутой доске", () => {
  it("клик по визуальному «нижнему левому» у чёрных ставит фигуру на h8", () => {
    // Пустая армия чёрных: любой клик по зоне создаёт фигуру.
    const el = mount({ ...makeHarness(), side: "black", armies: { white: [], black: [] } });
    const squares = boardSquares(el);

    // Визуально нижний левый угол сетки — индекс 56 (последняя строка, первый столбец).
    const bottomLeft = squares[56]!;
    expect(bottomLeft.getAttribute("data-square")).toBe("h8");
    expect(bottomLeft.classList.contains("zone")).toBe(true);

    // Выбираем фигуру из палитры и ставим её кликом по этой клетке.
    const paletteCard = el.querySelector<HTMLButtonElement>(".unit-card")!;
    act(() => paletteCard.click());
    act(() => bottomLeft.click());

    const placed = [...el.querySelectorAll<HTMLElement>(".builder-board .square[draggable], .builder-board .square span[draggable]")];
    const occupiedSquares = [...el.querySelectorAll<HTMLElement>(".builder-board .square")]
      .filter((sq) => sq.querySelector("span[draggable]"))
      .map((sq) => sq.getAttribute("data-square"));
    expect(placed.length).toBeGreaterThan(0);
    // Фигура встала именно на h8 — алгебраический ключ не «перевернулся» вместе с доской.
    expect(occupiedSquares).toContain("h8");
  });

  it("у белых тот же визуальный угол — это a1, и фигура встаёт на a1", () => {
    const el = mount({ ...makeHarness(), side: "white", armies: { white: [], black: [] } });
    const bottomLeft = boardSquares(el)[56]!;
    expect(bottomLeft.getAttribute("data-square")).toBe("a1");

    const paletteCard = el.querySelector<HTMLButtonElement>(".unit-card")!;
    act(() => paletteCard.click());
    act(() => bottomLeft.click());

    const occupiedSquares = [...el.querySelectorAll<HTMLElement>(".builder-board .square")]
      .filter((sq) => sq.querySelector("span[draggable]"))
      .map((sq) => sq.getAttribute("data-square"));
    expect(occupiedSquares).toContain("a1");
  });

  it("переключение на Циан переворачивает доску, обратно — возвращает", () => {
    const el = mount(makeHarness());
    expect(squareOf(el, 0)).toBe("a8");

    const cyanButton = [...el.querySelectorAll<HTMLButtonElement>(".side-switch button")].find((b) =>
      (b.textContent ?? "").includes("Циан"),
    )!;
    act(() => cyanButton.click());
    expect(squareOf(el, 0)).toBe("h1");
    expect(rankLabels(el)[0]).toBe("1");

    const amberButton = [...el.querySelectorAll<HTMLButtonElement>(".side-switch button")].find((b) =>
      (b.textContent ?? "").includes("Янтарь"),
    )!;
    act(() => amberButton.click());
    expect(squareOf(el, 0)).toBe("a8");
    expect(rankLabels(el)[0]).toBe("8");
  });
});
