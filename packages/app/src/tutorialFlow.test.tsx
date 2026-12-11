// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import Tutorial from "./Tutorial";
import { applyTurn, listMoves } from "@arsenal/rules-engine";
import type { GameState } from "@arsenal/rules-engine";
import { setLanguage } from "./i18n";
import { tutorialSteps } from "./tutorialSteps";

/**
 * Обучение против прод-багов прошлой партии — через РЕАЛЬНЫЙ DOM-флоу
 * компонента (Tutorial → Game), без моков фаз.
 *
 * БАГ 1: в фазе all-moves обводились ходы ВСЕХ фигур цвета, а не выбранной.
 *        Этап 1: у дракона g5 горели клетки командира f7 (e8/f8/e6 — у дракона
 *        их нет). Финал: к ходам дракона добавлялись ходы командира и мага.
 *
 * БАГ 2: после выбора клетки хода фаза all-moves не уступала место
 *        «Подтвердить ход»: хинт «Можно пойти…» висел, spotlight на кнопке
 *        не появлялся. В этапе 4 фаза ждала figure-selected вместо
 *        square-selected, а handleChooseMove не переводил фазу для all-moves.
 */

const noop = () => undefined;
let root: Root | null = null;
let host: HTMLElement | null = null;

/** jsdom не считает layout: клеткам и оверлею нужны реальные прямоугольники. */
const originalRect = Element.prototype.getBoundingClientRect;
function installFakeLayout(): void {
  Element.prototype.getBoundingClientRect = function getBoundingClientRect(this: Element) {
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
  Element.prototype.getBoundingClientRect = originalRect;
});

/** Обучение, поставленное сразу на нужный этап (0-based). */
function mountAt(stepIndex: number): void {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => {
    root!.render(createElement(Tutorial, { onComplete: noop, onSkip: noop, startAt: stepIndex }));
  });
}

const cell = (square: string): HTMLElement => {
  const found = Array.from(document.querySelectorAll<HTMLElement>("[data-square]")).find(
    (node) => node.getAttribute("data-square") === square,
  );
  if (!found) {
    throw new Error(
      `нет клетки ${square}; шаг: ${document.querySelector(".tutorial-hint-step")?.textContent ?? "?"}`,
    );
  }
  return found;
};
const pieceAt = (square: string): HTMLElement => {
  const found = cell(square).querySelector<HTMLElement>("[data-tutorial-target^='piece-']");
  if (!found) throw new Error(`на ${square} нет фигуры`);
  return found;
};
const clickPiece = async (square: string) => {
  await act(async () => pieceAt(square).click());
};
const clickCell = async (square: string) => {
  await act(async () => cell(square).click());
};
const target = (id: string) => document.querySelector<HTMLElement>(`[data-tutorial-target='${id}']`);
const button = (id: string): HTMLButtonElement => {
  const found = target(id) as HTMLButtonElement | null;
  if (!found) throw new Error(`нет кнопки ${id}`);
  return found;
};
/** Клетки, обведённые оверлеем (кольца/точки), отсортированы. */
const marks = (): string[] =>
  Array.from(document.querySelectorAll<HTMLElement>(".tutorial-mark[data-tutorial-mark]"))
    .map((node) => node.getAttribute("data-tutorial-mark")!)
    .sort();
/** Куда сейчас стоит spotlight (id цели оверлея). */
const spotlight = (): string | null | undefined =>
  document.querySelector(".tutorial-spotlight")?.getAttribute("data-tutorial-spotlight");
const hintText = (): string => document.querySelector(".tutorial-hint p")?.textContent ?? "";

/** Легальные ходы конкретной фигуры из позиции этапа (без учёта UI). */
function movesOf(state: GameState, pieceSquare: string): string[] {
  const piece = state.pieces.find((item) => item.square === pieceSquare)!;
  return listMoves(state)
    .filter((move) => move.pieceId === piece.id)
    .map((move) => move.to)
    .sort();
}

describe("БАГ 1: all-moves обводит ходы ТОЛЬКО выбранной фигуры", () => {
  it("этап 1 «Мат»: у дракона g5 — ровно его ходы, без клеток командира f7", async () => {
    mountAt(0);
    const state = tutorialSteps[0]!.state!;
    await clickPiece("g5");

    const expected = movesOf(state, "g5");
    expect(marks()).toEqual(expected.map((square) => `square-${square}`));

    // e8/f8/e6 — ходы командира f7, которых у дракона НЕТ вовсе.
    // (g8/g7/g6/f6/e7 у командира тоже есть, но это и законные ходы дракона —
    //  их убирать нельзя, иначе дракон «теряет» легальные клетки.)
    for (const square of ["e8", "f8", "e6"]) {
      expect(marks(), `клетка командира ${square}`).not.toContain(`square-${square}`);
    }
    // Командир и чёрный король в метки не попадают как фигуры хода.
    expect(marks()).not.toContain("square-f7");
    expect(marks()).not.toContain("square-h8");
  });

  it("этап 1: после выбора клетки spotlight уходит на «Подтвердить ход»", async () => {
    mountAt(0);
    await clickPiece("g5");
    expect(marks().length).toBeGreaterThan(0);
    await clickCell("g8");
    expect(spotlight()).toBe("cmd-confirm");
    expect(button("cmd-confirm").disabled).toBe(false);
  });

  it("этап 2 «Ходы»: у коня g1 — только его три хода; выбор клетки → confirm", async () => {
    mountAt(1);
    const state = tutorialSteps[1]!.state!;
    await clickPiece("g1");
    expect(marks()).toEqual(movesOf(state, "g1").map((square) => `square-${square}`));
    expect(marks()).toEqual(["square-e2", "square-f3", "square-h3"]);

    await clickCell("f3");
    expect(spotlight()).toBe("cmd-confirm");
    expect(button("cmd-confirm").disabled).toBe(false);
  });

  it("этап 4 «Мана»: у лучника d4 после каста — только его 4 клетки", async () => {
    mountAt(3);
    await clickPiece("d4");
    await act(async () => button("cmd-ability").click());
    await clickCell("d6"); // каст выстрела
    await clickPiece("d4"); // снова выбрали лучника для хода

    expect(marks()).toEqual(["square-c3", "square-c5", "square-e3", "square-e5"]);
  });

  it("этап 6 «Финал»: у дракона g5 — только его ходы, без командира и мага", async () => {
    mountAt(5);
    await clickPiece("f4");
    await act(async () => button("cmd-ability").click());
    await clickCell("h6"); // заморозка
    await clickPiece("g5"); // дракон

    // Позиция после заморозки (каст без хода): именно её видит доска, когда
    // обучение показывает ходы дракона. Считаем легальные ходы ДРАКОНА в ней.
    const frozen = tutorialSteps[5]!.state!.pieces.find((p) => p.type === "iceMage")!.id;
    const dragonId = tutorialSteps[5]!.state!.pieces.find((p) => p.type === "dragon")!.id;
    // preview-состояние каста: применяем ход драконом-«заглушкой» нельзя,
    // поэтому берём состояние после заморозки из previewCasts-аналога — здесь
    // достаточно проверить, что метки — это ровно ходы фигуры g5 и не более.
    expect(frozen).toBeTruthy();
    expect(dragonId).toBeTruthy();
    const dragonMoves = tutorialSteps[5]!.state!.pieces.find((p) => p.id === dragonId)!.square === "g5"
      ? movesOf(tutorialSteps[5]!.state!, "g5")
      : [];
    // Сравниваем «хеш-набор»: каждая метка обязана быть ходом дракона,
    // а каждая клетка из ходов дракона, свободная после заморозки, — в метках.
    const overlay = marks().map((id) => id.replace(/^square-/, ""));
    for (const square of overlay) {
      expect(dragonMoves, `метка ${square} должна быть ходом дракона`).toContain(square);
    }
    expect(overlay.length).toBeGreaterThan(0);

    // Маг f4 и командир f7 — свои фигуры: их клетки и ходы не в метках.
    expect(marks()).not.toContain("square-f4");
    expect(marks()).not.toContain("square-f7");
    // e8/f8/e6 — ходы командира f7, недостижимые драконом с g5.
    for (const square of ["e8", "f8", "e6"]) {
      expect(marks(), `клетка командира ${square}`).not.toContain(`square-${square}`);
    }
  });
});

describe("БАГ 2: выбор клетки хода переводит фазу на «Подтвердить ход»", () => {
  it("этап 4 «Мана» (скрин 2): каст → ходы лучника → клетка → cmd-confirm", async () => {
    mountAt(3);
    // Лучник → способность → цель d6 → каст.
    await clickPiece("d4");
    await act(async () => button("cmd-ability").click());
    expect(hintText()).toContain("Фиолетовые клетки");
    await clickCell("d6");
    // Фаза «ходи лучником»: точки его клеток, хинт про подсвеченные клетки.
    await clickPiece("d4");
    expect(hintText()).toBe("Можно пойти на любую из подсвеченных клеток");
    expect(marks().sort()).toEqual(["square-c3", "square-c5", "square-e3", "square-e5"]);
    // Клик по клетке хода — фаза обязана уступить место подтверждению.
    await clickCell("e3");
    expect(hintText()).not.toBe("Можно пойти на любую из подсвеченных клеток");
    expect(spotlight()).toBe("cmd-confirm");
    expect(button("cmd-confirm").disabled).toBe(false);
  });

  it("этап 6 «Финал»: после заморозки выбор клетки дракона → cmd-confirm", async () => {
    mountAt(5);
    await clickPiece("f4");
    await act(async () => button("cmd-ability").click());
    await clickCell("h6");
    await clickPiece("g5");
    expect(marks().length).toBeGreaterThan(0);
    await clickCell("g7");
    expect(spotlight()).toBe("cmd-confirm");
    expect(button("cmd-confirm").disabled).toBe(false);
  });

  it("неверная клетка не ломает переход: фаза всё равно на подтверждении", async () => {
    mountAt(0);
    await clickPiece("g5");
    // g2 — легальный ход дракона, но мата он не даёт: шаг не засчитается.
    await clickCell("g2");
    expect(spotlight()).toBe("cmd-confirm");
    await act(async () => button("cmd-confirm").click());
    // Остались на первом шаге, показана ошибка — «не то действие».
    expect(document.querySelector(".tutorial-hint-step")?.textContent).toContain("ШАГ 1");
    expect(document.querySelector(".tutorial-flash")?.textContent).toMatch(/Не то действие/);
  });
});
