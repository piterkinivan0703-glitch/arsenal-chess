import { describe, expect, it } from 'vitest';
import { encyclopediaEntries } from '@arsenal/catalog';
import { resources } from './i18n';
import { descriptions } from './data';

const expected: Record<string, string> = {
  commander: 'Главная фигура. Его потеря — поражение',
  pawn: 'Идёт вперёд, бьёт по диагонали',
  striker: 'Выстрел через одну клетку',
  shieldbearer: 'Начинает бой под щитом',
  knight: 'Прыгает буквой Г через фигуры',
  archer: 'Выстрел на расстояние до трёх клеток',
  priest: 'Даёт щит союзнику рядом',
  iceMage: 'Замораживает врага на один ход',
  dragon: 'Дышит огнём по трём клеткам',
  egg: 'Яйцо → дракончик → дракон',
  manaCrystal: 'Даёт дополнительную ману',
  rook: 'Ходит по прямой на любое расстояние',
  bishop: 'Ходит по диагонали на любое расстояние',
  queen: 'Ходит как ладья и слон вместе',
};
describe('утверждённые подзаголовки', () => {
  it('все 14 фигур используют одну строку в каталоге и справочнике, на двух языках', () => {
    expect(encyclopediaEntries).toHaveLength(14);
    for (const e of encyclopediaEntries) {
      expect(e.epithet, e.id).toBe(expected[e.id]);
      expect(descriptions[e.id]).toBe(expected[e.id]);
      expect(resources.ru.translation.pieceTagline[e.id]).toBe(expected[e.id]);
      expect(resources.en.translation.pieceTagline[e.id]).toBe(e.epithetEn);
      expect(e.epithetEn?.trim().length).toBeGreaterThan(5);
    }
  });
});
