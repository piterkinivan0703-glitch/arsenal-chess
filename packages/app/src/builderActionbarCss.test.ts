import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync(new URL('./style.css', import.meta.url), 'utf8');
const rule = (selector: string) => {
  const start = css.indexOf(selector + ' {');
  if (start < 0) throw new Error(`Нет правила ${selector}`);
  return css.slice(start + selector.length + 2, css.indexOf('}', start));
};

describe('закреплённая панель билдера', () => {
  it('остаётся в потоке, закреплена снизу и использует тему', () => {
    const bar = rule('.builder .builder-actionbar');
    expect(bar).toMatch(/position:\s*sticky/);
    expect(bar).toMatch(/bottom:\s*0/);
    expect(bar).toMatch(/background:\s*var\(--bg-secondary\)/);
    expect(rule('.builder .builder-actionbar .builder-play')).toMatch(/min-height:\s*56px/);
    expect(rule('.builder .builder-actionbar .builder-play:disabled')).toMatch(/opacity:\s*1/);
    expect(rule('.builder .builder-actionbar .builder-play:focus-visible')).toMatch(/outline:/);
    expect(css).toMatch(/@media \(max-width: 480px\)[\s\S]*?\.builder \.builder-actionbar \.builder-play\s*\{[^}]*flex:\s*1/);
  });
});
