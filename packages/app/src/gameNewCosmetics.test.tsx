import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { applyTurn, createTestState } from '@arsenal/rules-engine';
import type { GameState } from '@arsenal/rules-engine';
import {
  DEFAULT_GAME_COSMETICS,
  createAccount,
  equipItem,
  gameCosmetics,
  getCosmeticItem,
  type GameCosmetics,
} from '@arsenal/cosmetics';
import Game from './Game';

const noop = () => undefined;

function testGame(): GameState {
  return createTestState(
    [
      { id: 'white-commander', type: 'commander', color: 'white', square: 'a1' },
      { id: 'black-commander', type: 'commander', color: 'black', square: 'h8' },
      { id: 'black-pawn', type: 'pawn', color: 'black', square: 'g7' },
    ],
    { turn: 'white', mana: { white: 3, black: 2 } },
  );
}

function renderGame(cosmetics: GameCosmetics, override?: Partial<Parameters<typeof Game>[0]>): string {
  return renderToStaticMarkup(
    createElement(Game, {
      game: testGame(),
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
      cosmetics,
      ...override,
    }),
  );
}

/** CSS-переменные доски из inline-стиля (без парсинга всего HTML). */
function boardStyle(html: string): string {
  const match = html.match(/<div class="board game-board[^"]*"[^>]*style="([^"]*)"/);
  return match?.[1] ?? '';
}

describe('Task 34: новая косметика на доске партии', () => {
  it('без косметики inline-стиля доски нет (базовый вид не меняется)', () => {
    const html = renderGame(DEFAULT_GAME_COSMETICS);
    expect(boardStyle(html)).toBe('');
  });

  it('новая доска «Космос» задаёт цвета клеток из каталога', () => {
    const item = getCosmeticItem('board-cosmos')!;
    const html = renderGame({
      ...DEFAULT_GAME_COSMETICS,
      board: item.board!,
      boardId: item.id,
    });
    const style = boardStyle(html);
    expect(style).toContain(item.board!.light);
    expect(style).toContain(item.board!.dark);
    expect(style).toContain(item.board!.accent);
  });

  it('бесплатная цветовая тема перекрашивает доску', () => {
    const item = getCosmeticItem('theme-forest')!;
    const html = renderGame({
      ...DEFAULT_GAME_COSMETICS,
      theme: item.theme!,
      themeId: item.id,
    });
    const style = boardStyle(html);
    expect(style).toContain(item.theme!.light);
    expect(style).toContain(item.theme!.dark);
  });

  it('доска-скин сильнее темы (платная доска перекрывает бесплатную тему)', () => {
    const board = getCosmeticItem('board-sakura')!;
    const theme = getCosmeticItem('theme-mono')!;
    const html = renderGame({
      ...DEFAULT_GAME_COSMETICS,
      board: board.board!,
      boardId: board.id,
      theme: theme.theme!,
      themeId: theme.id,
    });
    const style = boardStyle(html);
    expect(style).toContain(board.board!.light);
    expect(style).not.toContain(theme.theme!.light);
  });

  it('набор фигур «Ниндзя» доходит до глифов на доске', () => {
    const item = getCosmeticItem('figures-ninja')!;
    const html = renderGame({
      ...DEFAULT_GAME_COSMETICS,
      figures: item.figures!,
      figureId: item.id,
      figurePalette: item.figurePalette!,
    });
    expect(html).toContain('data-skin="ninja"');
    expect(html).toContain('data-skinned="true"');
    // Палитра применяется: тёмная сталь из набора в градиенте тела.
    expect(html).toContain(item.figurePalette!.amber.bodyEnd);
  });

  it('старые предметы не сломаны: доска «Графит» и неоновые фигуры работают', () => {
    const board = getCosmeticItem('board-graphite')!;
    const figures = getCosmeticItem('figures-neon')!;
    const html = renderGame({
      ...DEFAULT_GAME_COSMETICS,
      board: board.board!,
      boardId: board.id,
      figures: figures.figures!,
      figureId: figures.id,
    });
    expect(boardStyle(html)).toContain(board.board!.light);
    expect(html).toContain('skin-neon');
    // У старого набора палитры нет — глиф не помечен как skinned.
    expect(html).toContain('data-skinned="false"');
  });

  it('регрессия: color_theme убрана из витрины, но экипированная тема доски работает', () => {
    // Экипировка «как раньше»: тема доски бесплатная, покупать не нужно.
    const account = { ...createAccount('p_test', 0), equipped: {} };
    const equipped = equipItem(account, 'theme-forest');
    expect(equipped.ok).toBe(true);
    if (!equipped.ok) return;

    // Аккаунт → GameCosmetics → доска Game: тема доски применяется.
    const view = gameCosmetics(equipped.account);
    expect(view.themeId).toBe('theme-forest');
    const html = renderGame(view);
    const style = boardStyle(html);
    expect(style).toContain(equipped.item.theme!.light);
    expect(style).toContain(equipped.item.theme!.dark);
  });
});


describe('эффекты реального взятия', () => {
  it.each(['particles','flash','wave','lightning','fire','ice','burst'])('экипированный %s отображается на клетке взятия', effect => {
    const previous = createTestState([
      {id:'wc',type:'commander',color:'white',square:'a1'},
      {id:'wr',type:'queen',color:'white',square:'c3'},
      {id:'bp',type:'pawn',color:'black',square:'c5'},
      {id:'bc',type:'commander',color:'black',square:'h8'},
    ], {turn:'white'});
    const result = applyTurn(previous, {casts:[], move:{pieceId:'wr',to:'c5'}});
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.events.some(e => e.type === 'capture' && e.pieceId === 'bp')).toBe(true);
    const account = {...createAccount('p',1000),owned:[`effect-${effect}`]};
    const equipped = equipItem(account, `effect-${effect}`);
    expect(equipped.ok).toBe(true);
    const html = renderGame(gameCosmetics(equipped.account), {game:result.state,previous,lastEvents:result.events});
    const cell = html.split('data-square="c5"')[1]!.split('</button>')[0]!;
    if (effect === 'particles') expect(cell).toContain('data-testid="capture-particles"');
    else expect(cell).toContain(`fx-${effect}`);
    if (effect === 'lightning') expect(cell).toContain('fill="#FFD700"');
  });
});
