// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { URL as NodeURL } from 'node:url';
import { itemsOfType } from '@arsenal/cosmetics';

vi.hoisted(() => window.localStorage.setItem('tutorialCompleted', 'true'));
import App from './App';
import { setLanguage } from './i18n';

let root: Root | null = null;
let host: HTMLElement;

beforeEach(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  window.localStorage.clear();
  window.localStorage.setItem('tutorialCompleted', 'true');
  window.localStorage.setItem('arsenal.nickname', 'Игрок');
  setLanguage('ru');
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(createElement(App)));
});

afterEach(() => {
  if (root) act(() => root!.unmount());
  host.remove();
  root = null;
  window.localStorage.clear();
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = false;
});

function button(id: string): HTMLButtonElement {
  const el = host.querySelector(`[data-testid="${id}"]`);
  expect(el?.tagName).toBe('BUTTON');
  return el as HTMLButtonElement;
}

describe('кнопки профиля и лидерборда в меню', () => {
  it('доступные кнопки-карточки с названиями, значками и стрелками', () => {
    for (const [id, title] of [['menu-profile', 'Профиль и история'], ['menu-leaderboard', 'Лидерборд']] as const) {
      const el = button(id);
      expect(el.type).toBe('button');
      expect(el.disabled).toBe(false);
      expect(el.classList.contains('menu-card')).toBe(true);
      expect(el.textContent).toContain(title);
      expect(el.querySelector('.menu-icon')?.getAttribute('aria-hidden')).toBe('true');
      expect(el.querySelector('.menu-arrow')?.textContent).toBe('↗');
      act(() => el.focus());
      expect(document.activeElement).toBe(el);
    }
  });

  it('профиль открывается кликом в реальном App', async () => {
    await act(async () => { await import('./Profile'); button('menu-profile').click(); });
    await act(async () => { await import('./Profile'); });
    expect(host.querySelector('.main-menu')).toBeNull();
    expect(host.querySelector('main.profile')).not.toBeNull();
  });

  it('лидерборд открывается кликом в реальном App', async () => {
    await act(async () => { await import('./Leaderboard'); button('menu-leaderboard').click(); });
    await act(async () => { await import('./Leaderboard'); });
    expect(host.querySelector('.main-menu')).toBeNull();
    expect(host.querySelector('.lb-tabs')).not.toBeNull();
  });
});

function contrast(a: string, b: string): number {
  const luminance = (hex: string) => {
    const rgb = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
      .map(v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    return 0.2126 * rgb[0]! + 0.7152 * rgb[1]! + 0.0722 * rgb[2]!;
  };
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light! + 0.05) / (dark! + 0.05);
}

describe('темы и клавиатурный фокус', () => {
  it('использует переменные и явный focus-visible', () => {
    const css = readFileSync(new NodeURL('./style.css', import.meta.url), 'utf8');
    const rule = css.match(/\.menu-rating-links \.menu-rating-card\{([^}]*)\}/)?.[1] ?? '';
    expect(rule).toContain('var(--bg-secondary)');
    expect(rule).toContain('var(--border)');
    expect(rule).toContain('var(--text-primary)');
    expect(css).toMatch(/\.menu-rating-links \.menu-rating-card:focus-visible\s*\{[^}]*outline:2px solid var\(--text-primary\)/);
    expect(css).toMatch(/\.menu-rating-links \.menu-rating-card:hover\s*\{/);
    expect(css).toMatch(/\.menu-rating-links \.menu-rating-card:active\s*\{/);
  });

  it('текст и фокус контрастны фону карточки и hover во всех темах', () => {
    for (const item of itemsOfType('site_theme')) {
      const theme = item.siteTheme!;
      expect(contrast(theme.textPrimary, theme.bgSecondary), item.id).toBeGreaterThanOrEqual(4.5);
      expect(contrast(theme.textPrimary, theme.bgPrimary), item.id).toBeGreaterThanOrEqual(4.5);
    }
  });
});
