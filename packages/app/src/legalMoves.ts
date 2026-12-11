import { listMoves } from "@arsenal/rules-engine";
import type { Cast, GameState } from "@arsenal/rules-engine";

/**
 * ЕДИНЫЙ источник истины для «куда может пойти выбранная фигура».
 *
 * Доска партии (Game.tsx, точки .move-dot) и подсветка обучения
 * (tutorialSteps.phaseMarks, кольца .tutorial-mark) раньше считали ходы
 * ДВУМЯ разными путями: доска фильтровала `listMoves()` по id выбранной
 * фигуры, а туториал — по клетке из сценария фазы. Любое расхождение
 * (другое состояние, другой pending, фигура уже ушла с клетки) давало
 * разные наборы клеток: на доске корректные точки, в кольцах — ходы чужих
 * фигур. Теперь расчёт один, и оба ребра используют его.
 *
 * `listMoves()` движка возвращает легальные ходы ВСЕХ фигур цвета, чей ход;
 * эта функция сужает набор до ОДНОЙ фигуры.
 */
export interface LegalMovesSelection {
  /** Клетка выбранной фигуры (как в UI: "g5"). Приоритетный способ. */
  square?: string | null;
  /** Id выбранной фигуры (как хранит панель выбора). Запасной способ. */
  pieceId?: string | null;
}

/**
 * Легальные ходы выбранной фигуры, отсортированные по клетке.
 *
 * Возвращает `null` (а не «все ходы»), если выбрать фигуру не удалось:
 * это принципиально — вызывающий код обязан показать ПУСТО, а не чужие ходы.
 */
export function legalMovesForSelected(
  state: GameState,
  pending: Cast[],
  selection: LegalMovesSelection,
): string[] | null {
  const piece =
    (selection.square
      ? state.pieces.find((item) => item.square === selection.square && item.color === state.turn)
      : undefined) ??
    (selection.pieceId
      ? state.pieces.find((item) => item.id === selection.pieceId && item.color === state.turn)
      : undefined);
  if (!piece) return null;
  return collectMoves(state, pending, piece.id);
}

/** Ходы конкретной фигуры по её id (без резолва выбора). */
export function legalMovesForPiece(
  state: GameState,
  pending: Cast[],
  pieceId: string,
): string[] | null {
  const piece = state.pieces.find((item) => item.id === pieceId);
  if (!piece) return null;
  return collectMoves(state, pending, piece.id);
}

/** Клетки-назначения фигуры, уникальные и отсортированные. */
function collectMoves(state: GameState, pending: Cast[], pieceId: string): string[] {
  return [...new Set(
    listMoves(state, pending)
      .filter((move) => move.pieceId === pieceId)
      .map((move) => move.to),
  )].sort(compareSquares);
}

/** Порядок клеток: по файлу, затем по рангу (a1…h8). */
export function compareSquares(a: string, b: string): number {
  const fa = a.charCodeAt(0) - 97;
  const fb = b.charCodeAt(0) - 97;
  return fa !== fb ? fa - fb : Number(a[1]) - Number(b[1]);
}
