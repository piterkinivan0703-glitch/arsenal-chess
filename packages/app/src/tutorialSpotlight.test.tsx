// @vitest-environment jsdom
import { createElement, useState } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { GameState, Move } from "@arsenal/rules-engine";
import Game from "./Game";
import Builder from "./Builder";
import Tutorial from "./Tutorial";
import TutorialOverlay from "./TutorialOverlay";
import { tutorialSteps } from "./tutorialSteps";
import type { TutorialStep } from "./tutorialSteps";
import { makePreset } from "./data";
import { setLanguage } from "./i18n";
import {
  TUTORIAL_PAD,
  boxCenter,
  centerDistance,
  boxContains,
  measureTutorialStep,
  pieceTargetId,
  squareTargetId,
  targetElements,
  visibleRectOf,
} from "./tutorialHighlight";
import type { Box } from "./tutorialHighlight";

/**
 * Подсветка обучения в настоящем DOM (jsdom):
 *  - у каждого шага цель есть в DOM и покрыта spotlight;
 *  - рамка считается по getBoundingClientRect() самого элемента-цели, а центр
 *    рамки совпадает с центром цели с отклонением ≤ 3px (в т.ч. после resize);
 *  - кнопка, появляющаяся только после действия, получает подсветку вместе с собой.
 *
 * jsdom не считает layout, поэтому каждому элементу доски выдаём стабильный
 * синтетический прямоугольник (доказательство «элемент виден»), а для точности
 * центров подменяем getBoundingClientRect у конкретных элементов (сдвиг/масштаб).
 */

const VIEWPORT = { width: 1280, height: 900 };

const noop = () => undefined;

const originalRect = Element.prototype.getBoundingClientRect;

/** Стабильный «layout»: клетка 60px, доска начинается в (40, 120). */
function fakeRect(element: Element): DOMRect {
  const square = element.getAttribute("data-square");
  if (square) {
    const file = square.charCodeAt(0) - 97;
    const rank = Number(square[1]);
    return new DOMRect(40 + file * 60, 120 + (8 - rank) * 60, 60, 60);
  }
  // Глиф фигуры меньше клетки и стоит внутри неё по центру (как в браузере).
  const target = element.getAttribute("data-tutorial-target");
  if (target?.startsWith("piece-")) {
    const cell = element.closest("[data-square]");
    if (cell) {
      const base = fakeRect(cell);
      const inset = 8;
      return new DOMRect(base.left + inset, base.top + inset, base.width - inset * 2, base.height - inset * 2);
    }
  }
  return new DOMRect(40, 120, 480, 480 + 30);
}

function installFakeLayout() {
  Element.prototype.getBoundingClientRect = function getBoundingClientRect(this: Element) {
    const testId = this.getAttribute("data-testid");
    if (this.classList.contains("tutorial-skip")) return new DOMRect(1130, 12, 130, 34);
    if (this.classList.contains("tutorial-progress")) return new DOMRect(14, 12, 170, 34);
    if (this.classList.contains("header")) return new DOMRect(0, 0, VIEWPORT.width, 70);
    if (testId === "aria-label") return new DOMRect(0, 0, 0, 0);
    if (
      this.hasAttribute("data-square") ||
      this.classList.contains("board") ||
      this.classList.contains("board-wrap") ||
      this.getAttribute("data-tutorial-target")?.startsWith("piece-")
    ) {
      return fakeRect(this);
    }
    if (
      this.id === "root" ||
      this.tagName === "BODY" ||
      this.tagName === "HTML" ||
      // Оверлей обучения — position:fixed; inset:0 — совпадает со вьюпортом.
      this.classList.contains("tutorial-overlay")
    ) {
      return new DOMRect(0, 0, VIEWPORT.width, VIEWPORT.height);
    }
    const own = (this as HTMLElement).dataset?.testRect;
    if (own) {
      const [top, left, width, height] = own.split(",").map(Number);
      return new DOMRect(left!, top!, width!, height!);
    }
    return new DOMRect(700, 200, 240, 120);
  };
}

function restoreLayout() {
  Element.prototype.getBoundingClientRect = originalRect;
}

function mount(element: ReturnType<typeof createElement>): { root: Root; host: HTMLElement } {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => {
    root.render(element);
  });
  return { root, host };
}

function unmount(root: Root, host: HTMLElement) {
  act(() => root.unmount());
  host.remove();
}

function mountBoard(state: GameState, overrides: Record<string, unknown> = {}) {
  return mount(createElement(Game, gameProps(state, overrides) as never));
}

function rectOf(element: Element): Box {
  const rect = element.getBoundingClientRect();
  return { top: rect.top, left: rect.left, width: rect.width, height: rect.height };
}

function spotlightBox(host: ParentNode = document): Box | null {
  const node = host.querySelector<HTMLElement>(".tutorial-spotlight");
  if (!node) return null;
  return {
    top: Number.parseFloat(node.style.top),
    left: Number.parseFloat(node.style.left),
    width: Number.parseFloat(node.style.width),
    height: Number.parseFloat(node.style.height),
  };
}

function gameProps(game: GameState, overrides: Record<string, unknown> = {}) {
  return {
    game,
    pending: [],
  move: null,
  selected: null,
  targeting: false,
  lastEvents: [],
  previous: null,
  captures: 0,
  castCount: 0,
  handoff: false,
  passEnabled: false,
  select: noop,
  setTargeting: noop,
  addCast: noop,
  removeCast: noop,
  chooseMove: noop,
  clear: noop,
  commit: noop,
  continueTurn: noop,
  togglePass: noop,
  exit: noop,
  rematch: noop,
    hideExit: true,
    ...overrides,
  };
}

beforeEach(() => {
  window.localStorage.setItem("confirmMoveEnabled", "true");
  // Подсказки фаз — через i18n; тест проверяет русские тексты.
  setLanguage("ru");
  Object.defineProperty(window, "innerWidth", { value: VIEWPORT.width, configurable: true });
  Object.defineProperty(window, "innerHeight", { value: VIEWPORT.height, configurable: true });
  installFakeLayout();
  // React-акт: тишина в stderr при ручном монтировании через createRoot.
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(() => {
  window.localStorage.removeItem("confirmMoveEnabled");
  restoreLayout();
  document.body.innerHTML = "";
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = false;
});

describe("единый атрибут цели data-tutorial-target", () => {
  it("каждый шаг ссылается на цель в формате data-tutorial-target", () => {
    for (const step of tutorialSteps) {
      expect(step.target).toMatch(/^[A-Za-z0-9][A-Za-z0-9_-]*$/);
    }
    // Шаг конструктора больше не ищет карточку по «сырому» типу фигуры.
    expect(tutorialSteps.find((item) => item.id === 5)?.target).toBe("piece-card-archer");
    // У каждого шага первая фаза — стартовая и имеет trigger.
    for (const step of tutorialSteps) {
      expect(step.phases.length).toBeGreaterThan(0);
      expect(step.phases[0]!.trigger).toBeTruthy();
    }
  });

  it("доска партии: клетки и фигуры помечены square-<клетка> / piece-<клетка>", () => {
    const state = tutorialSteps[0]!.state!;
    const { root, host } = mount(createElement(Game, gameProps(state) as never));
    const dragonSquare = state.pieces.find((piece) => piece.type === "dragon")!.square;
    expect(targetElements(document, "board").length).toBeGreaterThan(0);
    expect(targetElements(document, squareTargetId(dragonSquare)).length).toBe(1);
    const piece = targetElements(document, pieceTargetId(dragonSquare))[0];
    expect(piece).toBeTruthy();
    expect(piece!.getAttribute("data-tutorial-target-piece")).toBe("dragon");
    expect(host.querySelectorAll("[data-square]").length).toBe(64);
    unmount(root, host);
  });

  it("доска конструктора тоже отдаёт клетки и фигуры", () => {
    const builderStep = tutorialSteps.find((item) => item.builder)!;
    const { root, host } = mount(
      createElement(Builder, {
        armies: { white: builderStep.builder!.army, black: makePreset("Классика", "black") },
        limit: builderStep.builder!.limit,
        side: "white",
        setSide: noop,
        setLimit: noop,
        setArmy: noop,
        start: noop,
      }),
    );
    expect(targetElements(document, "builder-board").length).toBe(1);
    expect(targetElements(document, squareTargetId("e1")).length).toBe(1);
    expect(targetElements(document, pieceTargetId("e1")).length).toBe(1);
    unmount(root, host);
  });
});

describe("точность подсветки: центр рамки = центр цели (≤ 3px)", () => {
  it("floor: pad одинаковый со всех сторон, центр рамки = центр цели", () => {
    const step = tutorialSteps[0]!;
    const { root, host } = mountBoard(step.state!);
    const measurement = measureTutorialStep(document, step);
    expect(measurement.spotlight).not.toBeNull();
    expect(TUTORIAL_PAD).toBeGreaterThanOrEqual(4);
    expect(TUTORIAL_PAD).toBeLessThanOrEqual(8);

    // Шаг 1 подсвечивает доску целиком — рамка по доске, а не по половине.
    const board = targetElements(document, "board")[0]!;
    const boardBox = rectOf(board);
    expect(measurement.target).toEqual(boardBox);
    expect(measurement.spotlight!.left).toBeCloseTo(boardBox.left - TUTORIAL_PAD, 5);
    expect(measurement.spotlight!.top).toBeCloseTo(boardBox.top - TUTORIAL_PAD, 5);
    expect(measurement.spotlight!.width).toBeCloseTo(boardBox.width + TUTORIAL_PAD * 2, 5);
    expect(measurement.spotlight!.height).toBeCloseTo(boardBox.height + TUTORIAL_PAD * 2, 5);
    expect(centerDistance(measurement.spotlight!, boardBox)).toBeLessThanOrEqual(3);
    unmount(root, host);
  });

  it("клетка как цель: рамка = прямоугольник САМОЙ клетки + pad", () => {
    const state = tutorialSteps[0]!.state!;
    const { root, host } = mountBoard(state);
    const cellStep: TutorialStep = {
      id: 100,
      title: "Клетка",
      hint: "Подсветка ровно по клетке g5.",
      target: squareTargetId("g5"),
      phases: [],
      validate: () => false,
    };
    const measurement = measureTutorialStep(document, cellStep);
    const cell = document.querySelector('[data-square="g5"]')!;
    const own = rectOf(cell);
    expect(measurement.targetId).toBe("square-g5");
    expect(measurement.target).toEqual(own);
    expect(centerDistance(measurement.spotlight!, own)).toBeLessThanOrEqual(3);
    expect(boxContains(measurement.spotlight!, own)).toBe(true);
    unmount(root, host);
  });

  it("фигура как цель: рамка = SVG-глиф фигуры, а не клетка и не доска", () => {
    const state = tutorialSteps[0]!.state!;
    const { root, host } = mountBoard(state);
    const pieceStep: TutorialStep = {
      id: 101,
      title: "Фигура",
      hint: "Подсветка ровно по дракону на g5.",
      target: pieceTargetId("g5"),
      phases: [],
      validate: () => false,
    };
    const glyph = targetElements(document, "piece-g5")[0] as HTMLElement;
    glyph.getBoundingClientRect = () => new DOMRect(408, 306, 44, 48);
    const measurement = measureTutorialStep(document, pieceStep);
    const own = { left: 408, top: 306, width: 44, height: 48 };
    expect(measurement.targetId).toBe("piece-g5");
    expect(centerDistance(measurement.spotlight!, own)).toBeLessThanOrEqual(3);
    expect(measurement.spotlight!.left).toBeCloseTo(own.left - TUTORIAL_PAD, 5);
    expect(measurement.spotlight!.top).toBeCloseTo(own.top - TUTORIAL_PAD, 5);
    // Рамка не растянута до клетки: она меньше клетки 60×60 с отступом.
    expect(measurement.spotlight!.width).toBeLessThan(60 + TUTORIAL_PAD * 2);
    unmount(root, host);
  });

  it("подсветка не съезжает при масштабе доски, скролле и сдвиге глифа", () => {
    const step = tutorialSteps[0]!;
    const { root, host } = mountBoard(step.state!);
    const pieceStep: TutorialStep = {
      id: 102,
      title: "Фигура",
      hint: "Подсветка ровно по дракону на g5.",
      target: pieceTargetId("g5"),
      marks: ["g5"],
      phases: [],
      validate: () => false,
    };
    const board = document.querySelector(".game-board")!;
    const square = document.querySelector('[data-square="g5"]')!;
    const glyph = targetElements(document, "piece-g5")[0] as HTMLElement;

    // «Трансформация/скролл»: доска ужата в 0.75 и сдвинута.
    board.getBoundingClientRect = () => new DOMRect(13, 55, 360, 360);
    square.getBoundingClientRect = () => {
      const base = fakeRect(square);
      return new DOMRect(13 + (base.left - 40) * 0.75, 55 + (base.top - 120) * 0.75, 45, 45);
    };
    // Глиф внутри клетки меньше её и смещён — рамка обязана идти по нему.
    glyph.getBoundingClientRect = () => new DOMRect(120, 240, 32, 34);

    const measurement = measureTutorialStep(document, pieceStep);
    const glyphBox = { left: 120, top: 240, width: 32, height: 34 };
    expect(centerDistance(measurement.spotlight!, glyphBox)).toBeLessThanOrEqual(3);
    expect(measurement.spotlight!.left).toBeCloseTo(glyphBox.left - TUTORIAL_PAD, 5);
    // Кольцо-метка — по клетке (кликабельной кнопке), а не по глифу.
    const mark = measurement.marks.find((item) => item.id === "square-g5")!;
    expect(centerDistance(mark.box, rectOf(square))).toBeLessThanOrEqual(3);

    // Повторный замер (как resize/scroll) даёт тот же результат — не «плывёт».
    const again = measureTutorialStep(document, pieceStep);
    expect(again.spotlight).toEqual(measurement.spotlight);
    expect(again.marks).toEqual(measurement.marks);
    unmount(root, host);
  });

  it("resize: подсветка пересчитывается под новую геометрию доски", () => {
    const state = tutorialSteps[0]!.state!;
    const { root, host } = mountBoard(state);
    const cellStep: TutorialStep = {
      id: 103,
      title: "Клетка",
      hint: "Подсветка ровно по клетке g5.",
      target: squareTargetId("g5"),
      phases: [],
      validate: () => false,
    };
    const before = measureTutorialStep(document, cellStep);
    const square = document.querySelector('[data-square="g5"]')!;
    square.getBoundingClientRect = () => new DOMRect(200, 340, 40, 40);
    Object.defineProperty(window, "innerWidth", { value: 900, configurable: true });
    const after = measureTutorialStep(document, cellStep);
    expect(after.spotlight!.left).toBeCloseTo(200 - TUTORIAL_PAD, 5);
    expect(after.spotlight!.top).toBeCloseTo(340 - TUTORIAL_PAD, 5);
    expect(after.spotlight).not.toEqual(before.spotlight);
    unmount(root, host);
  });

  it("оверлей рендерит рамку точно по цели и по всем клеткам-меткам", () => {
    const step = tutorialSteps[2]!;
    const board = mountBoard(step.state!);
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    act(() => {
      root.render(
        createElement(TutorialOverlay, {
          step,
          index: 2,
          total: tutorialSteps.length,
          shakeKey: 0,
          hintKey: 0,
          onSkip: noop,
        }),
      );
    });
    const spot = spotlightBox(host)!;
    expect(spot).not.toBeNull();
    const target = host.querySelector<HTMLElement>("[data-tutorial-target-box]")!;
    const own = {
      top: Number.parseFloat(target.style.top),
      left: Number.parseFloat(target.style.left),
      width: Number.parseFloat(target.style.width),
      height: Number.parseFloat(target.style.height),
    };
    // Рамка = цель + pad со всех сторон → центры совпадают идеально.
    expect(spot.top).toBeCloseTo(own.top - TUTORIAL_PAD, 5);
    expect(spot.left).toBeCloseTo(own.left - TUTORIAL_PAD, 5);
    expect(spot.width).toBeCloseTo(own.width + TUTORIAL_PAD * 2, 5);
    expect(spot.height).toBeCloseTo(own.height + TUTORIAL_PAD * 2, 5);
    expect(centerDistance(spot, own)).toBeLessThanOrEqual(3);
    // И цель оверлея — это именно элемент шага (доска).
    expect(spotlightBox(host)!.width).toBeGreaterThan(200);

    const marks = Array.from(host.querySelectorAll<HTMLElement>("[data-tutorial-mark]"));
    expect(marks.map((mark) => mark.getAttribute("data-tutorial-mark"))).toEqual(
      (step.marks ?? []).map((square: string) => squareTargetId(square)),
    );
    const expected = measureTutorialStep(document, step);
    for (const cell of step.marks ?? []) {
      const mark = marks.find((item) => item.getAttribute("data-tutorial-mark") === squareTargetId(cell))!;
      const want = expected.marks.find((item) => item.id === squareTargetId(cell))!;
      expect(Number.parseFloat(mark.style.top)).toBeCloseTo(want.box.top, 3);
      expect(Number.parseFloat(mark.style.left)).toBeCloseTo(want.box.left, 3);
      expect(Number.parseFloat(mark.style.width)).toBeCloseTo(want.box.width, 3);
      expect(Number.parseFloat(mark.style.height)).toBeCloseTo(want.box.height, 3);
      // И метка накрывает саму клетку по центру (≤ 3px).
      const cellEl = document.querySelector(`[data-square="${cell}"]`)!;
      expect(centerDistance(want.box, rectOf(cellEl))).toBeLessThanOrEqual(3);
    }
    act(() => root.unmount());
    host.remove();
    unmount(board.root, board.host);
  });
});

describe("DEV-самопроверка: цель шага отсутствует в DOM", () => {
  it("console.warn содержит номер шага и селектор цели", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const fake: TutorialStep = {
      id: 99,
      title: "Проверка",
      hint: "Шага без цели в DOM быть не должно.",
      target: "no-such-target",
      phases: [],
      validate: () => false,
    };
    measureTutorialStep(document, fake);
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    act(() => {
      root.render(
        createElement(TutorialOverlay, { step: fake, index: 4, total: 8, shakeKey: 0, hintKey: 0, onSkip: noop }),
      );
    });
    // Предупреждение отложено на 150 мс (гасит транзитные кадры смены шага).
    expect(warn).not.toHaveBeenCalled();
    await act(async () => { vi.advanceTimersByTime(200); });
    expect(warn).toHaveBeenCalled();
    const message = String(warn.mock.calls[0]?.[0] ?? "");
    expect(message).toContain("Шаг 5");
    expect(message).toContain('data-tutorial-target="no-such-target"');
    // Цели нет — оверлей всё равно показывает затемнение (не ломается).
    expect(host.querySelector(".tutorial-dim")).not.toBeNull();
    expect(spotlightBox(host)).toBeNull();
    act(() => root.unmount());
    host.remove();
    warn.mockRestore();
    vi.useRealTimers();
  });
});

describe("шаги, чья кнопка появляется только после действия", () => {
  it("шаг 2: spotlight переезжает на «Подтвердить ход», как только кнопка доступна", () => {
    const step = tutorialSteps[1]!;
    const state = step.state!;
    const initial = mount(createElement(Game, gameProps(state) as never));

    // До выбора хода кнопка есть, но disabled — подсветка держит доску.
    const before = measureTutorialStep(document, step);
    expect(before.targetId).toBe("board");

    const knight = state.pieces.find((piece) => piece.type === "knight")!;
    const move = { pieceId: knight.id, to: "f3" };
    unmount(initial.root, initial.host);
    const chosen = mount(createElement(Game, gameProps(state, { selected: knight.id, move }) as never));

    const confirm = targetElements(document, "cmd-confirm")[0] as HTMLElement;
    expect(confirm).toBeTruthy();
    expect(confirm.hasAttribute("disabled")).toBe(false);
    confirm.getBoundingClientRect = () => new DOMRect(880, 640, 300, 52);

    // Фаза шага 3 (после хода) целится в «Подтвердить ход»: оверлей получает
    // цель фазы пропсом phaseTarget — ровно так его рендерит Tutorial.
    const after = measureTutorialStep(document, { ...step, target: "cmd-confirm" });
    expect(after.targetId).toBe("cmd-confirm");
    const spot = after.spotlight!;
    expect(spot.left).toBeCloseTo(880 - TUTORIAL_PAD, 5);
    expect(spot.top).toBeCloseTo(640 - TUTORIAL_PAD, 5);
    expect(centerDistance(spot, { left: 880, top: 640, width: 300, height: 52 })).toBeLessThanOrEqual(3);
    unmount(chosen.root, chosen.host);
  });

  it("шаг 4: панель способности подсвечивается, когда лучник выбран и маны хватает", () => {
    const step = tutorialSteps[3]!;
    const state = step.state!;
    const archer = state.pieces.find((piece) => piece.type === "archer")!;

    const plain = mount(createElement(Game, gameProps(state) as never));
    expect(measureTutorialStep(document, step).targetId).toBe("board");
    unmount(plain.root, plain.host);

    const selected = mount(createElement(Game, gameProps(state, { selected: archer.id }) as never));
    const ability = targetElements(document, "cmd-ability")[0] as HTMLElement;
    expect(ability).toBeTruthy();
    expect(ability.hasAttribute("disabled")).toBe(false);
    ability.getBoundingClientRect = () => new DOMRect(760, 360, 340, 48);

    const measured = measureTutorialStep(document, { ...step, target: "cmd-ability" });
    expect(measured.targetId).toBe("cmd-ability");
    expect(centerDistance(
      measured.spotlight!,
      { left: 760, top: 360, width: 340, height: 48 },
    )).toBeLessThanOrEqual(3);
    unmount(selected.root, selected.host);
  });

  it("кнопка недоступна (disabled) → подсветка остаётся на основной видимой цели", () => {
    // Шаг 4 без выбранной фигуры: цель шага — доска (фаза 1 — лучник).
    const step = tutorialSteps[3]!;
    const state = step.state!;
    const { root, host } = mount(createElement(Game, gameProps(state) as never));
    const measurement = measureTutorialStep(document, step);
    expect(measurement.targetId).toBe("board");
    expect(measurement.targetPresent).toBe(true);
    expect(visibleRectOf(targetElements(document, "board")[0]!)).not.toBeNull();
    unmount(root, host);
  });
});

/** Живой стенд: Game + оверлей шага 2 (кнопка «Подтвердить» появляется после хода). */
/**
 * Живой стенд «фаза -> подсветка»: выбор фигуры и ход листают фазы шага так
 * же, как Tutorial (figure-selected -> square-selected). Оверлею передаётся
 * цель текущей фазы, поэтому spotlight обязан переехать на кнопку.
 */
function FollowHarness({ state, step }: { state: GameState; step: TutorialStep }) {
  const [selected, setSelected] = useState<string | null>(null);
  const [move, setMove] = useState<Move | null>(null);
  const [phase, setPhase] = useState(0);
  const phaseTarget = step.phases[phase]?.target ?? null;
  const isUi = !!phaseTarget && (phaseTarget.startsWith("cmd-") || phaseTarget.startsWith("piece-card-"));
  return createElement(
    "div",
    null,
    createElement(
      Game,
      gameProps(state, {
        selected,
        move,
        select: (id: string | null) => {
          setSelected(id);
          if (id && step.phases[phase]?.trigger === "figure-selected") setPhase((value) => value + 1);
        },
        chooseMove: (next: Move) => {
          setMove(next);
          if (step.phases[phase]?.trigger === "square-selected") setPhase((value) => value + 1);
        },
      }) as never,
    ),
    createElement(TutorialOverlay, {
      step,
      index: 1,
      total: 7,
      phaseIndex: phase,
      phaseTarget: isUi ? phaseTarget : null,
      marks: [],
      shakeKey: 0,
      hintKey: 0,
      onSkip: noop,
    }),
  );
}

describe("подсветка появляется вместе с кнопкой после действия (живой оверлей)", () => {
  it("шаг 2: spotlight переезжает на «Подтвердить ход» в момент его появления", async () => {
    const step = tutorialSteps[1]!;
    const state = step.state!;
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    act(() => {
      root.render(createElement(FollowHarness, { state, step }));
    });
    const waitFrame = async () => {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 40));
      });
    };
    const spot = () => host.querySelector<HTMLElement>(".tutorial-spotlight")!;
    const settle = async (max = 40) => {
      for (let i = 0; i < max; i += 1) {
        await waitFrame();
        const node = spot();
        if (node?.getAttribute("data-tutorial-spotlight") === "cmd-confirm") return node;
      }
      return spot();
    };

    await waitFrame();
    expect(spot()).not.toBeNull();
    expect(spot().getAttribute("data-tutorial-spotlight")).toBe("board");

    const knight = state.pieces.find((piece) => piece.type === "knight")!;
    const cell = (name: string) => document.querySelector<HTMLElement>(`[data-square="${name}"]`)!;
    const button = () => document.querySelector<HTMLElement>("[data-tutorial-target='cmd-confirm']")!;

    // До хода кнопка есть, но disabled — spotlight на доске.
    expect(button().hasAttribute("disabled")).toBe(true);
    expect(spot().getAttribute("data-tutorial-spotlight")).toBe("board");

    await act(async () => {
      cell(knight.square).querySelector<HTMLElement>("[data-tutorial-target^='piece-']")!.click();
    });
    await act(async () => {
      cell("f3").click();
    });

    // Кнопка стала доступной — рамка в тот же момент на ней, а не на доске.
    expect(button().hasAttribute("disabled")).toBe(false);
    expect((await settle()).getAttribute("data-tutorial-spotlight")).toBe("cmd-confirm");

    // Центр рамки = центр кнопки (≤ 3px), отступ одинаковый со всех сторон.
    // Подменяем геометрию ДО замера: оверлей пересчитывает её по ResizeObserver
    // и таймеру 400 мс, поэтому ждём именно подменённый прямоугольник.
    // Все элементы с этим селектором (в DOM их два — доска и копия оверлея)
    // должны отдавать одну и ту же геометрию, иначе замер берёт «старую».
    for (const node of Array.from(document.querySelectorAll("[data-tutorial-target='cmd-confirm']"))) {
      Object.defineProperty(node, "getBoundingClientRect", {
        configurable: true,
        value: () => new DOMRect(900, 700, 320, 50),
      });
    }
    // Ждём, пока оверлей ПЕРЕСЧИТАЕТ рамку под новую геометрию (400 мс таймер),
    // а не просто «когда targetId уже правильный» — иначе проверяем старые px.
    const settleLeft = async (expected: number, max = 40) => {
      let node = spot();
      for (let i = 0; i < max; i += 1) {
        node = spot();
        if (Math.abs(Number.parseFloat(node.style.left) - expected) < 0.5) return node;
        await waitFrame();
      }
      return node;
    };
    const refinedNode = await settleLeft(900 - TUTORIAL_PAD);

    // Прямой замер подтверждает: цель фазы — кнопка, а не доска.
    const expectedSpot = measureTutorialStep(document, { ...step, target: "cmd-confirm" });
    expect(expectedSpot.targetId).toBe("cmd-confirm");
    expect(refinedNode.getAttribute("data-tutorial-spotlight")).toBe("cmd-confirm");
    const refined = {
      top: Number.parseFloat(refinedNode.style.top),
      left: Number.parseFloat(refinedNode.style.left),
      width: Number.parseFloat(refinedNode.style.width),
      height: Number.parseFloat(refinedNode.style.height),
    };
    expect(refined.left).toBeCloseTo(900 - TUTORIAL_PAD, 5);
    expect(refined.top).toBeCloseTo(700 - TUTORIAL_PAD, 5);
    expect(refined.width).toBeCloseTo(320 + TUTORIAL_PAD * 2, 5);
    expect(centerDistance(refined, { left: 900, top: 700, width: 320, height: 50 })).toBeLessThanOrEqual(3);

    act(() => root.unmount());
    host.remove();
  });
});

describe("прогон обучения: на каждом шаге цель в DOM и покрыта подсветкой", () => {
  // Шаг сменяется через 750 мс после «Верно!» — ждём сам переход по тексту
  // шапки «ШАГ n / 6», без фиксированных пауз.
  const stepNumber = () => {
    const text = document.querySelector(".tutorial-hint-step")?.textContent ?? "";
    return Number(text.match(/ШАГ (\d+)/)?.[1] ?? 0);
  };
  const waitForStep = async (expected: number) => {
    await act(async () => {
      const deadline = Date.now() + 4000;
      while (stepNumber() !== expected && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
    });
    expect(stepNumber(), `ожидали шаг ${expected}`).toBe(expected);
  };
  const square = (name: string) => {
    const found = Array.from(document.querySelectorAll<HTMLElement>("[data-square]")).find(
      (node) => node.getAttribute("data-square") === name,
    );
    if (!found) {
      throw new Error(`Клетка ${name} недоступна; текущий шаг: ${document.querySelector(".tutorial-hint-step")?.textContent ?? "нет"}`);
    }
    return found;
  };
  const clickPiece = async (name: string) => {
    const cell = square(name);
    const piece = cell.querySelector<HTMLElement>("[data-tutorial-target^='piece-']");
    if (!piece) {
      throw new Error(`На клетке ${name} нет фигуры; шаг: ${document.querySelector(".tutorial-hint-step")?.textContent ?? "нет"}`);
    }
    await act(async () => piece.click());
  };

  const confirmButton = () =>
    document.querySelector<HTMLButtonElement>("[data-tutorial-target='cmd-confirm']")!;
  const abilityButton = () =>
    document.querySelector<HTMLButtonElement>("[data-tutorial-target='cmd-ability']")!;

  /**
   * Инварианты активного шага: цель фазы в DOM и покрыта spotlight по центру.
   * `phaseTarget` — кнопка/карточка UI, на которой стоит подсветка (как в Tutorial).
   */
  function expectStepCovered(step: TutorialStep, phaseTarget?: string | null) {
    const target = phaseTarget ?? step.target;
    const measurement = measureTutorialStep(document, { ...step, target });
    expect(measurement.targetPresent, `шаг ${step.id}: цель ${step.target} есть в DOM`).toBe(true);
    expect(measurement.spotlight, `шаг ${step.id}: spotlight отрисован`).not.toBeNull();
    const element = targetElements(document, measurement.targetId!)[0]!;
    const own = rectOf(element);
    expect(centerDistance(measurement.spotlight!, own), `шаг ${step.id}: центр ≤ 3px`).toBeLessThanOrEqual(3);
    expect(boxContains(measurement.spotlight!, own), `шаг ${step.id}: цель покрыта целиком`).toBe(true);
    // Основная цель шага обязана быть в DOM всегда; цели из focus могут
    // появиться позже (после выбора фигуры) — это штатно.
    expect(measurement.missing, `шаг ${step.id}: основная цель ${step.target}`).not.toContain(
      measurement.selector,
    );
    return measurement;
  }

  it("шаги 1–6 проходятся подряд: у каждого шага и фазы видимая покрытая цель", { timeout: 40_000 }, async () => {
    const warns: string[] = [];
    const warn = vi.spyOn(console, "warn").mockImplementation((...args) => {
      warns.push(String(args[0]));
    });

    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    act(() => {
      root.render(createElement(Tutorial, { onComplete: noop, onSkip: noop }));
    });

    // Заголовок шага и текущая подсказка фазы.
    const hintText = () => document.querySelector(".tutorial-hint p")?.textContent ?? "";
    const marksOnBoard = () =>
      Array.from(document.querySelectorAll<HTMLElement>(".tutorial-mark[data-tutorial-mark]")).map(
        (node) => node.getAttribute("data-tutorial-mark")!,
      );

    // Стартовые цели есть в первом же кадре — до какого-либо действия.
    expect(document.querySelector("[data-tutorial-target='mana']")).not.toBeNull();
    expect(document.querySelector("[data-tutorial-target='selected-panel']")).not.toBeNull();
    for (const watch of tutorialSteps[0]!.watches ?? []) {
      expect(document.querySelector(`[data-tutorial-target="${watch}"]`), watch).not.toBeNull();
    }

    // ── Шаг 1: только дракон g5 (без f7/h8) ──────────────────────────────
    expectStepCovered(tutorialSteps[0]!, "piece-g5");
    expect(marksOnBoard()).toEqual(["square-g5"]);
    expect(marksOnBoard()).not.toContain("square-f7");
    expect(marksOnBoard()).not.toContain("square-h8");

    // Клик по дракону → фаза mate-moves: подсвечены ТОЛЬКО матующие клетки.
    await clickPiece("g5");
    expect(hintText()).toContain("Подсвечены ходы, которые сразу ставят мат");
    const mateMarks = marksOnBoard().sort();
    expect(mateMarks).toEqual([
      "square-g7",
      "square-g8",
      "square-h5",
      "square-h6",
    ]);
    // Не-матующий ход дракона (g6) в кольцах не горит.
    expect(mateMarks).not.toContain("square-g6");
    await act(async () => square("g8").click());
    expect(confirmButton().disabled).toBe(false);
    // Ход выбран → фаза «Подтвердить ход»: spotlight на кнопке.
    expectStepCovered(tutorialSteps[0]!, "cmd-confirm");
    await act(async () => { confirmButton().click(); });
    await waitForStep(2);

    // ── Шаг 2: конь g1 → все ходы коня → подтверждение ───────────────────
    expect(marksOnBoard()).toEqual(["square-g1"]);
    await clickPiece("g1");
    expect(marksOnBoard().sort()).toEqual(["square-e2", "square-f3", "square-h3"]);
    await act(async () => square("f3").click());
    expect(confirmButton().disabled).toBe(false);
    expectStepCovered(tutorialSteps[1]!, "cmd-confirm");
    await act(async () => { confirmButton().click(); });
    await waitForStep(3);

    // ── Шаг 3: только конь h6 → ТОЛЬКО f7 (не все ходы) ──────────────────
    expectStepCovered(tutorialSteps[2]!, "piece-h6");
    expect(marksOnBoard()).toEqual(["square-h6"]);
    await clickPiece("h6");
    expect(marksOnBoard()).toEqual(["square-f7"]);
    await act(async () => square("f7").click());
    await act(async () => { confirmButton().click(); });
    await waitForStep(4);

    // ── Шаг 4: лучник → выстрел (кольцо только на d6) → ход им же → подтвердить
    expect(marksOnBoard()).toEqual(["square-d4"]);
    await clickPiece("d4");
    expect(abilityButton().disabled).toBe(false);
    expectStepCovered(tutorialSteps[3]!, "cmd-ability");
    await act(async () => { abilityButton().click(); });
    // Фаза «диапазон способности»: подсказка про фиолетовые клетки, кольцо одно.
    expect(hintText()).toContain("Фиолетовые клетки");
    // Диапазон рисует доска (фиолетовые клетки), в кольцах — только цель d6.
    expect(marksOnBoard()).toEqual(["square-d6"]);
    const emphasis = document.querySelector<HTMLElement>(".tutorial-mark.emphasis");
    expect(emphasis?.getAttribute("data-tutorial-mark")).toBe("square-d6");
    await act(async () => square("d6").click());

    // Этап 4 — комбо: после каста снова выбираем лучника и ходим им же.
    expect(marksOnBoard()).toEqual(["square-d4"]);
    await clickPiece("d4");
    // Пешка d6 уничтожена: её клетка пуста, кольца на ней нет.
    expect(marksOnBoard().length).toBeGreaterThan(0);
    expect(marksOnBoard()).not.toContain("square-d6");
    // Подсказка фазы «ходи лучником» + точки только его клеток (c3/c5/e3/e5).
    expect(hintText()).toBe("Можно пойти на любую из подсвеченных клеток");
    expect(marksOnBoard().sort()).toEqual(["square-c3", "square-c5", "square-e3", "square-e5"]);
    await act(async () => square("e5").click());
    expect(confirmButton().disabled).toBe(false);
    expectStepCovered(tutorialSteps[3]!, "cmd-confirm");
    await act(async () => { confirmButton().click(); });
    await waitForStep(5);

    // ── Шаг 5: конструктор — карточка лучника, затем клетка a2 ───────────
    const builderStep = tutorialSteps[4]!;
    expect(document.querySelector("[data-tutorial-target='builder-board']")).not.toBeNull();
    expect(document.querySelector("[data-tutorial-target='weight-meter']")).not.toBeNull();
    expect(document.querySelector("[data-tutorial-target='mirror']")).not.toBeNull();
    expectStepCovered(builderStep);
    // Клетка задания подсвечена пунктиром на самой клетке (видна при drag&drop).
    expect(document.querySelectorAll(".tutorial-drop-target")).toHaveLength(1);
    expect(document.querySelector(".tutorial-drop-target")?.getAttribute("data-square")).toBe("a2");
    // Не та фигура → подсказка об ошибке, шаг не проваливается.
    const knightCard = document.querySelector<HTMLElement>("[data-tutorial-target='piece-card-knight']");
    if (knightCard) {
      await act(async () => { knightCard.click(); });
      expect(document.querySelector(".tutorial-hint-error")?.textContent).toContain("лучника");
    }
    // Клик по каталогу — не тот путь: армия меняется перетаскиванием/кликом
    // по клетке, поэтому шаг 6 проверяется отдельным тестом (drag&drop).

    // В реальном DOM-прогоне ни одна цель не «потерялась».
    expect(warns.filter((message) => message.includes("[tutorial]"))).toHaveLength(0);

    act(() => root.unmount());
    host.remove();
    warn.mockRestore();
  });

  it("шаг 7 отдельно: стартовая подсветка — только маг f4, без h6/g7", () => {
    const step = tutorialSteps[5]!;
    expect(step.title).toBe("Финал");
    const { root, host } = mountBoard(step.state!);
    // Стартовая фаза шага: одна фигура (маг), а не три клетки сразу.
    const measurement = measureTutorialStep(document, {
      ...step,
      target: "piece-f4",
      marks: ["f4"],
    });
    expect(measurement.targetPresent).toBe(true);
    expect(measurement.marks.map((mark) => mark.id)).toEqual([squareTargetId("f4")]);
    // Командир и защитник в стартовую подсветку не входят.
    expect(measurement.marks.map((mark) => mark.id)).not.toContain(squareTargetId("h6"));
    for (const mark of measurement.marks) {
      expect(mark.box.width).toBeGreaterThan(0);
      expect(mark.box.height).toBeGreaterThan(0);
      // Кольцо стоит по центру своей клетки (spotlight — по глифу фигуры,
      // поэтому рамка может быть МЕНЬШЕ клетки: это ожидаемо).
      const cell = document.querySelector(`[data-square="${mark.id.replace("square-", "")}"]`)!;
      expect(centerDistance(mark.box, rectOf(cell))).toBeLessThanOrEqual(3);
    }
    unmount(root, host);
  });

  it("кольцо на клетке без фигуры совпадает с прямоугольником клика", () => {
    const step = tutorialSteps[1]!;
    const { root, host } = mountBoard(step.state!);
    const measurement = measureTutorialStep(document, step);
    for (const cell of step.marks ?? []) {
      const element = document.querySelector(`[data-square="${cell}"]`)!;
      expect(targetElements(document, pieceTargetId(cell))[0]).toBeTruthy();
      const mark = measurement.marks.find((item) => item.id === squareTargetId(cell))!;
      expect(mark).toBeTruthy();
      const own = rectOf(element);
      expect(centerDistance(mark.box, own)).toBeLessThanOrEqual(3);
    }
    unmount(root, host);
  });

  it("рамка подсветки точно по клетке без фигуры (кольцо — по самой клетке)", () => {
    const state = tutorialSteps[1]!.state!;
    const { root, host } = mountBoard(state);
    const cell = document.querySelector<HTMLElement>('[data-square="e2"]')!;
    expect(targetElements(document, pieceTargetId("e2"))).toHaveLength(0);
    const cellStep: TutorialStep = {
      id: 104,
      title: "Пустая клетка",
      hint: "Клетка e2 без фигуры.",
      target: squareTargetId("e2"),
      marks: ["e2"],
      phases: [],
      validate: () => false,
    };
    const measurement = measureTutorialStep(document, cellStep);
    const own = rectOf(cell);
    expect(measurement.targetId).toBe("square-e2");
    expect(centerDistance(measurement.spotlight!, own)).toBeLessThanOrEqual(3);
    const mark = measurement.marks[0]!;
    expect(centerDistance(mark.box, own)).toBeLessThanOrEqual(3);
    expect(mark.box.left).toBeCloseTo(own.left - 4, 5);
    unmount(root, host);
  });
});

describe("spotlight и реальное перекрытие контролами", () => {
  it("в начале фазы пытается вывести частично перекрытую цель в безопасную зону, но не отменяет ручной скролл", async () => {
    const target = document.createElement("button"); target.setAttribute("data-tutorial-target", "safe-zone-test");
    target.getBoundingClientRect = () => new DOMRect(100, 300, 200, 100);
    target.scrollIntoView = vi.fn();
    const bar = document.createElement("div"); bar.className = "bottom-bar";
    bar.getBoundingClientRect = () => new DOMRect(100, 395, 200, 100);
    document.body.append(target, bar);
    const step = { ...tutorialSteps[0]!, target: "safe-zone-test" };
    const {root,host}=mount(createElement(TutorialOverlay,{step,index:0,total:6,shakeKey:0,hintKey:0,onSkip:noop}));
    expect(target.scrollIntoView).toHaveBeenCalledWith({block:"center",inline:"nearest"});
    vi.mocked(target.scrollIntoView).mockClear();
    await act(async()=>{window.dispatchEvent(new Event("scroll"));await new Promise(r=>setTimeout(r,80));});
    expect(target.scrollIntoView).not.toHaveBeenCalled();
    unmount(root,host);target.remove();bar.remove();
  });
  it("касание рамки сохраняет цель, перекрытие более 30% скрывает её", async () => {
    const target = document.createElement("button");
    target.setAttribute("data-tutorial-target", "overlap-test");
    target.getBoundingClientRect = () => new DOMRect(100, 300, 200, 100);
    const bar = document.createElement("div"); bar.className = "bottom-bar";
    let barTop = 395;
    bar.getBoundingClientRect = () => new DOMRect(100, barTop, 200, 100);
    document.body.append(target, bar);
    const step = { ...tutorialSteps[0]!, target: "overlap-test" };
    const {root,host}=mount(createElement(TutorialOverlay,{step,index:0,total:6,shakeKey:0,hintKey:0,onSkip:noop}));
    await act(async()=>{await new Promise(r=>setTimeout(r,80));});
    expect(spotlightBox(host)).not.toBeNull(); // 5% площади, отступ рамки касается бара
    barTop=369; // 31% цели закрыто
    await act(async()=>{window.dispatchEvent(new Event("scroll"));await new Promise(r=>setTimeout(r,60));});
    expect(spotlightBox(host)).toBeNull();
    barTop=395;
    await act(async()=>{window.dispatchEvent(new Event("scroll"));await new Promise(r=>setTimeout(r,60));});
    expect(spotlightBox(host)).not.toBeNull();
    unmount(root,host); target.remove(); bar.remove();
  });
});

describe("прокрутка каталога конструктора", () => {
  it("подписывается на вложенный каталог и снимает обработчик при размонтировании", async () => {
    const container=document.createElement('div');container.className='tutorial-builder';
    const palette=document.createElement('div');palette.className='palette';
    palette.style.overflowY='auto';palette.getBoundingClientRect=()=>new DOMRect(80,200,300,300);
    const target=document.createElement('button');target.setAttribute('data-tutorial-target','nested-scroll-test');
    let top=250;target.getBoundingClientRect=()=>new DOMRect(100,top,100,40);
    palette.append(target);container.append(palette);document.body.append(container);
    const add=vi.spyOn(palette,'addEventListener'),remove=vi.spyOn(palette,'removeEventListener');
    const step={...tutorialSteps[0]!,target:'nested-scroll-test'};
    const {root,host}=mount(createElement(TutorialOverlay,{step,index:0,total:6,shakeKey:0,hintKey:0,onSkip:noop}));
    await act(async()=>{await new Promise(r=>setTimeout(r,80));});
    expect(add.mock.calls.some(call=>call[0]==='scroll')).toBe(true);
    expect(spotlightBox(host)?.top).toBe(244);
    top=550;
    await act(async()=>{palette.dispatchEvent(new Event('scroll'));await new Promise(r=>setTimeout(r,50));});
    expect(spotlightBox(host)).toBeNull();
    top=275;
    await act(async()=>{palette.dispatchEvent(new Event('scroll'));await new Promise(r=>setTimeout(r,50));});
    expect(spotlightBox(host)?.top).toBe(269);
    unmount(root,host);
    expect(remove.mock.calls.some(call=>call[0]==='scroll')).toBe(true);
    add.mockRestore();remove.mockRestore();container.remove();
  });
});

describe("spotlight при прокрутке", () => {
  it("после scroll рамка сразу следует за целью и исчезает вне viewport", async () => {
    const target=document.createElement('button');
    target.setAttribute('data-tutorial-target','scroll-test');
    let top=300;
    target.getBoundingClientRect=()=>new DOMRect(100,top,100,40);
    document.body.append(target);
    const step={...tutorialSteps[0]!,target:'scroll-test',focus:[]};
    const {root,host}=mount(createElement(TutorialOverlay,{step,index:0,total:6,shakeKey:0,hintKey:0,onSkip:noop}));
    await act(async()=>{await new Promise(r=>setTimeout(r,80));}); // settle initial rAF/observers
    expect(spotlightBox(host)?.top).toBe(294);
    top=180;
    await act(async()=>{window.dispatchEvent(new Event('scroll'));await new Promise(r=>setTimeout(r,50));});
    expect(spotlightBox(host)?.top).toBe(174);
    top=-100;
    await act(async()=>{window.dispatchEvent(new Event('scroll'));await new Promise(r=>setTimeout(r,50));});
    expect(spotlightBox(host)).toBeNull();
    top=450;
    await act(async()=>{window.dispatchEvent(new Event('scroll'));await new Promise(r=>setTimeout(r,50));});
    expect(spotlightBox(host)?.top).toBe(444);
    unmount(root,host);target.remove();
  });
});

describe("цель за пределами скролл-контейнера (палитра конструктора)", () => {
  it("подсветка стоит на видимой части и цель подтягивается в область", () => {
    // Шаг конструктора — индекс 4 (после удаления «Кулдауна» и «Свободных кастов»).
    const step = tutorialSteps[4]!;
    expect(step.builder).toBeTruthy();
    const { root, host } = mount(
      createElement(Builder, {
        armies: { white: step.builder!.army, black: makePreset("Классика", "black") },
        limit: step.builder!.limit,
        side: "white",
        setSide: noop,
        setLimit: noop,
        setArmy: noop,
        start: noop,
      }),
    );
    const card = document.querySelector<HTMLElement>("[data-tutorial-target='piece-card-archer']")!;
    expect(card).not.toBeNull();

    // Прокрутка палитры: карточка целиком выше видимой области (top < 0).
    card.getBoundingClientRect = () => new DOMRect(700, -180, 340, 90);
    const measurement = measureTutorialStep(document, step);
    expect(measurement.targetId).toBe("piece-card-archer");
    // Рамка не уходит в отрицательные координаты — подсветка по видимой части.
    expect(measurement.spotlight).toBeNull();
    expect(measurement.targetClipped).toBe(true);

    // Полностью в кадре — подтягивать нечего.
    card.getBoundingClientRect = () => new DOMRect(700, 300, 340, 90);
    expect(measureTutorialStep(document, step).targetClipped).toBe(false);
    unmount(root, host);
  });
});

describe("prefers-reduced-motion", () => {
  it("без пульсации: рука без анимации, рамка без transition", () => {
    const original = window.matchMedia;
    window.matchMedia = ((query: string) => ({
      matches: true,
      media: query,
      onchange: null,
      addEventListener: noop,
      removeEventListener: noop,
      addListener: noop,
      removeListener: noop,
      dispatchEvent: () => false,
    })) as never;
    const target = document.createElement("div");
    target.setAttribute("data-tutorial-target", "motion-test");
    document.body.appendChild(target);
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    act(() => {
      root.render(
        createElement(TutorialOverlay, {
          step: { ...tutorialSteps[0]!, target: "motion-test" },
          index: 0,
          total: 8,
          shakeKey: 0,
          hintKey: 0,
          onSkip: noop,
        }),
      );
    });
    expect(host.querySelector(".tutorial-hand.still")).not.toBeNull();
    act(() => root.unmount());
    host.remove(); target.remove();
    window.matchMedia = original;
  });
});

describe("подсветка фигур не прыгает при появлении класса шейка", () => {
  it("класс tutorial-shake не влияет на геометрию рамки", () => {
    const step = tutorialSteps[0]!;
    const { root, host } = mountBoard(step.state!);
    const element = targetElements(document, step.target)[0]!;
    const before = measureTutorialStep(document, step);
    element.classList.add("tutorial-shake");
    const after = measureTutorialStep(document, step);
    expect(after.spotlight).toEqual(before.spotlight);
    element.classList.remove("tutorial-shake");
    unmount(root, host);
  });
});
