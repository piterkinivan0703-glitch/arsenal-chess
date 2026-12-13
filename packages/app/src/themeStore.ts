/**
 * Глобальная тема сайта: `<html data-theme="...">` + localStorage.
 *
 * Ключ `arsenal.theme.v1`. Хранится id предмета `site_theme` из каталога
 * косметики (`site-default`, `site-dark`, `site-light`, …) либо `null`
 * для совместимости со старыми сбросами. Тема не влияет на правила партии.
 *
 * Источник истины для магазина — аккаунт косметики (`equipped.site_theme`):
 * при экипировке в «Коллекции» вызывается `applySiteTheme`, и выбор
 * запоминается в localStorage для мгновенного применения до загрузки аккаунта.
 */

import { getCosmeticItem, isFreeItem, siteThemeVars } from '@arsenal/cosmetics';
import type { CosmeticItem } from '@arsenal/cosmetics';
import { readFlag, writeFlag } from './storage';

export const THEME_KEY = 'arsenal.theme.v1';

/** id глобальной темы из каталога (или null — по умолчанию). */
export type SiteThemeId = string | null;

const ID_RE = /^[A-Za-z0-9_.:-]{1,64}$/;

/** Прочитанная тема всегда валидна: неизвестный id → null. */
export function loadSiteTheme(): SiteThemeId {
  const raw = readFlag(THEME_KEY);
  if (!raw || !ID_RE.test(raw)) return null;
  const item = getCosmeticItem(raw);
  return item && item.type === 'site_theme' ? item.id : null;
}

export function saveSiteTheme(id: SiteThemeId): void {
  try {
    if (!id) {
      writeFlag(THEME_KEY, '');
      return;
    }
    writeFlag(THEME_KEY, id);
  } catch {
    /* приватный режим — тема живёт до перезагрузки */
  }
}

/** Предмет темы по id (только тип `site_theme`). */
export function siteThemeItem(id: SiteThemeId): CosmeticItem | null {
  if (!id) return null;
  const item = getCosmeticItem(id);
  return item && item.type === 'site_theme' ? item : null;
}

/**
 * Применяет тему к документу: атрибут `data-theme`, CSS-переменные и
 * `color-scheme`. `null` возвращает оформление по умолчанию.
 * Безопасно вызывать в SSR/тестах без `document`.
 */
export function applySiteTheme(id: SiteThemeId): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  if (!root) return;
  const item = siteThemeItem(id);
  // Стандартная тема сохраняет исходный CSS без [data-theme]: общие
  // селекторы тем иначе меняют оформление даже при совпадении переменных.
  if (!item?.siteTheme || item.id === 'site-default') {
    delete root.dataset.theme;
    root.style.removeProperty('color-scheme');
    for (const key of [
      '--bg-primary',
      '--bg-secondary',
      '--text-primary',
      '--text-secondary',
      '--accent',
      '--border',
    ]) {
      root.style.removeProperty(key);
    }
    return;
  }
  const theme = item.siteTheme;
  root.dataset.theme = item.id;
  root.style.setProperty('color-scheme', theme.mode);
  for (const [key, value] of Object.entries(siteThemeVars(theme))) {
    root.style.setProperty(key, value);
  }
}

/** Сохраняет и применяет тему одним вызовом. */
export function setSiteTheme(id: SiteThemeId): void {
  saveSiteTheme(id);
  applySiteTheme(id);
}

/** Тема доступна, если она бесплатная или куплена. */
export function themeAvailable(item: CosmeticItem, owned: readonly string[]): boolean {
  return isFreeItem(item) || owned.includes(item.id);
}

/**
 * Тема для сохранённого id: если тема платная и не куплена — не применяем.
 * Используется на старте, когда аккаунт уже загружен.
 */
export function resolveStartupTheme(owned: readonly string[]): SiteThemeId {
  const id = loadSiteTheme();
  if (!id) return null;
  const item = siteThemeItem(id);
  if (!item || !themeAvailable(item, owned)) return null;
  return id;
}
