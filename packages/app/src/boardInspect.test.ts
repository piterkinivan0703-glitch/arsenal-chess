import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createGame } from '@arsenal/rules-engine';
import {
  CLICK_SUPPRESS_WINDOW_MS,
  LONG_PRESS_MS,
  codexPieceId,
  createLongPressTracker,
  resolveSquareClick,
} from './boardInspect';
import Game from './Game';
import { makePreset } from './data';

afterEach(() => {
  vi.useRealTimers();
});

describe('Просмотр фигур на доске: long-press 500 мс', () => {
  it('срабатывает ровно после 500 мс удержания тача на фигуре и ставит метку подавления клика', () => {
    vi.useFakeTimers();
    let now = 1000;
    const onTrigger = vi.fn();
    const tracker = createLongPressTracker(onTrigger, () => now);

    tracker.start({ square: 'e7', pieceType: 'archer', pointerType: 'touch', point: { x: 50, y: 60 } });
    vi.advanceTimersByTime(LONG_PRESS_MS - 1);
    expect(onTrigger).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1);
    expect(onTrigger).toHaveBeenCalledWith('archer', 'e7');
    expect(tracker.getSuppress()).toEqual({
      square: 'e7',
      expiresAt: now + CLICK_SUPPRESS_WINDOW_MS,
    });

    // Синтетический click сразу после отпускания подавляется один раз.
    const first = resolveSquareClick({
      square: 'e7',
      pieceType: 'archer',
      inspectMode: false,
      suppress: tracker.getSuppress(),
      now,
    });
    expect(first.intent).toEqual({ kind: 'suppress' });
    expect(first.suppress).toBeNull();

    // Следующий настоящий тап — снова обычный игровой клик.
    const second = resolveSquareClick({
      square: 'e7',
      pieceType: 'archer',
      inspectMode: false,
      suppress: first.suppress,
      now: now + 5,
    });
    expect(second.intent).toEqual({ kind: 'play' });
  });

  it('сдвиг палец больше 10px (скролл) отменяет long-press, малый сдвиг — нет', () => {
    vi.useFakeTimers();
    const onTrigger = vi.fn();
    const tracker = createLongPressTracker(onTrigger, () => 0);

    tracker.start({ square: 'e2', pieceType: 'pawn', pointerType: 'touch', point: { x: 10, y: 10 } });
    tracker.move({ x: 21, y: 10 });
    vi.advanceTimersByTime(LONG_PRESS_MS + 50);
    expect(onTrigger).not.toHaveBeenCalled();

    tracker.start({ square: 'e2', pieceType: 'pawn', pointerType: 'touch', point: { x: 10, y: 10 } });
    tracker.move({ x: 16, y: 18 });
    vi.advanceTimersByTime(LONG_PRESS_MS);
    expect(onTrigger).toHaveBeenCalledTimes(1);
  });

  it('раннее отпускание, отмена и повторное нажатие не дают ложных срабатываний', () => {
    vi.useFakeTimers();
    const onTrigger = vi.fn();
    const tracker = createLongPressTracker(onTrigger, () => 0);

    tracker.start({ square: 'd2', pieceType: 'pawn', pointerType: 'pen', point: { x: 0, y: 0 } });
    vi.advanceTimersByTime(200);
    tracker.cancel();
    vi.advanceTimersByTime(LONG_PRESS_MS);
    expect(onTrigger).not.toHaveBeenCalled();

    tracker.start({ square: 'd2', pieceType: 'pawn', pointerType: 'touch', point: { x: 0, y: 0 } });
    vi.advanceTimersByTime(300);
    tracker.start({ square: 'g7', pieceType: 'knight', pointerType: 'touch', point: { x: 0, y: 0 } });
    vi.advanceTimersByTime(LONG_PRESS_MS);
    expect(onTrigger).toHaveBeenCalledTimes(1);
    expect(onTrigger).toHaveBeenCalledWith('knight', 'g7');
  });

  it('мышь и пустые клетки не запускают long-press (ПКМ обрабатывается отдельно)', () => {
    vi.useFakeTimers();
    const onTrigger = vi.fn();
    const tracker = createLongPressTracker(onTrigger, () => 0);

    tracker.start({ square: 'e1', pieceType: 'commander', pointerType: 'mouse', point: { x: 0, y: 0 } });
    tracker.start({ square: 'e4', pointerType: 'touch', point: { x: 0, y: 0 } });
    vi.advanceTimersByTime(LONG_PRESS_MS + 100);
    expect(onTrigger).not.toHaveBeenCalled();
  });

  it('просроченная метка подавления не «съедает» следующий тап', () => {
    const expired = { square: 'e7', expiresAt: 500 };
    const result = resolveSquareClick({
      square: 'e7',
      pieceType: 'pawn',
      inspectMode: false,
      suppress: expired,
      now: 501,
    });
    expect(result.intent).toEqual({ kind: 'play' });
    expect(result.suppress).toBeNull();
  });
});

describe('Просмотр фигур на доске: режим «?» и карточки типов', () => {
  it('в режиме просмотра клик по любой фигуре открывает справку, по пустой — ничего не делает', () => {
    expect(
      resolveSquareClick({ square: 'e8', pieceType: 'commander', inspectMode: true, suppress: null, now: 0 }).intent,
    ).toEqual({ kind: 'inspect', pieceType: 'commander' });
    expect(
      resolveSquareClick({ square: 'e4', inspectMode: true, suppress: null, now: 0 }).intent,
    ).toEqual({ kind: 'suppress' });
    expect(
      resolveSquareClick({ square: 'e1', pieceType: 'commander', inspectMode: false, suppress: null, now: 0 }).intent,
    ).toEqual({ kind: 'play' });
  });

  it('классические фигуры открывают собственные статьи', () => {
    expect(codexPieceId('queen')).toBe('queen');
    expect(codexPieceId('rook')).toBe('rook');
    expect(codexPieceId('bishop')).toBe('bishop');
    expect(codexPieceId('iceMage')).toBe('iceMage');
    expect(codexPieceId('dragon')).toBe('dragon');
  });

  it('Game рендерит кнопку Справочника и переключатель «?» без открытой модалки', () => {
    const game = createGame(
      { white: makePreset('Классика', 'white'), black: makePreset('Классика', 'black') },
      { weightLimit: 36 },
    );
    const noop = () => undefined;
    const html = renderToStaticMarkup(
      createElement(Game, {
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
      }),
    );
    expect(html).toContain('data-testid="game-codex-open"');
    expect(html).toContain('data-testid="game-inspect-toggle"');
    expect(html).toContain('aria-pressed="false"');
    expect(html).not.toContain('codex-overlay');
  });
});
