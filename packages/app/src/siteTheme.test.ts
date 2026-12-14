// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  COSMETIC_ITEMS,
  buyItem,
  createAccount,
  equipItem,
  equippedSiteTheme,
  getCosmeticItem,
  isFreeItem,
  itemsOfType,
  siteThemeVars,
} from '@arsenal/cosmetics';
import {
  THEME_KEY,
  applySiteTheme,
  loadSiteTheme,
  resolveStartupTheme,
  saveSiteTheme,
  setSiteTheme,
  siteThemeItem,
  themeAvailable,
} from './themeStore';

/**
 * Task 35 (промт 1): глобальные темы сайта.
 *
 * 7 тем: 3 бесплатные (тёмная, светлая, монохром) и 4 платные
 * (морская 100, лесная 80, космос 120, сакура 90). Тема применяется через
 * `data-theme` на <html> и CSS-переменные, хранится в localStorage
 * `arsenal.theme.v1` и синхронизируется с аккаунтом (equipped.site_theme).
 */

beforeEach(() => {
  window.localStorage.clear();
  document.documentElement.removeAttribute('data-theme');
  document.documentElement.removeAttribute('style');
});

afterEach(() => {
  window.localStorage.clear();
  document.documentElement.removeAttribute('data-theme');
  document.documentElement.removeAttribute('style');
});

describe('каталог глобальных тем', () => {
  it('восемь тем: четыре бесплатные и четыре платные с ценами из ТЗ', () => {
    const themes = itemsOfType('site_theme');
    expect(themes).toHaveLength(8);
    const free = themes.filter(isFreeItem).map((item) => item.id);
    expect(free).toEqual(['site-default', 'site-dark', 'site-light', 'site-mono']);
    const prices = Object.fromEntries(themes.map((item) => [item.id, item.price]));
    expect(prices).toEqual({
      'site-default': 0,
      'site-dark': 0,
      'site-light': 0,
      'site-mono': 0,
      'site-ocean': 100,
      'site-forest': 80,
      'site-cosmos': 120,
      'site-sakura': 90,
    });
  });

  it('у каждой темы валидные цвета и схема', () => {
    for (const item of itemsOfType('site_theme')) {
      expect(item.siteTheme, item.id).toBeDefined();
      const theme = item.siteTheme!;
      for (const key of ['bgPrimary', 'bgSecondary', 'textPrimary', 'textSecondary', 'accent', 'border'] as const) {
        expect(theme[key], `${item.id}.${key}`).toMatch(/^#[0-9a-f]{6}$/i);
      }
      expect(['dark', 'light']).toContain(theme.mode);
    }
  });

  it('платные темы не дороже 150 золота (ТЗ)', () => {
    for (const item of itemsOfType('site_theme').filter((entry) => !isFreeItem(entry))) {
      expect(item.price).toBeGreaterThan(0);
      expect(item.price).toBeLessThanOrEqual(150);
    }
  });

  it('бесплатную тему нельзя купить — она доступна сразу', () => {
    const account = createAccount('p_test', 0);
    const bought = buyItem(account, 'site-dark');
    expect(bought.ok).toBe(false);
    if (!bought.ok) expect(bought.code).toBe('ALREADY_OWNED');
    // Экипировать можно без покупки.
    expect(equipItem(account, 'site-dark').ok).toBe(true);
  });

  it('платная тема экипируется только после покупки', () => {
    const account = createAccount('p_test', 120);
    expect(equipItem(account, 'site-cosmos').ok).toBe(false);
    const bought = buyItem(account, 'site-cosmos');
    expect(bought.ok).toBe(true);
    if (!bought.ok) return;
    expect(bought.account.gold).toBe(120);
    expect(equipItem(bought.account, 'site-cosmos').ok).toBe(false);
    const confirmed = {...bought.account, gold: 0, owned:['site-cosmos'], pendingPurchases:[]};
    expect(equipItem(confirmed, 'site-cosmos').ok).toBe(true);
  });
});

describe('применение темы: CSS-переменные на <html>', () => {
  it('выбор темы выставляет data-theme и переменные из каталога', () => {
    setSiteTheme('site-ocean');
    const root = document.documentElement;
    expect(root.dataset.theme).toBe('site-ocean');
    const theme = getCosmeticItem('site-ocean')!.siteTheme!;
    expect(root.style.getPropertyValue('--bg-primary')).toBe(theme.bgPrimary);
    expect(root.style.getPropertyValue('--bg-secondary')).toBe(theme.bgSecondary);
    expect(root.style.getPropertyValue('--text-primary')).toBe(theme.textPrimary);
    expect(root.style.getPropertyValue('--text-secondary')).toBe(theme.textSecondary);
    expect(root.style.getPropertyValue('--accent')).toBe(theme.accent);
    expect(root.style.getPropertyValue('--border')).toBe(theme.border);
    expect(root.style.getPropertyValue('color-scheme')).toBe('dark');
  });

  it('стандартная тема возвращает исходный CSS без общих селекторов [data-theme]', () => {
    setSiteTheme('site-light');
    setSiteTheme('site-default');
    expect(loadSiteTheme()).toBe('site-default');
    expect(document.documentElement.dataset.theme).toBeUndefined();
    expect(document.documentElement.style.getPropertyValue('--bg-primary')).toBe('');
    expect(document.documentElement.style.getPropertyValue('color-scheme')).toBe('');
  });

  it('светлая тема выставляет color-scheme: light', () => {
    applySiteTheme('site-light');
    expect(document.documentElement.style.getPropertyValue('color-scheme')).toBe('light');
    expect(document.documentElement.style.getPropertyValue('--accent')).toBe('#2f6fd0');
  });

  it('сброс темы (null) убирает атрибут и переменные', () => {
    setSiteTheme('site-cosmos');
    expect(document.documentElement.dataset.theme).toBe('site-cosmos');
    setSiteTheme(null);
    expect(document.documentElement.dataset.theme).toBeUndefined();
    expect(document.documentElement.style.getPropertyValue('--bg-primary')).toBe('');
    expect(document.documentElement.style.getPropertyValue('color-scheme')).toBe('');
  });

  it('siteThemeVars отдаёт ровно шесть переменных темы', () => {
    const vars = siteThemeVars(getCosmeticItem('site-forest')!.siteTheme!);
    expect(Object.keys(vars).sort()).toEqual([
      '--accent',
      '--bg-primary',
      '--bg-secondary',
      '--border',
      '--text-primary',
      '--text-secondary',
    ]);
  });
});

describe('хранение темы: localStorage arsenal.theme.v1', () => {
  it('тема сохраняется и читается обратно', () => {
    saveSiteTheme('site-sakura');
    expect(window.localStorage.getItem(THEME_KEY)).toBe('site-sakura');
    expect(loadSiteTheme()).toBe('site-sakura');
  });

  it('сброс удаляет сохранённую тему', () => {
    saveSiteTheme('site-dark');
    saveSiteTheme(null);
    expect(loadSiteTheme()).toBeNull();
  });

  it('мусор и чужие id не применяются', () => {
    window.localStorage.setItem(THEME_KEY, 'board-neon');
    expect(loadSiteTheme()).toBeNull();
    window.localStorage.setItem(THEME_KEY, '{{не id}}');
    expect(loadSiteTheme()).toBeNull();
    window.localStorage.setItem(THEME_KEY, 'site-unknown');
    expect(loadSiteTheme()).toBeNull();
  });

  it('siteThemeItem возвращает только глобальные темы', () => {
    expect(siteThemeItem('site-mono')?.type).toBe('site_theme');
    expect(siteThemeItem('theme-mono')).toBeNull();
    expect(siteThemeItem(null)).toBeNull();
  });
});

describe('синхронизация с аккаунтом и доступность', () => {
  it('бесплатная тема доступна без покупки, платная — по владению', () => {
    const account = createAccount('p_test', 0);
    const dark = getCosmeticItem('site-dark')!;
    const ocean = getCosmeticItem('site-ocean')!;
    expect(themeAvailable(dark, account.owned)).toBe(true);
    expect(themeAvailable(ocean, account.owned)).toBe(false);
    expect(themeAvailable(ocean, ['site-ocean'])).toBe(true);
  });

  it('resolveStartupTheme не применяет некупленную платную тему', () => {
    saveSiteTheme('site-cosmos');
    expect(resolveStartupTheme([])).toBeNull();
    expect(resolveStartupTheme(['site-cosmos'])).toBe('site-cosmos');
    saveSiteTheme('site-dark');
    expect(resolveStartupTheme([])).toBe('site-dark');
  });

  it('экипированная в аккаунте тема определяется через equippedSiteTheme', () => {
    let account = createAccount('p_test', 100);
    account = equipItem(account, 'site-light').account as typeof account;
    expect(equippedSiteTheme(account)?.id).toBe('site-light');
    expect(equippedSiteTheme(null)).toBeNull();
  });
});

describe('регрессия: темы доски не тронуты', () => {
  it('color_theme остаётся отдельной категорией из 5 предметов', () => {
    expect(itemsOfType('color_theme')).toHaveLength(5);
    expect(itemsOfType('board_skin').length).toBeGreaterThanOrEqual(8);
    // Глобальная тема не подменяет доску в gameCosmetics.
    expect(getCosmeticItem('theme-mono')?.theme).toBeDefined();
    expect(getCosmeticItem('site-mono')?.theme).toBeUndefined();
  });

  it('общий каталог не потерял старые предметы', () => {
    for (const id of ['board-graphite', 'board-neon', 'figures-classic', 'effect-wave']) {
      expect(COSMETIC_ITEMS.some((item) => item.id === id), id).toBe(true);
    }
  });
});
