import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { getCosmeticItem } from '@arsenal/cosmetics';

const css = readFileSync(new URL('./style.css', import.meta.url), 'utf8');

function rule(selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = css.match(new RegExp(`${escaped}\\s*\\{([^}]*)\\}`));
  if (!match) throw new Error(`Нет правила ${selector}`);
  return match[1]!;
}

function dimColor(value: string): [number, number, number, number] {
  const match = value.match(/rgba\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*([\d.]+)\s*\)/);
  if (!match) throw new Error(`Не найден цвет затемнения: ${value}`);
  return [Number(match[1]), Number(match[2]), Number(match[3]), Number(match[4])];
}

function luminance(rgb: number[]): number {
  const c = rgb.map(v => v / 255).map(v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  return 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;
}

describe('затемнение вокруг подсветки обучения', () => {
  it('spotlight и fallback затемняют одинаково, с alpha не более 0.5', () => {
    const spotlight = rule('.tutorial-spotlight');
    const dim = rule('.tutorial-dim');
    expect(spotlight).toMatch(/box-shadow:\s*0\s+0\s+0\s+100vmax/);
    const color = dimColor(spotlight);
    expect(color.slice(0, 3)).toEqual([8, 10, 10]);
    expect(color[3]).toBeGreaterThanOrEqual(0.3);
    expect(color[3]).toBeLessThanOrEqual(0.5);
    expect(dimColor(dim)).toEqual(color);
    // Рамка и свечение цели не ослаблены.
    expect(spotlight).toContain('border:1px solid #e5ad55cc');
    expect(spotlight).toContain('0 0 18px #e5ad5566');
  });

  it('на светлых темах затемнение заметно и оставляет фон различимым', () => {
    const [r, g, b, alpha] = dimColor(rule('.tutorial-spotlight'));
    for (const id of ['site-light', 'site-sakura']) {
      const hex = getCosmeticItem(id)!.siteTheme!.bgPrimary;
      const background = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
      const dimmed = background.map((v, i) => v * (1 - alpha) + [r, g, b][i]! * alpha);
      const ratio = (luminance(background) + 0.05) / (luminance(dimmed) + 0.05);
      expect(ratio, id).toBeGreaterThan(2);
      expect(dimmed.every((v, i) => v > background[i]! * 0.5), id).toBe(true);
    }
  });
  it('статус конструктора встроен в подсказку и не плавает поверх текста', () => {
    const combined=rule('.tutorial-hint .tutorial-builder-status');
    expect(combined).toMatch(/position:\s*static/);
    expect(combined).toMatch(/transform:\s*none/);
    expect(combined).toMatch(/margin:\s*10px auto 0/);
  });
  it('рамка не интерполирует старые координаты при scroll', () => {
    expect(rule('.tutorial-spotlight')).toMatch(/transition:\s*none/);
  });

});
