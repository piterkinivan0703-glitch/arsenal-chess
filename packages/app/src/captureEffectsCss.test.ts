import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { COSMETIC_ITEMS } from '@arsenal/cosmetics';

const css = readFileSync(new URL('./style.css', import.meta.url), 'utf8');
const game = readFileSync(new URL('./Game.tsx', import.meta.url), 'utf8');
const graphic = readFileSync(new URL('./CaptureEffect.tsx', import.meta.url), 'utf8');
describe('визуализация эффектов взятия', () => {
  it('каждый эффект имеет описание и путь отображения на поле и в коллекции', () => {
    expect(game).toContain('<CaptureEffect effect={cosmetic.effect}/>');
    expect(css).toMatch(/\.fx-element\s*\{[^}]*animation:elementCapture/);
    for (const effect of COSMETIC_ITEMS.filter(x => x.type === 'capture_effect')) {
      expect(effect.description.trim()).not.toBe('');
      expect(effect.descriptionEn.trim()).not.toBe('');
      expect(css).toContain(`.effect-preview.effect-${effect.effect}`);
      if (!['particles','flash','wave','lightning'].includes(effect.effect!)) expect(css).toContain(`.fx-${effect.effect},`);
    }
  });
  it('частицы действительно расходятся и молния — жёлтый SVG, не полоска', () => {
    expect(graphic).toContain('data-testid="capture-particles"');
    expect(graphic).toContain('length: 6');
    expect(css).toMatch(/\.particles i\{[^}]*animation:particleScatter/);
    expect(css).toContain('@keyframes particleScatter');
    expect(graphic).toContain('data-testid="capture-lightning"');
    expect(graphic).toContain('<svg');
    expect(graphic).toContain('fill="#FFD700"');
    expect(css).not.toContain('.fx-lightning,.effect-preview.effect-lightning i{background:linear-gradient');
  });
});
