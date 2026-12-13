import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { getCosmeticItem, siteThemeVars } from '@arsenal/cosmetics';

const css = readFileSync(new URL('./style.css', import.meta.url), 'utf8');

describe('стандартная тема и исходный CSS', () => {
  it('шесть цветов совпадают с объявленными в :root', () => {
    const roots = [...css.matchAll(/:root\s*\{([^}]*)\}/g)].map(match => match[1]!);
    const variables: Record<string, string> = {};
    for (const root of roots) {
      for (const match of root.matchAll(/(--[\w-]+)\s*:\s*([^;]+)\s*(?:;|$)/g)) {
        variables[match[1]!] = match[2]!.trim();
      }
    }
    const item = getCosmeticItem('site-default')!;
    expect(item.free).toBe(true);
    expect(item.price).toBe(0);
    expect(item.siteTheme!.mode).toBe('dark');
    for (const [name, value] of Object.entries(siteThemeVars(item.siteTheme!))) {
      expect(variables[name], name).toBe(value);
    }
    // В прежнем :root color-scheme не задан; применять dark на html было бы
    // видимым изменением нативных элементов, несмотря на metadata mode.
    expect(roots.join(';')).not.toMatch(/(?:^|;)\s*color-scheme\s*:/);
  });
});
