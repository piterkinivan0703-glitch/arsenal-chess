/**
 * Режим просмотра фигур на доске партии (Кодекс).
 * Чистая логика без обращения к GameState: различает обычный выбор для хода,
 * long-press (500 мс на тач/перо), правый клик и режим «?».
 */

export const LONG_PRESS_MS = 500;
export const LONG_PRESS_TOLERANCE_PX = 10;
export const CLICK_SUPPRESS_WINDOW_MS = 900;

export interface Point {
  x: number;
  y: number;
}

export interface SuppressMark {
  square: string;
  expiresAt: number;
}

/** Превращённый ферзь открывает статью пехотинца (там описано превращение в ферзя). */
export function codexPieceId(pieceType: string): string {
  return pieceType === 'queen' ? 'pawn' : pieceType;
}

/** Long-press — для тача и пера; на мыши используется ПКМ, чтобы не ломать drag&drop. */
export function shouldTrackLongPress(pointerType: string, hasPiece: boolean): boolean {
  return hasPiece && pointerType !== 'mouse';
}

export function isBeyondTolerance(
  start: Point,
  next: Point,
  tolerance = LONG_PRESS_TOLERANCE_PX,
): boolean {
  return Math.abs(next.x - start.x) > tolerance || Math.abs(next.y - start.y) > tolerance;
}

export type SquareClickIntent =
  | { kind: 'suppress' }
  | { kind: 'inspect'; pieceType: string }
  | { kind: 'play' };

/** Что делать при обычном click по клетке: подавить после long-press / открыть справку / играть. */
export function resolveSquareClick(options: {
  square: string;
  pieceType?: string;
  inspectMode: boolean;
  suppress: SuppressMark | null;
  now: number;
}): { intent: SquareClickIntent; suppress: SuppressMark | null } {
  const { square, pieceType, inspectMode, suppress, now } = options;
  const activeSuppress = suppress && now <= suppress.expiresAt ? suppress : null;
  if (activeSuppress && activeSuppress.square === square) {
    return { intent: { kind: 'suppress' }, suppress: null };
  }
  if (inspectMode) {
    return {
      intent: pieceType ? { kind: 'inspect', pieceType } : { kind: 'suppress' },
      suppress: activeSuppress,
    };
  }
  return { intent: { kind: 'play' }, suppress: activeSuppress };
}

interface ActivePress {
  start: Point;
  timer: ReturnType<typeof setTimeout>;
}

export interface LongPressTracker {
  start: (input: {
    square: string;
    pieceType?: string;
    pointerType: string;
    point: Point;
  }) => void;
  move: (point: Point) => void;
  cancel: () => void;
  getSuppress: () => SuppressMark | null;
  setSuppress: (mark: SuppressMark | null) => void;
}

export function createLongPressTracker(
  onTrigger: (pieceType: string, square: string) => void,
  now: () => number = () => Date.now(),
): LongPressTracker {
  let active: ActivePress | null = null;
  let suppress: SuppressMark | null = null;
  const cancel = (): void => {
    if (active) clearTimeout(active.timer);
    active = null;
  };
  return {
    start({ square, pieceType, pointerType, point }) {
      cancel();
      if (!shouldTrackLongPress(pointerType, Boolean(pieceType)) || !pieceType) return;
      active = {
        start: point,
        timer: setTimeout(() => {
          active = null;
          suppress = { square, expiresAt: now() + CLICK_SUPPRESS_WINDOW_MS };
          onTrigger(pieceType, square);
        }, LONG_PRESS_MS),
      };
    },
    move(point) {
      if (active && isBeyondTolerance(active.start, point)) cancel();
    },
    cancel,
    getSuppress: () => suppress,
    setSuppress: (mark) => {
      suppress = mark;
    },
  };
}
