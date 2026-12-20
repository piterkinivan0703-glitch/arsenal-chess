import { describe, expect, it } from 'vitest';
import { defaultCatalog, getEntry } from '@arsenal/catalog';
import { resources } from './i18n';
import { tags, descriptions } from './data';

describe('названия классических фигур', () => {
  it('король вместо командира в каталоге, справочнике и переводах', () => {
    expect(defaultCatalog.pieces.find(p => p.type === 'commander')?.name).toBe('Король');
    expect(getEntry('commander')?.name).toBe('Король');
    expect(JSON.stringify(getEntry('commander'))).not.toMatch(/командир/i);
    expect(resources.ru.translation.piece.commander).toBe('Король');
    expect(resources.en.translation.piece.commander).toBe('King');
    expect(resources.ru.translation.codex.roles.commander).toBe('Король');
    expect(tags.commander).toBe('КОР');
  });
  it.each([['rook','Ладья','Rook'],['bishop','Слон','Bishop'],['queen','Ферзь','Queen']] as const)('%s: названия и описание', (id,ru,en) => {
    expect(resources.ru.translation.piece[id]).toBe(ru);
    expect(resources.en.translation.piece[id]).toBe(en);
    expect(getEntry(id)?.name).toBe(ru);
    expect(descriptions[id]).toContain('на любое расстояние');
  });
});
