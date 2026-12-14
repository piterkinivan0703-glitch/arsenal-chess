import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync(new URL('./style.css', import.meta.url), 'utf8');
function rule(selector: string): string {
  const start = css.indexOf(selector + ' {');
  if (start < 0) throw new Error(`Нет правила ${selector}`);
  return css.slice(start + selector.length + 2, css.indexOf('}', start));
}

describe('заметная загрузка пресета', () => {
  it('крупная, с цветами темы и доступным фокусом; отключённая остаётся видимой', () => {
    const button = rule('.builder-preset-actions .builder-load-preset');
    expect(button).toMatch(/min-height:\s*44px/);
    expect(button).toMatch(/padding:\s*12px 18px/);
    expect(button).toMatch(/font-size:\s*13px/);
    expect(button).toMatch(/background:\s*var\(--accent\)/);
    expect(rule('.builder-preset-actions .builder-load-preset:disabled')).toMatch(/opacity:\s*1/);
    expect(rule('.builder-preset-actions .builder-load-preset:focus-visible')).toMatch(/outline:/);
    expect(css).toMatch(/@media \(max-width: 480px\)[\s\S]*?\.builder-preset-actions \.builder-load-preset\s*\{[^}]*flex:\s*1/);
  });
});
