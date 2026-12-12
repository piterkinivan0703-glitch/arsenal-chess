import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { defaultCatalog } from '@arsenal/catalog';
import { validateArmy } from '@arsenal/rules-engine';
import type { ArmyUnit } from '@arsenal/rules-engine';
import Builder, { addUnitToArmy, firstFreeSquare, getArmyPickStatus } from './Builder';
import { makePreset } from './data';

describe('Справочник в конструкторе армии: лимиты и добавление', () => {
  it('первая свободная клетка — в стартовой зоне своей стороны', () => {
    expect(firstFreeSquare([], 'white')).toBe('d1');
    expect(firstFreeSquare([], 'black')).toBe('d8');
    expect(firstFreeSquare([{ type: 'commander', square: 'd1' }], 'white')).toBe('e1');
  });

  it('командир, кристалл и дракон — не более одного («Достигнут лимит»)', () => {
    let units: ArmyUnit[] = [];
    for (const id of ['commander', 'manaCrystal', 'dragon']) {
      expect(getArmyPickStatus(units, id, 'white', 50)).toBe('ok');
      units = addUnitToArmy(units, id, 'white', 50)!;
      expect(getArmyPickStatus(units, id, 'white', 50)).toBe('limit');
      expect(addUnitToArmy(units, id, 'white', 50)).toBeNull();
    }
    // Тяжёлый слот (вес ≥ 8) уже занят драконом — вторая тяжёлая фигура запрещена.
    expect(units).toHaveLength(3);
    expect(validateArmy(units, 'white', 50, defaultCatalog).some((e) => e.code === 'TOO_MANY_HEAVY')).toBe(false);
    expect(validateArmy(units, 'white', 50, defaultCatalog).some((e) => e.code === 'TOO_MANY_CRYSTALS')).toBe(false);
  });

  it('обычная фигура, уже присутствующая в армии, получает статус «Уже в армии»', () => {
    const units: ArmyUnit[] = [{ type: 'commander', square: 'e1' }];
    expect(getArmyPickStatus(units, 'archer', 'white', 36)).toBe('ok');
    const next = addUnitToArmy(units, 'archer', 'white', 36);
    expect(next).toEqual([
      { type: 'commander', square: 'e1' },
      { type: 'archer', square: 'd1' },
    ]);
    // Входной массив не мутируется.
    expect(units).toEqual([{ type: 'commander', square: 'e1' }]);
    expect(getArmyPickStatus(next!, 'archer', 'white', 36)).toBe('already');
    expect(addUnitToArmy(next!, 'archer', 'white', 36)).toBeNull();
  });

  it('превышение лимита веса блокирует добавление', () => {
    // Маг льда после баланса весит 4 (было 5) — лимит 3 его не пропускает.
    const units: ArmyUnit[] = [{ type: 'commander', square: 'e1' }];
    expect(getArmyPickStatus(units, 'iceMage', 'white', 3)).toBe('limit');
    expect(addUnitToArmy(units, 'iceMage', 'white', 3)).toBeNull();
    expect(getArmyPickStatus(units, 'iceMage', 'white', 4)).toBe('ok');
  });

  it('заполненные 16 клеток зоны блокируют любые добавления', () => {
    const full: ArmyUnit[] = [];
    for (const rank of [1, 2]) {
      for (const file of 'abcdefgh') full.push({ type: 'pawn', square: `${file}${rank}` });
    }
    expect(firstFreeSquare(full, 'white')).toBeNull();
    expect(getArmyPickStatus(full, 'commander', 'white', 50)).toBe('limit');
    expect(addUnitToArmy(full, 'commander', 'white', 50)).toBeNull();
  });

  it('фигуры Циана ставятся на 8–7 горизонтали и не мутируют пресет', () => {
    const preset = makePreset('Классика', 'black');
    const snapshot = structuredClone(preset);
    const next = addUnitToArmy(preset, 'iceMage', 'black', 50);
    expect(preset).toEqual(snapshot);
    const added = next?.[next.length - 1];
    expect(added?.type).toBe('iceMage');
    expect(Number(added?.square[1])).toBeGreaterThanOrEqual(7);
  });

  it('Builder рендерит кнопку «Справочник» рядом с фильтрами без открытия модалки по умолчанию', () => {
    const noop = () => undefined;
    const html = renderToStaticMarkup(
      createElement(Builder, {
        armies: { white: makePreset('Классика', 'white'), black: makePreset('Классика', 'black') },
        limit: 36,
        side: 'white',
        setSide: noop,
        setLimit: noop,
        setArmy: noop,
        start: noop,
      }),
    );
    expect(html).toContain('data-testid="builder-codex-open"');
    expect(html).toContain('Справочник');
    expect(html).not.toContain('codex-overlay');
  });
});
