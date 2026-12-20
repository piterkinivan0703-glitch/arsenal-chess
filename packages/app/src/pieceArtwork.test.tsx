import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import Glyph from './Glyph';

const paths: Record<string,string> = {
  rook:'M11 51 L14 44 L19 40 V26 L14 21 V9 H22 V16 H28 V9 H36 V16 H42 V9 H50 V21 L45 26 V40 L50 44 L53 51 Z',
  bishop:'M12 51 L16 45 L21 42 L23 34 C17 30 18 22 23 16 Q27 11 32 7 Q37 11 41 16 C46 22 47 30 41 34 L43 42 L48 45 L52 51 Z',
  queen:'M11 51 L15 44 L19 39 L12 16 L22 24 L32 9 L42 24 L52 16 L45 39 L49 44 L53 51 Z',
  commander:'M13 51 L16 44 L20 40 L18 30 C13 24 17 18 24 18 C27 18 30 20 32 23 C34 20 37 18 40 18 C47 18 51 24 46 30 L44 40 L48 44 L51 51 Z',
  knight:'M17 46 C20 40 27 35 28 27 L22 30 L13 30 L8 27 L10 22 L17 17 L19 7 L23 11 L28 5 L31 12 C38 11 41 14 39 17 C45 16 47 20 44 23 C50 23 51 27 47 30 C52 31 51 35 47 37 C49 40 46 43 47 46 Z',
};
describe('геометрия иконок', () => {
  it.each(Object.entries(paths))('%s: новый цельный путь в обеих палитрах', (id,path) => {
    for (const color of ['white','black']) {
      const html=renderToStaticMarkup(createElement(Glyph,{type:id,color,detail:'full'}));
      expect(html).toContain(path);
      expect(html).toContain('viewBox="0 0 64 64"');
    }
  });
  it('семь редких наборов сохраняют свои формы короля и коня', () => {
    for (const skin of ['fantasy','robots','undead','royal','ninja','pirates','animals']) for (const type of ['commander','knight']) {
      const html=renderToStaticMarkup(createElement(Glyph,{type,shapes:skin}));
      expect(html).toContain('data-glyph-shapes="true"');
      expect(html).not.toContain(paths[type]);
      if (type === 'knight') expect(html).not.toContain('glyph-platform-heavy');
    }
  });
  it('карточки не обрезают glyph и оставляют отступы', () => {
    const css=readFileSync(new URL('./style.css',import.meta.url),'utf8');
    expect(css).toMatch(/\.codex-card\s*\{\s*overflow:\s*visible;\s*\}/);
    expect(css).toMatch(/\.codex-card-top \.glyph,\s*\.unit-card > \.glyph\s*\{[^}]*overflow:\s*visible;[^}]*padding:\s*3px/);
    expect(css).toMatch(/\.codex-card-top \.glyph svg\.glyph-art,\s*\.unit-card > \.glyph svg\.glyph-art\s*\{[^}]*aspect-ratio:\s*1;[^}]*overflow:\s*visible/s);
  });
});

describe('классический конь во всех размерах', () => {
  it.each(['classic','neon'] as const)('%s: две вершины ушей, высокая шея, цельный профиль', skin => {
    for (const detail of ['board','full'] as const) {
      const html=renderToStaticMarkup(createElement(Glyph,{type:'knight',skin,detail}));
      expect(html).toContain('L17 17 L19 7 L23 11 L28 5 L31 12');
      expect(html).toContain('L22 30 L13 30 L8 27 L10 22 L17 17');
      for (const scallop of ['C38 11 41 14 39 17','C45 16 47 20 44 23','C50 23 51 27 47 30','C52 31 51 35 47 37']) expect(html).toContain(scallop);
      expect(html).toContain('glyph-platform-heavy');
      const silhouette=html.match(/<g class="glyph-silhouette glyph-knight">([\s\S]*?)<\/g>/)?.[1] ?? '';
      expect((silhouette.match(/<path/g) ?? [])).toHaveLength(2);
      expect(silhouette).not.toContain('evenodd');
      expect((silhouette.match(/<circle/g) ?? [])).toHaveLength(2);
      expect(silhouette).toContain('fill="#101214"');
    }
  });
});
