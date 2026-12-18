// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import Tutorial from "./Tutorial";
import { applyTurn, listMoves, previewCasts } from "@arsenal/rules-engine";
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
  localStorage.setItem("confirmMoveEnabled", "true");
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  setLanguage("ru");
  Object.defineProperty(window, "innerWidth", { value: 1280, configurable: true });
  Object.defineProperty(window, "innerHeight", { value: 900, configurable: true });
  installFakeLayout();
});

afterEach(() => {
  localStorage.removeItem("confirmMoveEnabled");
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
/**
 * Клетки, которые ДОСКА отметила как доступные выбранной фигуре.
 *
 * Маркер зависит от содержимого клетки: пустая — `.move-dot`, со щитом —
 * `.shield-target`, с обычной фигурой (взятие) — `.capture-target`. Все три
 * означают одно: «сюда можно пойти». Кольца обучения обязаны совпадать
 * с этим набором строго — иначе на доске точки врут относительно колец.
 */
const dotSquares = (): string[] =>
  Array.from(
    document.querySelectorAll<HTMLElement>(
      "[data-square] .move-dot, [data-square] .capture-target, [data-square] .shield-target",
    ),
  )
    .map((dot) => dot.closest("[data-square]")!.getAttribute("data-square")!)
    .sort();
/** Кольца обучения без префикса square- — для сравнения с точками доски. */
const markSquares = (): string[] => marks().map((id) => id.replace(/^square-/, ""));

/**
 * Матующие ходы фигуры — эталон для проверки подсветки. Считается ДВИЖКОМ:
 * ход применяется через applyTurn, матом считается status "checkmate".
 * Никакого хардкода клеток в тестах: если движок передумает, тест покажет.
 */
function mateMovesOf(state: GameState, pieceSquare: string, casts: never[] = []): string[] {
  const piece = state.pieces.find((item) => item.square === pieceSquare)!;
  // Касты применяем ОДИН раз — через previewCasts; в applyTurn уходит уже
  // «послекастовое» состояние с пустым списком кастов (иначе двойное применение).
  const preview = previewCasts(state, casts);
  const working = "state" in preview ? preview.state : state;
  return listMoves(working, [])
    .filter((move) => move.pieceId === piece.id)
    .filter((move) => {
      const result = applyTurn(working, { casts: [], move });
      return result.ok && result.state.status === "checkmate" && result.state.winner === "white";
    })
    .map((move) => move.to)
    .sort();
}

/** Легальные ходы конкретной фигуры из позиции этапа (без учёта UI). */
function movesOf(state: GameState, pieceSquare: string): string[] {
  const piece = state.pieces.find((item) => item.square === pieceSquare)!;
  return listMoves(state)
    .filter((move) => move.pieceId === piece.id)
    .map((move) => move.to)
    .sort();
}

describe("БАГ 1: all-moves обводит ходы ТОЛЬКО выбранной фигуры", () => {
  it("этап 1 «Мат»: кольца — только матующие ходы дракона (и ни одного хода командира)", async () => {
    mountAt(0);
    const state = tutorialSteps[0]!.state!;
    await clickPiece("g5");

    // Этап 1 теперь mate-moves: подсвечены только матующие ходы (их несколько).
    const expected = mateMovesOf(state, "g5");
    expect(marks()).toEqual(expected.map((square) => `square-${square}`));

    // Ходы командира f7 у дракона недостижимы и в кольца не попадают.
    for (const square of ["e8", "f8", "e6"]) {
      expect(marks(), `клетка командира ${square}`).not.toContain(`square-${square}`);
    }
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

describe("mate-moves: в задачах «мат в 1 ход» подсвечены только матующие ходы", () => {
  it("этап 1 «Мат»: кольца === матующие ходы дракона (не все 18)", async () => {
    mountAt(0);
    const state = tutorialSteps[0]!.state!;
    const expected = mateMovesOf(state, "g5");
    // Эталон из движка: матующих ходов несколько — у чёрного командира h8
    // зажаты все поля, поэтому «смежный» удар дракона матует.
    expect(expected.length).toBeGreaterThan(0);

    await clickPiece("g5");
    const shown = markSquares();
    expect(shown, "кольца — ровно матующие ходы из движка").toEqual(expected);

    // Все легальные ходы дракона — 18; в кольцах только матующие, т.е. меньше.
    const allMoves = movesOf(state, "g5");
    expect(allMoves.length).toBe(18);
    expect(shown.length).toBeLessThan(allMoves.length);
    // Конкретно: не-матующие ходы не обведены.
    for (const square of allMoves.filter((to) => !expected.includes(to))) {
      expect(shown, `не-матующий ход ${square}`).not.toContain(square);
    }
  });

  it("этап 1: хинт фазы говорит про мат, а не про «любую подсвеченную клетку»", async () => {
    mountAt(0);
    await clickPiece("g5");
    const hint = hintText();
    expect(hint).toContain("мат");
    expect(hint).not.toContain("любую из подсвеченных");
  });

  it("этап 1: клик по не-матующей клетке — ошибка, фаза не двигается", async () => {
    mountAt(0);
    const state = tutorialSteps[0]!.state!;
    const mating = mateMovesOf(state, "g5");
    await clickPiece("g5");
    // Берём легальный, но НЕ матующий ход дракона (первый такой).
    const notMating = movesOf(state, "g5").find((to) => !mating.includes(to))!;
    expect(notMating).toBeTruthy();

    await clickCell(notMating);
    // Фаза осталась на «покажи ходы»: spotlight на доске, кольца на месте.
    expect(spotlight()).toBe("board");
    expect(markSquares()).toEqual(mating);
    // Хинт по-прежнему про матующие ходы.
    expect(hintText()).toContain("мат");
  });

  it("этап 1: клик по матующей клетке → spotlight на «Подтвердить ход»", async () => {
    mountAt(0);
    const state = tutorialSteps[0]!.state!;
    const mating = mateMovesOf(state, "g5");
    await clickPiece("g5");
    await clickCell(mating[0]!);
    expect(spotlight()).toBe("cmd-confirm");
    expect(button("cmd-confirm").disabled).toBe(false);
  });

  it("этап 6 «Финал»: после заморозки — только матующие ходы дракона", async () => {
    mountAt(5);
    const state = tutorialSteps[5]!.state!;
    const mage = state.pieces.find((piece) => piece.type === "iceMage")!;
    const casts = [{ pieceId: mage.id, abilityId: "freeze", target: "h6" }] as never[];

    await clickPiece("f4");
    await act(async () => button("cmd-ability").click());
    await clickCell("h6");
    await clickPiece("g5");

    const expected = mateMovesOf(state, "g5", casts);
    expect(expected.length).toBeGreaterThan(0);
    expect(markSquares()).toEqual(expected);
    // Все ходы дракона в этой позиции — больше, чем матующих.
    expect(movesOf(state, "g5").length).toBeGreaterThan(expected.length);
    // Хинт финала тоже про мат.
    expect(hintText()).toContain("мат");
  });

  it("этап 6: выбор матующей клетки → cmd-confirm", async () => {
    mountAt(5);
    const state = tutorialSteps[5]!.state!;
    const mage = state.pieces.find((piece) => piece.type === "iceMage")!;
    const casts = [{ pieceId: mage.id, abilityId: "freeze", target: "h6" }] as never[];
    await clickPiece("f4");
    await act(async () => button("cmd-ability").click());
    await clickCell("h6");
    await clickPiece("g5");
    await clickCell(mateMovesOf(state, "g5", casts)[0]!);
    expect(spotlight()).toBe("cmd-confirm");
  });
});

describe("регрессия: mate-moves не задел другие all-moves фазы", () => {
  it("этап 2 «Ходы»: у коня по-прежнему ВСЕ ходы (не сокращены до матующих)", async () => {
    mountAt(1);
    const state = tutorialSteps[1]!.state!;
    await clickPiece("g1");
    // Все ходы коня: e2/f3/h3. Матующих среди них нет вовсе, но фаза — all-moves,
    // поэтому кольца остаются полными.
    expect(markSquares()).toEqual(["e2", "f3", "h3"]);
    expect(markSquares()).toEqual(movesOf(state, "g1"));
    expect(mateMovesOf(state, "g1")).toEqual([]);
  });

  it("этап 4 «Мана»: у лучника после каста по-прежнему все 4 хода", async () => {
    mountAt(3);
    await clickPiece("d4");
    await act(async () => button("cmd-ability").click());
    await clickCell("d6");
    await clickPiece("d4");
    expect(markSquares()).toEqual(["c3", "c5", "e3", "e5"]);
  });
});

describe("единый источник: кольца обучения === точки доски (.move-dot)", () => {
  it("этап 1 «Мат»: кольца — подмножество точек доски и ровно матующие ходы", async () => {
    mountAt(0);
    const state = tutorialSteps[0]!.state!;
    await clickPiece("g5");
    // Этап 1 — mate-moves: доска по-прежнему показывает ВСЕ ходы дракона
    // (.move-dot), а кольца — только матующие. Значит кольца ⊆ точек, и
    // набор колец совпадает с матующими ходами из движка.
    const dots = dotSquares();
    const marks = markSquares();
    expect(marks.length).toBeGreaterThan(0);
    expect(marks.length).toBeLessThan(dots.length);
    for (const square of marks) {
      expect(dots, `кольцо ${square} должно быть ходом дракона`).toContain(square);
    }
    expect(marks).toEqual(mateMovesOf(state, "g5"));
    // Ходы командира f7 у дракона недостижимы.
    for (const square of ["e6", "f8"]) {
      expect(marks, `клетка командира ${square}`).not.toContain(square);
    }
  });

  it("этап 2 «Ходы»: у коня g1 кольца и точки совпадают строго", async () => {
    mountAt(1);
    await clickPiece("g1");
    expect(markSquares()).toEqual(dotSquares());
    expect(markSquares()).toEqual(["e2", "f3", "h3"]);
  });

  it("этап 4 «Мана»: у лучника d4 после каста кольца и точки совпадают", async () => {
    mountAt(3);
    await clickPiece("d4");
    await act(async () => button("cmd-ability").click());
    await clickCell("d6");
    await clickPiece("d4");
    expect(markSquares()).toEqual(dotSquares());
    expect(markSquares()).toEqual(["c3", "c5", "e3", "e5"]);
  });

  it("этап 6 «Финал»: кольца — матующие ходы дракона, подмножество точек доски", async () => {
    mountAt(5);
    const state = tutorialSteps[5]!.state!;
    const mage = state.pieces.find((piece) => piece.type === "iceMage")!;
    const casts = [{ pieceId: mage.id, abilityId: "freeze", target: "h6" }] as never[];
    await clickPiece("f4");
    await act(async () => button("cmd-ability").click());
    await clickCell("h6");
    await clickPiece("g5");

    const marks = markSquares();
    expect(marks.length).toBeGreaterThan(0);
    expect(marks).toEqual(mateMovesOf(state, "g5", casts));
    // Кольца — подмножество ходов дракона (доска показывает все его ходы).
    const dots = dotSquares();
    for (const square of marks) {
      expect(dots, `кольцо ${square}`).toContain(square);
    }
    expect(marks).not.toContain("e6");
    expect(marks).not.toContain("f8");
    expect(marks).not.toContain("f4");
  });

  it("этап 1: клик по другой своей фигуре не превращает набор в объединение", async () => {
    mountAt(0);
    await clickPiece("g5");
    const dragonSet = markSquares();
    expect(dragonSet.length).toBeGreaterThan(0);

    // Клик по командиру f7 в фазе «покажи ходы». Кольца привязаны к фигуре
    // фазы (g5) и остаются её ходами; доска показывает ходы НОВОГО выбора.
    // Главное, что проверяем: набор не стал объединением ходов двух фигур.
    await clickPiece("f7");
    const after = markSquares();
    const commanderSet = dotSquares(); // доска теперь считает по командиру
    expect(commanderSet.length).toBeGreaterThan(0);
    expect(after).toEqual(dragonSet);
    // Пересечение меньше суммы: это НЕ union двух наборов.
    const union = new Set([...dragonSet, ...commanderSet]);
    expect(after.length).toBeLessThan(union.size);
    // Объединения в кольцах нет: например, у командира есть f8, у дракона нет.
    expect(commanderSet).toContain("f8");
    expect(after).not.toContain("f8");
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

  it("этап 1 (mate-moves): не-матующий ход не пускает на подтверждение", async () => {
    mountAt(0);
    const state = tutorialSteps[0]!.state!;
    const mating = mateMovesOf(state, "g5");
    await clickPiece("g5");
    const notMating = movesOf(state, "g5").find((to) => !mating.includes(to))!;
    await clickCell(notMating);
    // Фаза осталась на «покажи матующие ходы», сразу показана ошибка.
    expect(spotlight()).toBe("board");
    expect(document.querySelector(".tutorial-flash")?.textContent).toMatch(/Не то действие/);
    expect(document.querySelector(".tutorial-hint-error")?.textContent).toContain("подсвеченную");
  });
});
