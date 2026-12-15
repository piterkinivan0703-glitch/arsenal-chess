// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// initialAppState вычисляется при импорте App — флаг обучения ставим ДО него.
vi.hoisted(() => {
  window.localStorage.setItem("tutorialCompleted", "true");
});

import App from "./App";
import { armyToPieces, createPreset, getStandardArmy, loadPresets, savePresets } from "./armyPresetsStore";
import { setLanguage } from "./i18n";
import { makePreset } from "./data";

/**
 * Вход в онлайн-режимы из главного меню.
 *
 * Баг с прода: клик «Игра с друзьями» открывал модалку «Пресеты армий»
 * (быстрый выбор колоды) ПЕРЕД лобби. В сети армия выбирается в фазе армии
 * по лимиту комнаты, поэтому выбор до лобби — лишний шаг.
 *
 * Здесь проверяется реальный App: экран, а не только колбэк.
 */

let root: Root | null = null;
let host: HTMLElement | null = null;

function mountApp(): HTMLElement {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => {
    root!.render(createElement(App));
  });
  return host;
}

const click = (el: Element | null | undefined): void => {
  expect(el).not.toBeNull();
  act(() => (el as HTMLElement).click());
};

/** Два пресета — ровно условие, при котором раньше выскакивала модалка. */
function seedTwoPresets(): void {
  savePresets([
    getStandardArmy(),
    createPreset("Вторая", [{ id: "commander", position: "e1" }]),
  ]);
}

beforeEach(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  window.localStorage.clear();
  window.localStorage.setItem("tutorialCompleted", "true");
  setLanguage("ru");
  seedTwoPresets();
});

afterEach(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = false;
  if (root) act(() => root!.unmount());
  if (host) host.remove();
  root = null;
  host = null;
  setLanguage("ru");
  window.localStorage.clear();
});

describe("Шапка", () => {
  it("сохраняет подпись и индикатор, но не содержит кнопку звука", () => {
    const el = mountApp();
    const header = el.querySelector("header.header")!;
    expect(header).not.toBeNull();
    const right = header.querySelector(".header-right")!;
    expect(right.textContent?.trim()).toContain("МЕНЮ");
    expect(right.querySelector(".online-dot")).not.toBeNull();
    expect(header.querySelector("button")).toBeNull();
    expect(header.textContent).not.toContain("♪");
    expect(header.children).toHaveLength(2);
  });
});

describe("App: «Игра с друзьями» при 2+ пресетах", () => {
  it("сразу открывает лобби, модалки пресетов нет", () => {
    const el = mountApp();

    // До клика — меню, модалки нет.
    expect(el.querySelector('[data-testid="preset-picker-card"]')).toBeNull();

    click(el.querySelector('[data-tutorial-target="menu-online"]'));

    // Модалка «Пресеты армий» НЕ появляется.
    expect(el.querySelectorAll('[data-testid="preset-picker-card"]')).toHaveLength(0);
    const picker = el.querySelector(".overlay");
    expect(picker).toBeNull();

    // Открылся лобби: экран входа с формой создания/входа по коду.
    expect(el.textContent).toContain("Создать комнату");
    expect(el.textContent).toContain("ВОЙТИ ПО КОДУ");
  });

  it("последний пресет запоминается (лобби возьмёт его как стартовую армию)", () => {
    const el = mountApp();
    click(el.querySelector('[data-tutorial-target="menu-online"]'));
    // Стандартный пресет — дефолт; главное, что запись есть и валидна.
    expect(window.localStorage.getItem("selectedPresetId")).toBeTruthy();
  });
});

describe("App: «Рейтинг» при 2+ пресетах", () => {
  it("сразу открывает рейтинговый экран, модалки нет", () => {
    const el = mountApp();
    click(el.querySelector('[data-tutorial-target="menu-rated"]'));

    expect(el.querySelectorAll('[data-testid="preset-picker-card"]')).toHaveLength(0);
    // Рейтинговый лобби узнаём по заголовку/кнопке поиска.
    expect(el.textContent).not.toContain("ВОЙТИ ПО КОДУ");
  });
});

describe("App: «Хотсит»", () => {
  it('сначала открывает выбор режима и позволяет отменить без билдера', () => {
    const el = mountApp();
    click(el.querySelector('[data-tutorial-target="menu-hotseat"]'));
    expect(el.querySelector('[data-testid="hotseat-mode-modal"]')).not.toBeNull();
    expect(el.querySelector('.builder')).toBeNull();
    expect(el.querySelectorAll('[data-testid="preset-picker-card"]')).toHaveLength(0);
    click(el.querySelector('[data-testid="hotseat-mode-cancel"]'));
    expect(el.querySelector('[data-testid="hotseat-mode-modal"]')).toBeNull();
    expect(el.querySelector('[data-tutorial-target="menu-hotseat"]')).not.toBeNull();
    expect(el.querySelector('.builder')).toBeNull();
  });

  it('пресеты с перевесом недоступны, подходящие применяются только к активной стороне', () => {
    const types = ['commander','dragon','archer','priest','iceMage','pawn','pawn','pawn','pawn','pawn','pawn','pawn'];
    const heavy = createPreset('Выше 24', types.map((id, i) => ({id, position: `${'abcdefgh'[i % 8]}${i < 8 ? 1 : 2}`})));
    const light = {...getStandardArmy(), weightLimit: 50}; // важен реальный вес, не сохранённый лимит
    savePresets([light, heavy]);
    const el = mountApp();
    click(el.querySelector('[data-tutorial-target="menu-hotseat"]'));
    click(el.querySelector('[data-testid="hotseat-mode-light"]'));
    click(el.querySelector('[data-testid="builder-load-preset"]'));
    const blocked = el.querySelector<HTMLButtonElement>(`[data-testid="preset-picker-card"][data-preset-id="${heavy.id}"]`)!;
    expect(blocked.disabled).toBe(true);
    expect(blocked.textContent).toContain('Превышает лимит режима');
    expect(blocked.title).toContain('Превышает лимит режима');
    click(blocked);
    expect(el.querySelector('.preset-picker-modal')).not.toBeNull();
    const allowed = el.querySelector<HTMLButtonElement>(`[data-testid="preset-picker-card"][data-preset-id="${light.id}"]`)!;
    expect(allowed.disabled).toBe(false);
    click(allowed);
    expect(el.querySelectorAll('.builder-board [data-tutorial-target-piece]').length).toBeGreaterThanOrEqual(8);
    expect((el.querySelector('[data-testid="builder-play"]') as HTMLButtonElement).disabled).toBe(true);
    click(el.querySelectorAll('.side-switch button')[1]);
    expect(el.querySelectorAll('.builder-board [data-tutorial-target-piece]')).toHaveLength(0);
    click(el.querySelector('[data-testid="builder-load-preset"]'));
    click(el.querySelector(`[data-testid="preset-picker-card"][data-preset-id="${light.id}"]`));
    expect((el.querySelector('[data-testid="builder-play"]') as HTMLButtonElement).disabled).toBe(false);
    expect(el.querySelector('[data-testid="builder-hotseat-limit"]')?.textContent).toContain('24');
  });

  it('имя второго игрока вводится на его стороне и видно в переключателе', () => {
    window.localStorage.setItem('arsenal.nickname','Алиса');
    const el=mountApp();
    click(el.querySelector('[data-tutorial-target="menu-hotseat"]'));
    click(el.querySelector('[data-testid="hotseat-mode-light"]'));
    expect(el.querySelectorAll('.side-switch button')[0]?.textContent).toContain('Алиса');
    click(el.querySelectorAll('.side-switch button')[1]);
    const input=el.querySelector<HTMLInputElement>('input[placeholder="Игрок 2"]')!;
    expect(input).toBeTruthy();
    act(()=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(input,'Боб');input.dispatchEvent(new Event('input',{bubbles:true}));});
    expect(el.querySelectorAll('.side-switch button')[1]?.textContent).toContain('Боб');
  });

  it('расстановка, замена и перетаскивание проверяют итоговый вес; автосборки не превышают лимит', () => {
    const el = mountApp();
    click(el.querySelector('[data-tutorial-target="menu-hotseat"]'));
    click(el.querySelector('[data-testid="hotseat-mode-light"]'));
    const auto = el.querySelectorAll('.board-actions button')[0]!;
    click(auto);
    const weight = () => Number(el.querySelector('[data-testid="builder-weight"]')!.textContent!.split('/')[0]);
    expect(weight()).toBeLessThanOrEqual(24);
    const before = el.querySelectorAll('.builder-board [data-tutorial-target-piece]').length;
    click(el.querySelector('[data-tutorial-target="piece-card-dragon"]'));
    click(el.querySelector('[data-square="f2"]'));
    expect(el.querySelector('[data-testid="builder-weight-error"]')?.textContent).toMatch(/вес \d+ > 24/);
    expect(el.querySelectorAll('.builder-board [data-tutorial-target-piece]')).toHaveLength(before);
    const drop = new Event('drop', {bubbles:true,cancelable:true});
    Object.defineProperty(drop, 'dataTransfer', {value:{getData:()=> 'dragon|'}});
    act(() => el.querySelector('[data-square="f2"]')!.dispatchEvent(drop));
    expect(el.querySelector('[data-testid="builder-weight-error"]')?.textContent).toContain('> 24');
    expect(weight()).toBeLessThanOrEqual(24);
    // Замена дракона возможна, если итоговый вес вписывается в лимит.
    click(el.querySelectorAll('.board-actions button')[2]);
    click(el.querySelector('[data-tutorial-target="piece-card-dragon"]'));
    click(el.querySelector('[data-square="a1"]'));
    expect(weight()).toBe(8);
    click(el.querySelector('[data-tutorial-target="piece-card-pawn"]'));
    click(el.querySelector('[data-square="a1"]'));
    expect(weight()).toBe(1);
    for (let i = 0; i < 20; i++) {
      click(el.querySelectorAll('.board-actions button')[1]);
      expect(weight()).toBeLessThanOrEqual(24);
    }
  });

  it.each([['light', 24, '0–24'], ['medium', 36, '25–36'], ['heavy', 50, '37–50']] as const)(
    'режим %s открывает пустой билдер с общим лимитом %i', (mode, limit, range) => {
      const el = mountApp();
      click(el.querySelector('[data-tutorial-target="menu-hotseat"]'));
      const choice = el.querySelector(`[data-testid="hotseat-mode-${mode}"]`)!;
      expect(choice.textContent).toContain(range);
      click(choice);
      expect(el.querySelector('[data-testid="hotseat-mode-modal"]')).toBeNull();
      expect(el.querySelector('.builder')).not.toBeNull();
      expect(el.querySelectorAll('[data-testid="preset-picker-card"]')).toHaveLength(0);
      expect(el.querySelector('.side-switch .active')?.textContent).toContain('Игрок');
      expect(el.querySelectorAll('.builder-board [data-tutorial-target-piece]')).toHaveLength(0);
      expect(el.querySelector('.limit-switch')).toBeNull();
      expect(el.querySelector('[data-testid="builder-hotseat-limit"]')?.textContent).toContain(String(limit));
      expect(el.querySelector('[data-testid="builder-weight"]')?.textContent).toContain(`/ ${limit}`);
      click(el.querySelectorAll('.side-switch button')[1]);
      expect(el.querySelectorAll('.builder-board [data-tutorial-target-piece]')).toHaveLength(0);
      expect(el.querySelector('[data-testid="builder-weight"]')?.textContent).toContain(`/ ${limit}`);
      expect(el.querySelector('.limit-switch')).toBeNull();
      click(el.querySelectorAll('.side-switch button')[0]);
      expect(el.querySelector('[data-testid="builder-weight"]')?.textContent).toContain(`/ ${limit}`);
    },
  );
});

describe('Хотсит: независимые армии и пресеты в реальном App', () => {
  const board = (el: HTMLElement) => [...el.querySelectorAll<HTMLElement>('.builder-board [data-tutorial-target-piece]')]
    .map(piece => `${piece.dataset.tutorialTarget}:${piece.dataset.tutorialTargetPiece}`).sort();
  const side = (el: HTMLElement, index: number) => click(el.querySelectorAll('.side-switch button')[index]);
  const load = (el: HTMLElement, id: string) => {
    click(el.querySelector('[data-testid="builder-load-preset"]'));
    click(el.querySelector(`[data-testid="preset-picker-card"][data-preset-id="${id}"]`));
  };
  const play = (el: HTMLElement) => el.querySelector<HTMLButtonElement>('[data-testid="builder-play"]')!;

  it('крупная кнопка загрузки недоступна без сохранённых пресетов и включается после создания', () => {
    savePresets([]);
    const el = mountApp();
    click(el.querySelector('[data-tutorial-target="menu-hotseat"]'));
    click(el.querySelector('[data-testid="hotseat-mode-heavy"]'));
    const button = el.querySelector<HTMLButtonElement>('[data-testid="builder-load-preset"]')!;
    expect(button.tagName).toBe('BUTTON');
    expect(button.classList.contains('builder-load-preset')).toBe(true);
    expect(button.classList.contains('primary')).toBe(true);
    expect(button.classList.contains('text-button')).toBe(false);
    expect(button.textContent).toContain('Загрузить пресет');
    expect(button.querySelector('[aria-hidden="true"]')?.textContent).toBe('↓');
    expect(button.disabled).toBe(true);
    expect(button.getAttribute('aria-disabled')).toBe('true');
    const hint = el.querySelector<HTMLElement>('[data-testid="builder-no-presets-hint"]')!;
    expect(hint.textContent).toContain('Нет сохранённых пресетов');
    expect(hint.textContent).toContain('Сохранить как новый');
    expect(button.getAttribute('aria-describedby')).toBe(hint.id);
    click(button);
    expect(el.querySelector('.preset-picker-modal')).toBeNull();
    click(el.querySelectorAll('.board-actions button')[0]);
    const white = board(el);
    click(el.querySelector('[data-testid="builder-save-new"]'));
    const input = el.querySelector<HTMLInputElement>('[data-testid="builder-new-preset-name"]')!;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'Новая армия');
      input.dispatchEvent(new Event('input', {bubbles: true}));
    });
    click(el.querySelector('[data-testid="builder-new-preset-confirm"]'));
    expect(button.disabled).toBe(false);
    expect(button.getAttribute('aria-disabled')).toBe('false');
    expect(el.querySelector('[data-testid="builder-no-presets-hint"]')).toBeNull();
    const saved = loadPresets().find(p => p.name === 'Новая армия')!;
    expect(saved).toBeDefined();
    click(el.querySelectorAll('.board-actions button')[2]);
    load(el, saved.id);
    expect(board(el)).toEqual(white);
    side(el, 1);
    expect(board(el)).toEqual([]);
  });

  it('обе стороны независимы при загрузке, ручной расстановке, сохранении и старте', () => {
    const presetWhite = getStandardArmy();
    const presetBlack = createPreset('Циан', armyToPieces(makePreset('Орда', 'white')));
    savePresets([presetWhite, presetBlack]);
    const el = mountApp();
    click(el.querySelector('[data-tutorial-target="menu-hotseat"]'));
    click(el.querySelector('[data-testid="hotseat-mode-heavy"]'));
    const bar = el.querySelector('[data-testid="builder-actionbar"]')!;
    expect(bar).not.toBeNull();
    expect(bar.contains(play(el))).toBe(true);
    expect(bar.querySelector('[data-testid="builder-readiness"]')?.textContent).toContain('Есть ошибки расстановки');
    expect(play(el).disabled).toBe(true);
    expect(play(el).getAttribute('aria-disabled')).toBe('true');
    click(play(el));
    expect(el.querySelector('.game-page')).toBeNull();
    load(el, presetWhite.id);
    const white = board(el);
    expect(white.length).toBeGreaterThanOrEqual(8);
    expect(play(el).disabled).toBe(true);
    side(el, 1);
    expect(board(el)).toEqual([]);
    load(el, presetBlack.id);
    const black = board(el);
    expect(black.length).toBeGreaterThanOrEqual(8);
    expect(play(el).disabled).toBe(false);
    expect(black.every(piece => /piece-[a-h][78]:/.test(piece))).toBe(true);
    side(el, 0);
    expect(board(el)).toEqual(white);
    // Ручное изменение только активной армии.
    click(el.querySelector('[data-tutorial-target="piece-card-pawn"]'));
    click(el.querySelector('[data-square="a2"]'));
    const editedWhite = board(el);
    expect(editedWhite).not.toEqual(white);
    click(el.querySelector('[data-testid="builder-save-preset"]'));
    expect(loadPresets().find(p => p.id === presetWhite.id)!.pieces).toContainEqual({id:'pawn',position:'a2'});
    side(el, 1);
    expect(board(el)).toEqual(black);
    // Сохранение Циана записывает координаты в совместимом формате Янтаря.
    click(el.querySelector('[data-tutorial-target="piece-card-pawn"]'));
    click(el.querySelector('[data-square="a7"]'));
    const editedBlack = board(el);
    click(el.querySelector('[data-testid="builder-save-preset"]'));
    expect(loadPresets().find(p => p.id === presetBlack.id)!.pieces).toContainEqual({id:'pawn',position:'a2'});
    click(el.querySelectorAll('.board-actions button')[2]); // очистить только Циан
    expect(board(el)).toEqual([]);
    expect(play(el).disabled).toBe(true);
    load(el, presetBlack.id);
    expect(board(el)).toEqual(editedBlack);
    side(el, 0);
    expect(board(el)).toEqual(editedWhite);
    expect(play(el).disabled).toBe(false);
    expect(play(el).getAttribute('aria-disabled')).toBe('false');
    expect(play(el).dataset.entrySource).toBe('hotseat');
    click(play(el));
    expect(el.querySelector('.game-page')).not.toBeNull();
    expect(el.querySelectorAll('.game-board [data-piece]')).toHaveLength(editedWhite.length + editedBlack.length);
  });

  it('зеркалирование не меняет другую сторону; сохранить как новый работает для Циана', () => {
    const el = mountApp();
    click(el.querySelector('[data-tutorial-target="menu-hotseat"]'));
    click(el.querySelector('[data-testid="hotseat-mode-heavy"]'));
    load(el, getStandardArmy().id);
    const white = board(el);
    side(el, 1);
    click(el.querySelector('[data-tutorial-target="mirror"]'));
    const black = board(el);
    expect(black.length).toBe(white.length);
    click(el.querySelector('[data-testid="builder-save-new"]'));
    const input = el.querySelector<HTMLInputElement>('[data-testid="builder-new-preset-name"]')!;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'Армия Циана');
      input.dispatchEvent(new Event('input', {bubbles: true}));
    });
    click(el.querySelector('[data-testid="builder-new-preset-confirm"]'));
    const saved = loadPresets().find(p => p.name === 'Армия Циана')!;
    expect(saved).toBeDefined();
    expect(saved.pieces.every(p => Number(p.position[1]) <= 2)).toBe(true);
    click(el.querySelectorAll('.board-actions button')[2]);
    load(el, saved.id);
    expect(board(el)).toEqual(black);
    expect(el.querySelector('.limit-switch')).toBeNull();
    side(el, 0);
    expect(board(el)).toEqual(white);
    side(el, 1);
    expect(board(el)).toEqual(black);
  });
});
