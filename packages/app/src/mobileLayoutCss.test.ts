import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync(new URL('./style.css', import.meta.url), 'utf8');

// Сохраняем вложенность media-блоков: одинаковые селекторы встречаются в desktop.
function block(source: string, selector: string): string {
  const index = source.indexOf(selector + '{') !== -1
    ? source.indexOf(selector + '{') : source.indexOf(selector + ' {');
  if (index < 0) throw new Error(`Не найден блок ${selector}`);
  const start = source.indexOf('{', index);
  let depth = 1;
  for (let i = start + 1; i < source.length; i++) {
    if (source[i] === '{') depth++;
    if (source[i] === '}' && --depth === 0) return source.slice(start + 1, i);
  }
  throw new Error(`Незакрытый блок ${selector}`);
}

const phoneStart = css.lastIndexOf('@media(max-width:480px)', css.indexOf('.game-heading h1{font-size:24px}'));
const phone = block(css.slice(phoneStart), '@media(max-width:480px)');
const codex = block(css, '@media (max-width: 599px)');

describe('адаптивная вёрстка мобильного интерфейса', () => {
  it('передвигает панель хода только в узком breakpoint', () => {
    expect(block(phone, '.game-aside')).toMatch(/display:flex;flex-direction:column/);
    expect(block(phone, '.game-aside .pending-panel')).toMatch(/order:\s*-1/);
    expect(css.replace(phone, '')).not.toContain('.game-aside .pending-panel');
  });

  it('не сжимает карточки и оставляет место рисунку и подписи', () => {
    expect(block(codex, '.codex-grid')).toMatch(/grid-auto-rows:\s*max-content/);
    expect(block(codex, '.codex-grid')).toMatch(/align-content:\s*start/);
    const glyph = block(codex, '.codex-card .glyph');
    expect(glyph).toMatch(/height:\s*auto/);
    expect(glyph).toMatch(/min-height:\s*48px/);
    expect(block(codex, '.codex-card .glyph svg.glyph-art')).toMatch(/height:\s*auto/);
  });

  it('чипы можно прокрутить без сжатия и не мешая вертикальной прокрутке', () => {
    const chips = block(codex, '.codex-chips');
    expect(chips).toMatch(/flex:\s*0 0 auto/);
    expect(chips).toMatch(/overflow-x:\s*auto/);
    expect(chips).toMatch(/flex-wrap:\s*nowrap/);
    expect(chips).not.toMatch(/touch-action:\s*none/);
    expect(block(codex, '.codex-chip')).toMatch(/flex:\s*0 0 auto/);
  });
});
