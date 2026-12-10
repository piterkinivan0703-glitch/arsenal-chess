// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import {
  boardSquaresFor,
  fileLabelsFor,
  isDarkSquare,
  moveDeltaFor,
  mySideColor,
  orientationSign,
  rankLabelsFor,
} from "./boardOrientation";
import { squares } from "./data";

/**
 * Ориентация доски: у каждого игрока свои фигуры и стартовая зона внизу.
 *
 * Баг, который закрываем: игрок, зашедший за Циан (чёрные), видел доску в
 * белой ориентации — ставил фигуры на ряды 1–2, а стартовая зона чёрных
 * на ряды 7–8. Валидация давала 14 ошибок «фигура вне стартовой зоны»,
 * и играть было нельзя.
 */

describe("boardOrientation: сетка рендера", () => {
  it("у белых порядок обычный: первый квадрат a8, последний h1", () => {
    const board = boardSquaresFor("white");
    expect(board[0]).toBe("a8");
    expect(board[7]).toBe("h8");
    expect(board[56]).toBe("a1");
    expect(board[63]).toBe("h1");
    expect(board).toEqual(squares);
  });

  it("у чёрных доска развёрнута на 180°: первый квадрат h1, последний a8", () => {
    const board = boardSquaresFor("black");
    expect(board[0]).toBe("h1");
    expect(board[7]).toBe("a1");
    expect(board[56]).toBe("h8");
    expect(board[63]).toBe("a8");
  });

  it("порядок у чёрных — ровно обратный белому, тот же набор клеток", () => {
    expect(boardSquaresFor("black")).toEqual([...boardSquaresFor("white")].reverse());
    expect([...boardSquaresFor("black")].sort()).toEqual([...squares].sort());
    expect(boardSquaresFor("black")).toHaveLength(64);
  });

  it("стартовая зона чёрных (ряды 7–8) у них оказывается внизу экрана", () => {
    const board = boardSquaresFor("black");
    // Низ доски — последние два ряда сетки: там обязаны быть ряды 7 и 8.
    const bottomTwoRanks = board.slice(48).map((sq) => Number(sq[1]));
    expect(new Set(bottomTwoRanks)).toEqual(new Set([7, 8]));
    // А верх — ряды 1–2 (зона соперника-белых).
    const topTwoRanks = board.slice(0, 16).map((sq) => Number(sq[1]));
    expect(new Set(topTwoRanks)).toEqual(new Set([1, 2]));
  });

  it("визуальный «нижний левый» у чёрных — это h8 в алгебраических ключах", () => {
    const board = boardSquaresFor("black");
    // Левый столбец сетки: индексы 0, 8, 16, … Самый нижний = индекс 56.
    expect(board[56]).toBe("h8");
  });

  it("подписи рангов: у белых 8→1 сверху вниз, у чёрных 1→8", () => {
    expect(rankLabelsFor("white")).toEqual([8, 7, 6, 5, 4, 3, 2, 1]);
    expect(rankLabelsFor("black")).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    // Подпись всегда совпадает с фактическим рядом в этой строке сетки.
    const board = boardSquaresFor("black");
    rankLabelsFor("black").forEach((label, row) => {
      expect(Number(board[row * 8]![1])).toBe(label);
    });
  });

  it("подписи файлов: у белых a→h, у чёрных h→a, и совпадают с клетками", () => {
    expect(fileLabelsFor("white")).toEqual(["a", "b", "c", "d", "e", "f", "g", "h"]);
    expect(fileLabelsFor("black")).toEqual(["h", "g", "f", "e", "d", "c", "b", "a"]);
    const board = boardSquaresFor("black");
    fileLabelsFor("black").forEach((label, col) => {
      expect(board[col]![0]).toBe(label);
    });
  });
});

describe("boardOrientation: раскраска клеток при перевороте", () => {
  it("шахматная раскраска сохраняется: соседи по строке разного цвета", () => {
    for (const side of ["white", "black"] as const) {
      const board = boardSquaresFor(side);
      for (let i = 0; i < 63; i++) {
        if (i % 8 === 7) continue; // переход на следующую строку
        expect(isDarkSquare(i)).not.toBe(isDarkSquare(i + 1));
      }
    }
  });

  it("цвет угла совпадает в обеих ориентациях (разворот на 180° его не меняет)", () => {
    // a8 светлая, h1 светлая — при развороте h1 встаёт на место a8.
    expect(isDarkSquare(0)).toBe(false);
    expect(isDarkSquare(63)).toBe(false);
  });
});

describe("boardOrientation: анимация хода и полоски игроков", () => {
  it("у белых смещение прямое, у чёрных — инвертированное по обеим осям", () => {
    // Ход e2→e4: вертикальный.
    expect(moveDeltaFor("white", "e2", "e4")).toEqual({ dx: 0, dy: 2 });
    expect(moveDeltaFor("black", "e2", "e4")).toEqual({ dx: 0, dy: -2 });
    // Ход a1→c1: горизонтальный.
    expect(moveDeltaFor("white", "a1", "c1")).toEqual({ dx: -2, dy: 0 });
    expect(moveDeltaFor("black", "a1", "c1")).toEqual({ dx: 2, dy: 0 });
  });

  it("ориентация не меняет модули смещения — только знаки", () => {
    const w = moveDeltaFor("white", "d5", "g2");
    const b = moveDeltaFor("black", "d5", "g2");
    expect(Math.abs(b.dx)).toBe(Math.abs(w.dx));
    expect(Math.abs(b.dy)).toBe(Math.abs(w.dy));
    expect(orientationSign("white")).toBe(1);
    expect(orientationSign("black")).toBe(-1);
  });

  it("моя полоса внизу: онлайн-чёрные — чёрные, бот/хотсит и онлайн-белые — белые", () => {
    expect(mySideColor({ myColor: "black" })).toBe("black");
    expect(mySideColor({ myColor: "white" })).toBe("white");
    expect(mySideColor(null)).toBe("white");
  });
});
