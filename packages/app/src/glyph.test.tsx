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
  'egg',
  'manaCrystal',
] as const;
const SIDES = ['white', 'black'] as const;

function renderGlyphs(children: ReturnType<typeof createElement>[]) {
  return renderToStaticMarkup(createElement(Fragment, null, ...children));
}

describe('SVG-глифы фигур', () => {
  it('рендерит все 11 фигур для обеих сторон без падений', () => {
    const elements = PIECES.flatMap((type) =>
      SIDES.map((side) => createElement(Glyph, { key: `${type}-${side}`, type, color: side })),
    );
    const html = renderGlyphs(elements);

    expect((html.match(/class="glyph /g) ?? [])).toHaveLength(22);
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

    expect((html.match(/<linearGradient\b[^>]*data-gradient="body"/g) ?? [])).toHaveLength(22);
    expect((html.match(/<radialGradient\b[^>]*data-gradient="core"/g) ?? [])).toHaveLength(22);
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

  it('яйцо дракона: фаза 1 — скорлупа, фаза 2 — дракончик, фаза 3 — глиф дракона', () => {
    const phase1 = renderGlyphs([createElement(Glyph, { type: 'egg', color: 'white', phase: 1 })]);
    const phase2 = renderGlyphs([createElement(Glyph, { type: 'egg', color: 'white', phase: 2 })]);

    expect(phase1).toContain('data-piece="egg"');
    expect(phase1).toContain('data-phase="1"');
    expect(phase1).toContain('glyph-egg');
    expect(phase2).toContain('data-phase="2"');
    expect(phase2).toContain('glyph-egg-hatchling');
    // Фаза 3 — каталог меняет тип на dragon, поэтому рендерится обычный дракон.
    const phase3 = renderGlyphs([createElement(Glyph, { type: 'dragon', color: 'white' })]);
    expect(phase3).toContain('glyph-dragon');
  });
});

describe('классические фигуры', () => {
  it('король отображается с сокращением КОР', () => {
    const html=renderToStaticMarkup(createElement(Glyph,{type:'commander'}));
    expect(html).toContain('КОР');
    expect(html).not.toContain('КОМ');
  });
  it('конь — цельный изогнутый силуэт без внутренних вырезов и камня', () => {
    for(const color of ['white','black']) {
      const html=renderToStaticMarkup(createElement(Glyph,{type:'knight',color,detail:'full'}));
      const shape=html.match(/<g class="glyph-silhouette glyph-knight">(.*?)<\/g>/)?.[1] ?? '';
      expect(shape).toContain('C');
      expect((shape.match(/<path/g) ?? [])).toHaveLength(2);
      expect(shape).not.toContain('evenodd');
      expect((shape.match(/<circle/g) ?? [])).toHaveLength(2);
      expect(html).not.toContain('glyph-engraving');
      expect(html).not.toContain('glyph-core');
    }
  });
  it.each(['rook','bishop','queen'])('%s имеет собственный силуэт',type=>{
    expect(renderToStaticMarkup(createElement(Glyph,{type}))).toContain(`glyph-${type}`);
  });
});
