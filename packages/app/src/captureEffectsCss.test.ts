import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { COSMETIC_ITEMS } from '@arsenal/cosmetics';

const css = readFileSync(new URL('./style.css', import.meta.url), 'utf8');
const game = readFileSync(new URL('./Game.tsx', import.meta.url), 'utf8');
describe('визуализация эффектов взятия', () => {
  it('каждый эффект имеет описание и путь отображения на поле и в коллекции', () => {
    expect(game).toContain('fx-element fx-${cosmetic.effect}');
    expect(css).toMatch(/\.fx-element\s*\{[^}]*animation:elementCapture/);
    for (const effect of COSMETIC_ITEMS.filter(x => x.type === 'capture_effect')) {
      expect(effect.description.trim()).not.toBe('');
      expect(effect.descriptionEn.trim()).not.toBe('');
      expect(css).toContain(`.effect-preview.effect-${effect.effect}`);
      if (!['particles','flash','wave'].includes(effect.effect!)) {
        expect(css).toContain(`.fx-${effect.effect},`);
      }
    }
  });
});
