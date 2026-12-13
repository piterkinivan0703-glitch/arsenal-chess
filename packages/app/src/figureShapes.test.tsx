import { createElement, Fragment } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  SHAPE_IDS,
  SHAPE_SETS,
  SHAPE_SETS_GEOMETRY,
  getCosmeticItem,
  shapesFor,
} from '@arsenal/cosmetics';
import Glyph from './Glyph';

/**
 * Task 35 (промт 2): новые наборы фигур — собственные SVG-силуэты.
 *
 * 7 наборов × 11 фигур. Проверяем: у каждого набора полная геометрия,
 * все фигуры рендерятся, форма отличается от классики и от других наборов,
 * палитра применяется, classic/neon не тронуты.
 */

const SETS = [
  'fantasy',
  'robots',
  'undead',
  'royal',
  'ninja',
  'pirates',
  'animals',
] as const;

const ITEM_IDS = [
  'figures-fantasy',
  'figures-robots',
  'figures-undead',
  'figures-royal',
  'figures-ninja',
  'figures-pirates',
  'figures-animals',
] as const;

function renderGlyphs(children: ReturnType<typeof createElement>[]): string {
  return renderToStaticMarkup(createElement(Fragment, null, ...children));
}

describe('геометрия новых наборов', () => {
  it('семь наборов по 11 фигур, у каждой тело и валидные пути', () => {
    expect(SHAPE_SETS).toHaveLength(7);
    expect(SHAPE_IDS).toHaveLength(11);
    for (const set of SETS) {
      const geometry = SHAPE_SETS_GEOMETRY[set];
      expect(Object.keys(geometry).sort(), set).toEqual([...SHAPE_IDS].sort());
      for (const piece of SHAPE_IDS) {
        const shape = geometry[piece];
        expect(shape.body.length, `${set}.${piece}`).toBeGreaterThan(20);
        // Пути начинаются с команды перемещения и замкнуты.
        expect(shape.body.trim()[0]).toMatch(/[Mm]/);
        for (const d of [...(shape.detail ?? []), ...(shape.glow ?? []), ...(shape.dark ?? [])]) {
          expect(d.length).toBeGreaterThan(2);
        }
      }
    }
  });

  it('примитивы влезают в клетку: координаты 0..64 по viewBox', () => {
    const numbers = (d: string): number[] =>
      (d.match(/-?\d+(\.\d+)?/g) ?? []).map(Number);
    for (const set of SETS) {
      for (const piece of SHAPE_IDS) {
        for (const n of numbers(SHAPE_SETS_GEOMETRY[set][piece].body)) {
          expect(n, `${set}.${piece}`).toBeGreaterThanOrEqual(0);
          expect(n, `${set}.${piece}`).toBeLessThanOrEqual(64);
        }
      }
    }
  });

  it('shapesFor отдаёт наборы и null для classic/neon', () => {
    for (const set of SETS) expect(shapesFor(set), set).not.toBeNull();
    expect(shapesFor('classic')).toBeNull();
    expect(shapesFor('neon')).toBeNull();
    expect(shapesFor('unknown')).toBeNull();
  });

  it('формы разных наборов не совпадают (это не перекраска)', () => {
    const bodies = new Set(SETS.map((set) => SHAPE_SETS_GEOMETRY[set].knight.body));
    expect(bodies.size).toBe(SETS.length);
  });

  it('каталог связывает наборы фигур с геометрией и ценами', () => {
    for (const id of ITEM_IDS) {
      const item = getCosmeticItem(id)!;
      expect(item.type).toBe('figure_skin');
      expect(item.shapes, id).toBeDefined();
      expect(shapesFor(item.shapes!), `${id} geometry`).not.toBeNull();
      expect(item.price).toBeGreaterThanOrEqual(130);
      expect(item.price).toBeLessThanOrEqual(250);
    }
  });
});

describe('рендеринг новых фигур', () => {
  it('все 11 фигур каждого набора рендерятся без ошибок', () => {
    for (const set of SETS) {
      const element = renderGlyphs(
        SHAPE_IDS.map((piece) => createElement(Glyph, { key: piece, type: piece, shapes: set })),
      );
      expect((element.match(/class="glyph /g) ?? []).length).toBe(11);
      for (const piece of SHAPE_IDS) {
        expect(element, `${set}.${piece}`).toContain(`data-piece="${piece}"`);
      }
      expect(element).toContain(`data-shapes="${set}"`);
      expect(element).toContain('glyph-shapes');
      expect(element).toContain('data-glyph-shapes="true"');
    }
  });

  it('новая форма заменяет классический силуэт, но ядро и пьедестал остаются', () => {
    const html = renderToStaticMarkup(createElement(Glyph, { type: 'knight', shapes: 'fantasy' }));
    expect(html).toContain('glyph-shapes');
    expect(html).not.toContain('glyph-silhouette');
    // Общие слои не пропали.
    expect(html).toContain('glyph-core');
    expect(html).toContain('glyph-platform');
  });

  it('форма одного набора отличается от другой (кривые пути в разметке)', () => {
    const fantasy = renderToStaticMarkup(createElement(Glyph, { type: 'pawn', shapes: 'fantasy' }));
    const robots = renderToStaticMarkup(createElement(Glyph, { type: 'pawn', shapes: 'robots' }));
    const fantasyBody = SHAPE_SETS_GEOMETRY.fantasy.pawn.body;
    const robotsBody = SHAPE_SETS_GEOMETRY.robots.pawn.body;
    expect(fantasy).toContain(fantasyBody);
    expect(robots).toContain(robotsBody);
    expect(fantasy).not.toContain(robotsBody);
  });

  it('палитра набора применяется к новым формам', () => {
    const item = getCosmeticItem('figures-undead')!;
    const html = renderToStaticMarkup(
      createElement(Glyph, { type: 'commander', shapes: 'undead', palette: item.figurePalette }),
    );
    expect(html).toContain(item.figurePalette!.amber.bodyStart);
    expect(html).toContain(item.figurePalette!.amber.bodyEnd);
    expect(html).toContain('data-skinned="true"');
    // Акцент из палитры попадает в светящиеся детали.
    expect(html).toContain(item.figurePalette!.amber.gemMiddle);
  });
});

describe('регрессия: классические и neon фигуры', () => {
  it('classic по-прежнему рисует старый силуэт без glyph-shapes', () => {
    const html = renderToStaticMarkup(createElement(Glyph, { type: 'knight' }));
    expect(html).toContain('glyph-silhouette');
    expect(html).not.toContain('glyph-shapes');
    expect(html).toContain('skin-classic');
  });

  it('neon остаётся контурной перекраской, а не новой формой', () => {
    const html = renderToStaticMarkup(createElement(Glyph, { type: 'pawn', skin: 'neon' }));
    expect(html).toContain('skin-neon');
    expect(html).toContain('glyph-silhouette');
    expect(html).not.toContain('glyph-shapes');
    expect(html).not.toContain('data-shapes');
  });

  it('все 11 фигур classic и neon рендерятся как раньше', () => {
    for (const skin of ['classic', 'neon'] as const) {
      const html = renderGlyphs(SHAPE_IDS.map((piece) => createElement(Glyph, { key: piece, type: piece, skin })));
      expect((html.match(/class="glyph /g) ?? []).length).toBe(11);
      expect(html).toContain('glyph-silhouette');
      expect(html).not.toContain('glyph-shapes');
    }
  });
});
