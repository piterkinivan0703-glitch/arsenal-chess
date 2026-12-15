// @vitest-environment jsdom
import { act, createElement, useReducer } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestState } from '@arsenal/rules-engine';
import type { GameState } from '@arsenal/rules-engine';
import { DEFAULT_GAME_COSMETICS, getCosmeticItem } from '@arsenal/cosmetics';
import type { GameCosmetics } from '@arsenal/cosmetics';
import { appReducer, initialAppState } from './App';
import Game from './Game';
import { setLanguage } from './i18n';

let root: Root | null = null;
let host: HTMLElement;
const noop = () => undefined;
const game = () => createTestState([
  { id: 'wc', type: 'commander', color: 'white', square: 'a1' },
  { id: 'a', type: 'pawn', color: 'white', square: 'b2' },
  { id: 'b', type: 'pawn', color: 'white', square: 'c2' },
  { id: 'archer', type: 'archer', color: 'white', square: 'd4' },
  { id: 'enemy', type: 'pawn', color: 'black', square: 'c5' },
  { id: 'bc', type: 'commander', color: 'black', square: 'h8' },
], { turn: 'white', mana: { white: 5, black: 0 } });

function mount(state: GameState = game(), cosmetics?: GameCosmetics): HTMLElement {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  function Harness() {
    const [s, dispatch] = useReducer(appReducer, { ...initialAppState, screen: 'game' as const, game: state, pending: [], move: null, selected: null, targeting: false });
    return createElement(Game, {
      game: s.game!, pending: s.pending, move: s.move, selected: s.selected, targeting: s.targeting, cosmetics,
      lastEvents: [], previous: null, captures: 0, castCount: 0, handoff: false, passEnabled: false,
      select: value => dispatch({ type: 'select', value }),
      setTargeting: value => dispatch({ type: 'target', value }),
      addCast: value => dispatch({ type: 'cast', value }),
      removeCast: index => dispatch({ type: 'remove', index }),
      chooseMove: value => dispatch({ type: 'move', value }),
      playMove: value => { dispatch({type:'move',value}); dispatch({type:'commit'}); },
      clear: () => dispatch({ type: 'clear' }),
      commit: () => dispatch({ type: 'commit' }),
      continueTurn: noop, togglePass: noop, exit: noop, rematch: noop,
    });
  }
  act(() => root!.render(createElement(Harness)));
  return host;
}

const square = (sq: string) => host.querySelector<HTMLButtonElement>(`[data-square="${sq}"]`)!;
const click = (element: HTMLElement) => act(() => element.click());
const confirm = () => host.querySelector<HTMLButtonElement>('.confirm')!;
const panel = () => host.querySelector('.pending-panel')!;

beforeEach(() => {
  window.localStorage.setItem("confirmMoveEnabled", "true");
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  setLanguage('ru');
});
afterEach(() => {
  window.localStorage.removeItem("confirmMoveEnabled");
  if (root) act(() => root!.unmount());
  host?.remove();
  root = null;
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = false;
});

describe('предпросмотр во время партии', () => {
  it('использует экипированные формы и текущую применённую тему', () => {
    const item = getCosmeticItem('figures-fantasy')!;
    const theme = getCosmeticItem('site-ocean')!;
    document.documentElement.dataset.theme = theme.id;
    try {
      mount(game(), {...DEFAULT_GAME_COSMETICS, figures:item.figures!, figureShapes:item.shapes!, figurePalette:item.figurePalette!});
      click(host.querySelector<HTMLButtonElement>('[data-testid="game-preview-open"]')!);
      const dialog = host.querySelector('[data-testid="preview-modal"]')!;
      expect(dialog.querySelectorAll('.glyph[data-shapes="fantasy"]')).toHaveLength(22);
      expect(dialog.innerHTML).toContain(item.figurePalette!.amber.bodyStart);
      expect(dialog.querySelector<HTMLElement>('[data-testid="preview-theme"]')!.style.getPropertyValue('--accent')).toBe(theme.siteTheme!.accent);
    } finally { delete document.documentElement.dataset.theme; }
  });

  it('в шапке открывает фигуры и тему, закрывает без изменения хода', () => {
    mount();
    const trigger = host.querySelector<HTMLButtonElement>('[data-testid="game-preview-open"]')!;
    expect(trigger.closest('.game-heading')).not.toBeNull();
    const before = host.querySelector('.game-board')!.innerHTML;
    act(() => {trigger.focus(); trigger.click();});
    const dialog = host.querySelector('[data-testid="preview-modal"]')!;
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(dialog.querySelectorAll('[data-testid="preview-figure"]')).toHaveLength(11);
    expect(dialog.querySelector('[data-testid="preview-theme"]')).not.toBeNull();
    click(host.querySelector<HTMLButtonElement>('[data-testid="preview-close"]')!);
    expect(document.activeElement).toBe(trigger);
    expect(host.querySelector('.game-board')!.innerHTML).toBe(before);
    expect(confirm().disabled).toBe(true);
  });
});

describe('мобильная панель хода: DOM и управление', () => {
  it('секции и единственная кнопка подтверждения сохранены, отмена работает', () => {
    mount();
    const aside = host.querySelector('.game-aside')!;
    expect([...aside.children].map(el => el.className)).toEqual(['turn-card', 'selected-panel', 'pending-panel', 'manual-handoff', 'pass-toggle']);
    expect(host.querySelectorAll('.confirm')).toHaveLength(1);
    expect(confirm().textContent).toContain('Подтвердить ход');
    expect(panel().textContent).toContain('СБОРКА ХОДА');
    expect(confirm().disabled).toBe(true);
    click(square('b2')); click(square('b3'));
    expect(confirm().disabled).toBe(false);
    click(panel().querySelector<HTMLButtonElement>('.cancel-turn')!);
    expect(confirm().disabled).toBe(true);
  });
});

describe('выбор фигуры и сборка хода', () => {
  it('другая своя фигура сбрасывает клетку и подсветку; новый ход активирует кнопку', () => {
    mount();
    click(square('b2')); click(square('b3'));
    expect(panel().textContent).toContain('B3');
    expect(square('b3').classList.contains('move-chosen')).toBe(true);
    expect(confirm().disabled).toBe(false);
    click(square('c2'));
    expect(panel().textContent).not.toContain('B3');
    expect(square('b3').classList.contains('move-chosen')).toBe(false);
    expect(confirm().disabled).toBe(true);
    expect(square('c2').classList.contains('selected')).toBe(true);
    click(square('c3'));
    expect(panel().textContent).toContain('C3');
    expect(panel().textContent).not.toContain('B3');
    expect(confirm().disabled).toBe(false);
  });

  it('повторный клик по выбранной фигуре сохраняет сборку', () => {
    mount();
    click(square('b2')); click(square('b3')); click(square('b2'));
    expect(panel().textContent).toContain('B3');
    expect(square('b3').classList.contains('move-chosen')).toBe(true);
    expect(confirm().disabled).toBe(false);
  });

  it('пустые и недоступные вражеские клетки не сбрасывают сборку', () => {
    mount();
    click(square('e4'));
    expect(confirm().disabled).toBe(true);
    click(square('b2')); click(square('b3'));
    click(square('e4')); click(square('h8'));
    expect(panel().textContent).toContain('B3');
    expect(square('b2').classList.contains('selected')).toBe(true);
    expect(confirm().disabled).toBe(false);
  });

  it('касты и предпросмотр отменяются при смене фигуры', () => {
    mount();
    click(square('d4'));
    click(host.querySelector<HTMLButtonElement>('.ability-button')!);
    click(square('c5'));
    expect(panel().textContent).toContain('Выстрел');
    expect(confirm().disabled).toBe(true); // Движок требует также ход.
    click(square('b2'));
    expect(panel().textContent).not.toContain('Выстрел');
    expect(confirm().disabled).toBe(true);
    expect(square('c5').querySelector('[data-piece="pawn"]')).not.toBeNull();
  });

  it('drag-and-drop другой фигуры сбрасывает старую клетку и выбирает новую', () => {
    mount();
    click(square('b2')); click(square('b3'));
    const event = new Event('drop', { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'dataTransfer', { value: { getData: () => 'b' } });
    act(() => square('c3').dispatchEvent(event));
    expect(panel().textContent).not.toContain('B3');
    expect(panel().textContent).toContain('C3');
    expect(square('b3').classList.contains('move-chosen')).toBe(false);
    expect(confirm().disabled).toBe(false);
  });

  it('очистка через существующую кнопку работает как прежде', () => {
    mount();
    click(square('b2')); click(square('b3'));
    click(host.querySelector<HTMLButtonElement>('.cancel-turn')!);
    expect(panel().textContent).not.toContain('B3');
    expect(confirm().disabled).toBe(true);
  });
});


it('без настройки сразу применяет ход на доске', () => {
  localStorage.removeItem('confirmMoveEnabled');
  mount();
  expect(host.querySelector('.confirm')).toBeNull();
  click(square('b2')); click(square('b3'));
  expect(square('b3').querySelector('[data-piece="pawn"]')).not.toBeNull();
  expect(square('b2').querySelector('[data-piece="pawn"]')).toBeNull();
});

describe('выбор способности и ручная передача', () => {
  it('подсвечивает законные цели, блокирует ход и позволяет отменить выбор', () => {
    mount();
    click(square('d4'));
    click(host.querySelector<HTMLButtonElement>('.ability-button')!);
    expect(square('c5').className).toContain('ability-target-active');
    click(square('b2'));
    expect(host.querySelector('.cancel-ability')).not.toBeNull();
    expect(confirm().disabled).toBe(true);
    click(host.querySelector<HTMLButtonElement>('.cancel-ability')!);
    click(square('b2')); click(square('b3'));
    expect(confirm().disabled).toBe(false);
  });
  it('открывает и закрывает ручной экран передачи', () => {
    mount();
    click(host.querySelector<HTMLButtonElement>('.manual-handoff')!);
    expect(host.querySelector('.handoff')?.textContent).toContain('Передайте телефон противнику');
    click(host.querySelector<HTMLButtonElement>('.handoff .primary')!);
    expect(host.querySelector('.handoff')).toBeNull();
  });
});
