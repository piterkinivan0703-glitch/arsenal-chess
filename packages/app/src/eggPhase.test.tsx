import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { createTestState } from '@arsenal/rules-engine';
import type { GameState } from '@arsenal/rules-engine';
import Game from './Game';

const noop = () => undefined;

function render(game: GameState, selected: string | null = null): string {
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

function eggGame(phase: number): GameState {
  return createTestState(
    [
      { id: 'wc', type: 'commander', color: 'white', square: 'a1' },
      { id: 'egg', type: 'egg', color: 'white', square: 'e4', phase },
      { id: 'bc', type: 'commander', color: 'black', square: 'h8' },
    ],
    { mana: { white: 10, black: 0 } },
  );
}

function eggCell(html: string): string {
  const button = html.match(/<button(?=[^>]*data-square="e4")[^>]*>[\s\S]*?<\/button>/)?.[0];
  if (!button) throw new Error('Клетка e4 не найдена.');
  return button;
}

describe('Яйцо дракона: индикатор фазы на доске', () => {
  it('фаза 1: глиф яйца с data-phase=1 и тремя точками, одна активна', () => {
    const cell = eggCell(render(eggGame(1)));
    expect(cell).toContain('data-piece="egg"');
    expect(cell).toContain('data-phase="1"');
    expect(cell).toContain('data-testid="piece-phase"');
    // Три точки фаз (две выключенные + одна активная).
    expect((cell.match(/<i class="on"/g) ?? []).length).toBe(1);
    expect((cell.match(/<i class=""/g) ?? []).length).toBe(2);
    expect(cell).toContain('Фаза 1/3');
  });

  it('фаза 2: индикатор показывает 2/3 и глиф дракончика', () => {
    const cell = eggCell(render(eggGame(2)));
    expect(cell).toContain('data-phase="2"');
    expect(cell).toContain('glyph-egg-hatchling');
    expect((cell.match(/class="on"/g) ?? []).length).toBe(2);
    expect(cell).toContain('Фаза 2/3');
  });

  it('в панели выбранной фигуры видна подпись фазы', () => {
    const html = render(eggGame(2), 'egg');
    expect(html).toContain('Фаза 2');
    expect(html).toContain('Яйцо дракона');
  });

  it('обычная фигура без фаз не получает индикатор', () => {
    const game = createTestState(
      [
        { id: 'wc', type: 'commander', color: 'white', square: 'a1' },
        { id: 'd', type: 'dragon', color: 'white', square: 'e4' },
        { id: 'bc', type: 'commander', color: 'black', square: 'h8' },
      ],
      { mana: { white: 10, black: 0 } },
    );
    const cell = eggCell(render(game));
    expect(cell).not.toContain('data-testid="piece-phase"');
  });

  it('каталог: у яйца три фазы — индикатор считает 3 точки', () => {
    const cell = eggCell(render(eggGame(1)));
    // Итого точек: 3 (две выключенные + одна активная).
    const dots = (cell.match(/<i class="(?:on)?"/g) ?? []).length;
    expect(dots).toBe(3);
  });

  it('индикатор дохода маны показывает +1 за ход (регрессия баланса)', () => {
    const html = render(eggGame(1));
    expect(html).toContain('+1');
    expect(html).not.toContain('+2<');
  });
});
