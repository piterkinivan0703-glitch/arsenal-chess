import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync(new URL('./style.css', import.meta.url), 'utf8');
const overlay = readFileSync(new URL('./TutorialOverlay.tsx', import.meta.url), 'utf8');
const styles = css.slice(css.lastIndexOf('/* Общая мобильная раскладка'));
const rule = (selector: string) => {
  const safe = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = styles.match(new RegExp(`${safe}\\s*\\{([^}]+)\\}`));
  expect(match, selector).not.toBeNull();
  return match![1]!;
};

describe('мобильная модалка пресетов и обучение', () => {
  it('общий пикер ограничен viewport и переносит название, бейджи и метаданные', () => {
    expect(styles).toContain('@media (max-width: 480px)');
    expect(rule('.preset-picker-modal')).toMatch(/max-width:\s*100%/);
    expect(rule('.preset-picker-modal')).toMatch(/min-width:\s*0/);
    expect(rule('.preset-picker-list')).toMatch(/overflow-x:\s*hidden/);
    expect(rule('.preset-picker-card')).toMatch(/min-width:\s*0/);
    expect(rule('.preset-picker-head')).toMatch(/flex-wrap:\s*wrap/);
    expect(rule('.preset-picker-badges')).toMatch(/flex-wrap:\s*wrap/);
    expect(rule('.preset-picker-head strong')).toMatch(/overflow-wrap:\s*anywhere/);
    expect(rule('.preset-picker-meta')).toMatch(/overflow-wrap:\s*anywhere/);
    expect(styles).not.toContain('.hotseat-preset-picker');
  });
  it('способность следует за доской, объяснение находится в потоке ниже игровых панелей', () => {
    expect(rule('.tutorial-root .game-aside .selected-panel')).toMatch(/order:\s*-2/);
    expect(rule('.tutorial-root .tutorial-hint')).toMatch(/position:\s*static/);
    expect(overlay).toMatch(/<\/div>\s*<div className="tutorial-hint"/);
    expect(styles).not.toMatch(/\.tutorial-root \.tutorial-hint\s*\{[^}]*position:\s*(fixed|absolute)/);
  });
});
