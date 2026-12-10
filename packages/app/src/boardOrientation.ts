import type { Color } from "@arsenal/rules-engine";
import { squares } from "./data";

/**
 * Ориентация доски на экране.
 *
 * Инвариант: за кого играет игрок — того фигуры и стартовая зона внизу.
 * Единственное, что меняется, — ПОРЯДОК рендера клеток. Сами ключи остаются
 * алгебраическими (`a1`…`h8`), поэтому валидация армии, подсветка стартовой
 * зоны, drag&drop, список ходов и анимация хода (они привязаны к ключам, а не
 * к индексу в массиве) работают без изменений.
 *
 * `squares` в `data.ts` — белая ориентация: 8-й ряд сверху, файлы a→h.
 * Для чёрных нужен разворот на 180°: первая отрендеренная клетка h1,
 * затем g1 … a1, и так до h8 в правом нижнем углу.
 */

/** Чей вид снизу: `white` — обычная доска, `black` — разворот на 180°. */
export type BoardPerspective = Color;

/**
 * Клетки в порядке рендера (слева-направо, сверху-вниз).
 * Для белых это `squares` как есть, для чёрных — та же сетка наоборот.
 */
export function boardSquaresFor(side: BoardPerspective): string[] {
  return side === "black" ? [...squares].reverse() : squares;
}

/** Подписи рядов сверху вниз: у белых 8→1, у чёрных 1→8. */
export function rankLabelsFor(side: BoardPerspective): number[] {
  return side === "black" ? [1, 2, 3, 4, 5, 6, 7, 8] : [8, 7, 6, 5, 4, 3, 2, 1];
}

/** Подписи файлов слева направо: у белых a→h, у чёрных h→a. */
export function fileLabelsFor(side: BoardPerspective): string[] {
  const files = "abcdefgh".split("");
  return side === "black" ? files.reverse() : files;
}

/**
 * Цвет клетки (i, j) в координатах РЕНДЕРА, а не доски.
 *
 * Шахматная раскраска определяется чётностью `(file + rank)`. При развороте
 * на 180° каждая клетка меняет и файл, и ряд, поэтому сумма остаётся чётной
 * либо нечётной одинаково — достаточно взять чётность индекса в сетке.
 */
export function isDarkSquare(index: number): boolean {
  return (Math.floor(index / 8) + (index % 8)) % 2 === 1;
}

/** Знак переворота для визуальных смещений: +1 у белых, −1 у чёрных. */
export function orientationSign(side: BoardPerspective): 1 | -1 {
  return side === "black" ? -1 : 1;
}

/**
 * Смещение анимации хода в клетках для перевёрнутой доски.
 *
 * `from`/`to` — алгебраические ключи; возвращаются компоненты `--dx/--dy`,
 * которые CSS умножает на размер клетки. Для белых знаки прямые, для чёрных
 * инвертируются по обеим осям (доска повёрнута на 180°).
 */
export function moveDeltaFor(
  side: BoardPerspective,
  from: string,
  to: string,
): { dx: number; dy: number } {
  const sign = orientationSign(side);
  // `|| 0` убирает -0: он не ломает CSS, но делает сравнения в тестах неочевидными.
  const dx = ((from.charCodeAt(0) - to.charCodeAt(0)) * sign) || 0;
  const dy = ((Number(to[1]) - Number(from[1])) * sign) || 0;
  return { dx, dy };
}

/**
 * Цвет моего места в полосках игроков.
 *
 * За доску отвечает `online.myColor`; у бота/хотсита снизу всегда Янтарь —
 * так исторически устроен экран партии (регрессию сломать нельзя).
 */
export function mySideColor(online: { myColor: Color } | null): Color {
  return online ? online.myColor : "white";
}
