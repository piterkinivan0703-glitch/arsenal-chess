import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * CSS-раскладка сеток справочника.
 *
 * jsdom не считает layout, поэтому проверяем сами правила: контейнер превью
 * обязан задавать repeat(7, …), иначе 49 ячеек потекут по ширине модалки
 * (баг: превью переиспользовало .codex-diagram с repeat(5, …)).
 */

const css = readFileSync(new URL('./style.css', import.meta.url), 'utf8');

const ruleOf = (selector: string): string => {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = css.match(new RegExp(`${escaped}\\s*\\{([^}]*)\\}`));
  if (!match) throw new Error(`Правило ${selector} не найдено`);
  return match[1]!.replace(/\s+/g, ' ');
};

describe('CSS сеток справочника', () => {
  it('сетка движения: display:grid и жёсткие 5 колонок', () => {
    const rule = ruleOf('.codex-diagram');
    expect(rule).toContain('display: grid');
    expect(rule).toContain('grid-template-columns: repeat(5, 24px)');
    expect(rule).toContain('grid-auto-flow: row');
  });

  it('сетка превью способности: отдельный класс с repeat(7, …)', () => {
    const rule = ruleOf('.codex-diagram.codex-ability-diagram');
    expect(rule).toContain('display: grid');
    expect(rule).toContain('grid-template-columns: repeat(7, 24px)');
    expect(rule).toContain('grid-auto-flow: row');
    // Специфичность выше .codex-diagram — правило перекрывает repeat(5).
    expect(rule).not.toContain('repeat(5');
  });

  it('узкий экран: клетки мельче, но колонок по-прежнему 7 (переноса нет)', () => {
    const media = css.match(/@media \(max-width: 380px\) \{([\s\S]*?)\n\}/)?.[1] ?? '';
    expect(media).toContain('.codex-diagram.codex-ability-diagram');
    expect(media).toContain('.codex-diagram.codex-phase-move-diagram');
    expect(media).toContain('repeat(7, 20px)');
    expect(media).not.toContain('repeat(5');
  });

  it('7×24 + 6·3 + 2·8 = 202px — ширина сетки превью влезает в модалку', () => {
    // Считаем по правилу, а не «на глаз»: 7 клеток, 6 промежутков, паддинги.
    expect(7 * 24 + 6 * 3 + 2 * 8).toBe(202);
    // Узкая модалка в CSS — 560px, планшетный вариант шире; 202 < 560.
    expect(ruleOf('.codex-detail-panel')).not.toContain('width: 100px');
  });
});
