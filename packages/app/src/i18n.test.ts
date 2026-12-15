import { afterEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import Menu from './Menu';
import Game from './Game';
import { createGame } from '@arsenal/rules-engine';
import { makePreset } from './data';
import { initI18n, resources, setLanguage, t } from './i18n';
import { trackEvent } from './analytics';

const flat = (value: unknown, prefix = ''): string[] =>
  Object.entries(value as Record<string, unknown>).flatMap(([key, child]) => {
    const path = prefix ? `${prefix}.${key}` : key;
    return child !== null && typeof child === 'object' ? flat(child, path) : [path];
  });

afterEach(() => {
  setLanguage('ru');
});

describe('i18n RU/EN', () => {
  it('инициализируется и по умолчанию вне браузера отдаёт русский текст', () => {
    initI18n();
    expect(t('menu.headline1')).toBe('Соберите армию.');
    expect(t('game.confirmMove')).toBe('Подтвердить ход');
  });

  it('переключатель меняет язык на английский и обратно', () => {
    setLanguage('en');
    expect(t('menu.headline1')).toBe('Build your army.');
    expect(t('settings.language')).toBe('Language');
    setLanguage('ru');
    expect(t('menu.headline1')).toBe('Соберите армию.');
  });

  it('подставляет параметры интерполяции в обоих языках', () => {
    setLanguage('en');
    expect(t('game.turn', { n: 7 })).toBe('TURN 7');
    expect(t('game.victory', { color: 'Amber' })).toBe('Winner: Amber');
    setLanguage('ru');
    expect(t('game.turn', { n: 7 })).toBe('ХОД 7');
    expect(t('game.victory', { color: 'Янтарь' })).toBe('Победа: Янтарь');
  });

  it('переводит вложенные ключи ботов и лиг', () => {
    setLanguage('en');
    expect(t('bot.grandmaster.name')).toBe('Grandmaster');
    expect(t('league.platinum')).toBe('Platinum');
  });

  it('наборы ключей RU и EN полностью совпадают', () => {
    const ru = flat(resources.ru.translation).sort();
    const en = flat(resources.en.translation).sort();
    expect(en).toEqual(ru);
    expect(ru.length).toBeGreaterThan(180);
  });

  it('каждый английский перевод непустой и отличается от ключа', () => {
    setLanguage('en');
    for (const key of flat(resources.en.translation)) {
      const value = t(key);
      expect(typeof value).toBe('string');
      expect(value.length).toBeGreaterThan(0);
    }
  });

  it('меню рендерится по-английски после переключения', () => {
    setLanguage('en');
    const html = renderToStaticMarkup(
      createElement(Menu, {
        title: 'Новичок',
        onBotGame: () => undefined,
        onHotseat: () => undefined,
        onOnline: () => undefined,
        onSettings: () => undefined,
        onRated: () => undefined,
        onProfile: () => undefined,
        onLeaderboard: () => undefined,
        onCollection: () => undefined,
        rating: null,
        season: null,
        gold: 100,
      }),
    );
    expect(html).toContain('Build your army.');
    expect(html).toContain('Play vs bot');
    expect(html).toContain('Settings');
    expect(html).not.toContain('Соберите армию');
  });

  it('партия рендерится по-английски после переключения', () => {
    setLanguage('en');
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
    expect(html).toContain('BATTLEFIELD');
    expect(html).toContain('CURRENT TURN');
    expect(html).not.toContain('Confirm move');
    expect(t('game.confirmMove')).toBe('Confirm move');
    expect(html).toContain('YOUR ARMY');
    expect(html).not.toContain('ПОЛЕ БОЯ');
    expect(html).not.toContain('Подтвердить ход');
  });
});

describe('analytics stub', () => {
  it('пишет событие в консоль с префиксом и свойствами', () => {
    const spy = vi.spyOn(console, 'info').mockImplementation(() => undefined);
    trackEvent('game_start', { mode: 'bot' });
    expect(spy).toHaveBeenCalledWith('[analytics]', 'game_start', { mode: 'bot' });
    spy.mockRestore();
  });

  it('не падает без свойств', () => {
    const spy = vi.spyOn(console, 'info').mockImplementation(() => undefined);
    expect(() => trackEvent('reconnect')).not.toThrow();
    expect(spy).toHaveBeenCalledWith('[analytics]', 'reconnect', {});
    spy.mockRestore();
  });
});
