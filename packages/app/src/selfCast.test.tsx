// @vitest-environment jsdom
import { act, createElement, useReducer } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { applyTurn, createTestState } from "@arsenal/rules-engine";
import type { Cast, GameState } from "@arsenal/rules-engine";
import Game from "./Game";
import { initI18n, setLanguage } from "./i18n";

/**
 * Self-способности («Пробуждение» и «Превращение» яйца дракона) не требуют
 * мишени: клик по кнопке сразу регистрирует каст, повторный — снимает.
 * Board-способности (выстрел, дыхание, щит, заморозка) по-прежнему включают
 * режим выбора цели.
 */

let root: Root | null = null;
let host: HTMLElement | null = null;

beforeEach(() => {
  initI18n();
  setLanguage("ru");
});

afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
});

type HarnessState = {
  pending: Cast[];
  targeting: boolean;
  selected: string | null;
};

const initial: HarnessState = { pending: [], targeting: false, selected: "egg" };

function reducer(s: HarnessState, a: { type: "cast"; value: Cast } | { type: "remove"; index: number } | { type: "target"; value: boolean } | { type: "select"; value: string | null }): HarnessState {
  switch (a.type) {
    case "cast":
      return { ...s, pending: [...s.pending, a.value], targeting: false };
    case "remove":
      return { ...s, pending: s.pending.slice(0, a.index), targeting: false };
    case "target":
      return { ...s, targeting: a.value };
    case "select":
      return { ...s, selected: a.value, targeting: false };
  }
}

/** Яйцо h1 у белых; хватает ли маны — параметр. */
function eggGame(mana = 10, phase?: number): GameState {
  return createTestState(
    [
      { id: "wc", type: "commander", color: "white", square: "a1" },
      { id: "egg", type: "egg", color: "white", square: "h1", ...(phase ? { phase } : {}) },
      { id: "bc", type: "commander", color: "black", square: "h8" },
    ],
    { mana: { white: mana, black: 0 } },
  );
}

function mountGame(game: GameState) {
  setLanguage("ru");
  let dispatch: ((a: Parameters<typeof reducer>[1]) => void) | null = null;
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  function Host({ initialGame }: { initialGame: GameState }) {
    const [s, d] = useReducer(reducer, initial);
    dispatch = d;
    // Как App: Game получает базовое состояние, а previewCasts считает сам.
    // (Движок-каст без цели проверяется отдельным тестом ниже.)
    return createElement(Game, {
      game: initialGame,
      pending: s.pending,
      move: null,
      selected: s.selected,
      targeting: s.targeting,
      lastEvents: [],
      previous: null,
      captures: 0,
      castCount: 0,
      handoff: false,
      passEnabled: false,
      select: (value) => d({ type: "select", value }),
      setTargeting: (value) => d({ type: "target", value }),
      addCast: (value) => d({ type: "cast", value }),
      removeCast: (index) => d({ type: "remove", index }),
      chooseMove: () => undefined,
      clear: () => d({ type: "remove", index: 0 }),
      commit: () => undefined,
      continueTurn: () => undefined,
      togglePass: () => undefined,
      exit: () => undefined,
      rematch: () => undefined,
    });
  }
  act(() => {
    root!.render(createElement(Host, { initialGame: game }));
  });
  const el = host;
  return {
    el,
    get dispatch() {
      if (!dispatch) throw new Error("Harness не смонтирован");
      return dispatch;
    },
  };
}

const abilityButton = (el: HTMLElement): HTMLButtonElement =>
  el.querySelector<HTMLButtonElement>(".ability-button")!;
const hint = (el: HTMLElement): string => el.querySelector(".ability-hint")?.textContent ?? "";
const castRows = (el: HTMLElement): HTMLElement[] => [...el.querySelectorAll<HTMLElement>(".pending-list > div")];
const castCounter = (el: HTMLElement): string =>
  [...el.querySelectorAll(".turn-meta span")][0]?.textContent?.replace(/\s+/g, " ").trim() ?? "";

describe("Self-способности: каст без выбора цели на доске", () => {
  it("клик по «Пробуждение» сразу регистрирует каст, targeting не включается", () => {
    const { el } = mountGame(eggGame(10));
    expect(abilityButton(el).textContent).toContain("Пробуждение");
    expect(abilityButton(el).getAttribute("data-self-target")).toBe("true");
    // Хинт не просит выбирать цель на доске.
    expect(hint(el)).not.toContain("Выберите цель на доске");
    expect(hint(el)).toContain("цель не нужна");

    act(() => abilityButton(el).click());

    expect(el.querySelector(".ability-button.armed")).not.toBeNull();
    expect(castCounter(el)).toContain("1/2");
    const row = castRows(el)[0]!;
    expect(row.textContent).toContain("01");
    expect(row.textContent).toContain("Пробуждение");
    expect(row.textContent).toContain("Яйцо дракона");
    expect(row.textContent).toContain("на себя");
  });

  it("индикатор фаз на доске показывает каст-предпросмотр (фаза 2), отмена возвращает фазу 1", () => {
    const game = eggGame(10);
    const { el, dispatch } = mountGame(game);
    const cell = () => el.querySelector('[data-square="h1"]')!;
    expect(cell().querySelector('[data-testid="piece-phase"]')!.getAttribute("data-phase")).toBe("1");

    act(() => abilityButton(el).click());
    expect(cell().querySelector('[data-testid="piece-phase"]')!.getAttribute("data-phase")).toBe("2");

    // Снимаем каст крестиком в «Сборке хода».
    act(() => el.querySelector<HTMLButtonElement>(".pending-list button")!.click());
    expect(cell().querySelector('[data-testid="piece-phase"]')!.getAttribute("data-phase")).toBe("1");
    expect(castCounter(el)).toContain("0/2");

    // Повторный клик по кнопке способности тоже снимает каст.
    act(() => abilityButton(el).click());
    expect(castCounter(el)).toContain("1/2");
    act(() => el.querySelector<HTMLButtonElement>(".ability-button")!.click());
    expect(castCounter(el)).toContain("0/2");
    expect(el.querySelector(".ability-button.armed")).toBeNull();
    expect(dispatch).toBeTruthy();
  });

  it("после подтверждения хода яйцо в фазе 2, мана списана на 9", () => {
    const game = eggGame(10);
    // Каст: цель не нужна — движок принимает каст без поля target.
    const result = applyTurn(game, {
      casts: [{ pieceId: "egg", abilityId: "awakening" }],
      move: { pieceId: "wc", to: "a2" },
    });
    expect(result.ok, result.ok ? "" : result.error.code).toBe(true);
    if (!result.ok) return;
    expect(result.state.pieces.find((p) => p.id === "egg")!.phase).toBe(2);
    expect(result.state.mana.white).toBe(1);
    // Контракт: target = клетка фигуры тоже валиден.
    const withSquare = applyTurn(game, {
      casts: [{ pieceId: "egg", abilityId: "awakening", target: "h1" }],
      move: { pieceId: "wc", to: "a2" },
    });
    expect(withSquare.ok, withSquare.ok ? "" : withSquare.error.code).toBe(true);
  });

  it("при мане 8 кнопка «Пробуждение» заблокирована (нужно 9)", () => {
    const { el } = mountGame(eggGame(8));
    expect(abilityButton(el).disabled).toBe(true);
    expect(abilityButton(el).textContent).toContain("9");
    expect(hint(el)).toContain("Недостаточно маны");
  });

  it("фаза 2: кнопка предлагает «Превращение», а не «Пробуждение»", () => {
    const { el } = mountGame(eggGame(10, 2));
    expect(abilityButton(el).textContent).toContain("Превращение");
    expect(abilityButton(el).textContent).not.toContain("Пробуждение");
  });
});

describe("Board-способности не изменились", () => {
  it("«Выстрел» лучника по-прежнему входит в режим выбора цели", () => {
    const game = createTestState(
      [
        { id: "wc", type: "commander", color: "white", square: "a1" },
        { id: "archer", type: "archer", color: "white", square: "d4" },
        { id: "bc", type: "commander", color: "black", square: "h8" },
        { id: "bp", type: "pawn", color: "black", square: "g7" },
      ],
      { mana: { white: 5, black: 0 } },
    );
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    function Host() {
      const [s, d] = useReducer(reducer, { pending: [], targeting: false, selected: "archer" });
      return createElement(Game, {
        game,
        pending: s.pending,
        move: null,
        selected: s.selected,
        targeting: s.targeting,
        lastEvents: [],
        previous: null,
        captures: 0,
        castCount: 0,
        handoff: false,
        passEnabled: false,
        select: (value) => d({ type: "select", value }),
        setTargeting: (value) => d({ type: "target", value }),
        addCast: (value) => d({ type: "cast", value }),
        removeCast: (index) => d({ type: "remove", index }),
        chooseMove: () => undefined,
        clear: () => d({ type: "remove", index: 0 }),
        commit: () => undefined,
        continueTurn: () => undefined,
        togglePass: () => undefined,
        exit: () => undefined,
        rematch: () => undefined,
      });
    }
    act(() => root!.render(createElement(Host)));
    const button = abilityButton(host);
    expect(button.getAttribute("data-self-target")).toBeNull();
    act(() => button.click());
    // Кнопка включила режим выбора цели: подсказка и кольца целей на доске.
    expect(hint(host)).toContain("Выберите цель на доске");
    expect(host.querySelectorAll(".cast-target").length).toBeGreaterThan(0);
    // Каст ещё НЕ зарегистрирован — ждём клика по цели.
    expect(castCounter(host)).toContain("0/2");
  });
});
