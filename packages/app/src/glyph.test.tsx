import { createElement, Fragment } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import Glyph from './Glyph';

const PIECES = [
  'pawn',
  'knight',
  'shieldbearer',
  'commander',
  'striker',
  'archer',
  'priest',
  'iceMage',
  'dragon',
  'manaCrystal',
] as const;
const SIDES = ['white', 'black'] as const;

function renderGlyphs(children: ReturnType<typeof createElement>[]) {
  return renderToStaticMarkup(createElement(Fragment, null, ...children));
}

describe('SVG-глифы фигур', () => {
  it('рендерит все 10 фигур для обеих сторон без падений', () => {
    const elements = PIECES.flatMap((type) =>
      SIDES.map((side) => createElement(Glyph, { key: `${type}-${side}`, type, color: side })),
    );
    const html = renderGlyphs(elements);

    expect((html.match(/class="glyph /g) ?? [])).toHaveLength(20);
    for (const type of PIECES) {
      expect(html).toContain(`data-piece="${type}"`);
    }
    expect(html).toContain('data-faction="amber"');
    expect(html).toContain('data-faction="cyan"');
  });

  it('у каждого глифа есть металлический linearGradient и radialGradient ядра', () => {
    const html = renderGlyphs(
      PIECES.flatMap((type) => SIDES.map((side) => createElement(Glyph, { key: `${type}-${side}`, type, color: side }))),
    );

    expect((html.match(/<linearGradient\b[^>]*data-gradient="body"/g) ?? [])).toHaveLength(20);
    expect((html.match(/<radialGradient\b[^>]*data-gradient="core"/g) ?? [])).toHaveLength(20);
    expect(html).toContain('stop-color="#ffc46b"');
    expect(html).toContain('stop-color="#8ff4ff"');
    expect(html).toContain('stop-color="#fff3c4"');
    expect(html).toContain('stop-color="#d8fbff"');
  });

  it('скрывает гравировку и заклёпки на board-глифе меньше 40 px, но всегда показывает в full', () => {
    const board = renderToStaticMarkup(createElement(Glyph, { type: 'pawn', size: 32, detail: 'board' }));
    expect(board).toContain('data-has-detail="false"');
    expect(board).not.toContain('glyph-engraving');
    expect(board).not.toContain('glyph-rivets');

    const full = renderToStaticMarkup(createElement(Glyph, { type: 'pawn', size: 24, detail: 'full' }));
    expect(full).toContain('data-has-detail="true"');
    expect(full).toContain('glyph-engraving');
    expect(full).toContain('glyph-rivets');
  });

  it('сохраняет переданный aria-label', () => {
    const html = renderToStaticMarkup(
      createElement(Glyph, { type: 'pawn', side: 'amber', size: 48, 'aria-label': 'Пешка Янтаря' }),
    );

    expect(html).toContain('role="img"');
    expect(html).toContain('aria-label="Пешка Янтаря"');
  });

  it('не дублирует ID внутри defs при одновременном рендере 32 глифов', () => {
    const html = renderGlyphs(
      Array.from({ length: 32 }, (_, index) =>
        createElement(Glyph, {
          key: index,
          type: PIECES[index % PIECES.length],
          color: index % 2 === 0 ? 'white' : 'black',
        }),
      ),
    );
    const defs = Array.from(html.matchAll(/<defs>([\s\S]*?)<\/defs>/g), (match) => match[1] ?? '').join('');
    const ids = Array.from(defs.matchAll(/\bid="([^"]+)"/g), (match) => match[1] ?? '');

    expect(ids).toHaveLength(128);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
