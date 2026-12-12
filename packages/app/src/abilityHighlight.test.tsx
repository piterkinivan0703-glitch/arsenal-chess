import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { createTestState } from '@arsenal/rules-engine';
import type { GameState } from '@arsenal/rules-engine';
import Game from './Game';

const noop = () => undefined;
const ARCHER_ID = 'white-archer';

function archerGame(options: { mana?: number; cooldown?: number } = {}): GameState {
  return createTestState(
    [
      { id: 'white-commander', type: 'commander', color: 'white', square: 'a1' },
      {
        id: ARCHER_ID,
        type: 'archer',
        color: 'white',
        square: 'd4',
        cooldowns: options.cooldown ? { shot: options.cooldown } : {},
      },
      { id: 'black-commander', type: 'commander', color: 'black', square: 'h8' },
      { id: 'black-pawn-nearby', type: 'pawn', color: 'black', square: 'c5' },
      { id: 'black-pawn', type: 'pawn', color: 'black', square: 'g7' },
    ],
    // Выстрел лучника с task 29 стоит 3 маны — для подсветки нужно ≥3.
    { turn: 'white', mana: { white: options.mana ?? 3, black: 2 } },
  );
}

function renderGame(game: GameState, selected: string): string {
  return renderToStaticMarkup(
    createElement(Game, {
      game,
      pending: [],
      move: null,
      selected,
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
}

function squareMarkup(html: string, square: string): string {
  const button = html.match(new RegExp(`<button(?=[^>]*data-square="${square}")[^>]*>[\\s\\S]*?</button>`))?.[0];
  if (!button) throw new Error(`Клетка ${square} не найдена в HTML доски.`);
  return button;
}

function rangeClasses(html: string): string[] {
  return html.match(/class="[^"]*ability-range-[^"]*"/g) ?? [];
}

describe('Подсветка зоны действия способности на доске', () => {
  it('лучник с 3 маной подсвечивает валидную цель ярко, а пустые клетки радиуса — бледно', () => {
    const html = renderGame(archerGame({ mana: 3 }), ARCHER_ID);

    expect(squareMarkup(html, 'g7')).toContain('ability-range-valid');
    expect(squareMarkup(html, 'f6')).toContain('ability-range-empty');
    expect(squareMarkup(html, 'e5')).toContain('ability-range-empty');
    expect(squareMarkup(html, 'e5')).toContain('move-dot');
    expect(squareMarkup(html, 'c5')).toContain('ability-range-valid');
    expect(squareMarkup(html, 'c5')).toContain('capture-target');
  });

  it('лучник видит всю геометрию дальности до 3 клеток по линиям, но не клетки вне линий/дальности', () => {
    const html = renderGame(archerGame({ mana: 3 }), ARCHER_ID);

    for (const square of ['a4', 'g4', 'd1', 'd7', 'b6', 'f2']) {
      expect(squareMarkup(html, square)).toContain('ability-range-empty');
    }
    expect(squareMarkup(html, 'h5')).not.toMatch(/ability-range-(?:valid|empty)/);
    expect(squareMarkup(html, 'h8')).not.toMatch(/ability-range-(?:valid|empty)/);
  });

  it('лучник с маной ниже 3 не получает фиолетовую подсветку', () => {
    const html = renderGame(archerGame({ mana: 2 }), ARCHER_ID);

    expect(rangeClasses(html)).toHaveLength(0);
  });

  it('лучник на перезарядке не получает фиолетовую подсветку', () => {
    const html = renderGame(archerGame({ mana: 3, cooldown: 1 }), ARCHER_ID);

    expect(rangeClasses(html)).toHaveLength(0);
  });

  it('фигура без способности сохраняет обычные зелёные ходы и красные кольца атак', () => {
    const game = createTestState(
      [
        { id: 'white-commander', type: 'commander', color: 'white', square: 'a1' },
        { id: 'white-knight', type: 'knight', color: 'white', square: 'd4' },
        { id: 'black-commander', type: 'commander', color: 'black', square: 'h8' },
        { id: 'black-pawn', type: 'pawn', color: 'black', square: 'e6' },
      ],
      { turn: 'white', mana: { white: 10, black: 2 } },
    );
    const html = renderGame(game, 'white-knight');

    expect(rangeClasses(html)).toHaveLength(0);
    expect(squareMarkup(html, 'c6')).toContain('move-dot');
    expect(squareMarkup(html, 'e6')).toContain('capture-target');
  });

  it('радиус жреца тоже покрывает пустые клетки и подсвечивает доступную фигуру-цель', () => {
    const game = createTestState(
      [
        { id: 'white-commander', type: 'commander', color: 'white', square: 'a1' },
        { id: 'white-priest', type: 'priest', color: 'white', square: 'd4' },
        { id: 'white-pawn', type: 'pawn', color: 'white', square: 'f6' },
        { id: 'black-commander', type: 'commander', color: 'black', square: 'h8' },
      ],
      // Щит жреца с task 29 стоит 4 маны.
      { turn: 'white', mana: { white: 4, black: 2 } },
    );
    const html = renderGame(game, 'white-priest');

    expect(squareMarkup(html, 'f6')).toContain('ability-range-valid');
    expect(squareMarkup(html, 'f5')).toContain('ability-range-empty');
    expect(squareMarkup(html, 'g7')).not.toMatch(/ability-range-(?:valid|empty)/);
  });
});
