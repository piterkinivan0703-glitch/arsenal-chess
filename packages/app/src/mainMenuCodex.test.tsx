import { isValidElement } from 'react';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import Menu, { MainMenuCodexButton, MainMenuCodexDialog } from './Menu';
import CodexDialog from './CodexDialog';
import Encyclopedia from './Encyclopedia';
import { setLanguage, t } from './i18n';

afterEach(() => {
  setLanguage('ru');
});

type PropsMap = Record<string, unknown>;

function baseMenuProps() {
  const noop = () => undefined;
  return {
    title: 'Новичок',
    onBotGame: noop,
    onHotseat: noop,
    onOnline: noop,
    onSettings: noop,
    onRated: noop,
    onProfile: noop,
    onLeaderboard: noop,
    onCollection: noop,
    rating: null,
    season: null,
    gold: 100,
  };
}

function findByTestId(node: ReactNode, id: string): { props: PropsMap } | undefined {
  if (node === null || node === undefined || typeof node === 'boolean') return undefined;
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findByTestId(child as ReactNode, id);
      if (found) return found;
    }
    return undefined;
  }
  if (!isValidElement(node)) return undefined;
  const props = node.props as PropsMap;
  if (props['data-testid'] === id) return { props };
  if (typeof node.type === 'function') {
    return findByTestId((node.type as (p: PropsMap) => ReactNode)(props), id);
  }
  return findByTestId(props.children as ReactNode, id);
}

describe('Справочник в главном меню (Menu)', () => {
  it('рендерит кнопку «Справочник» (.codex-open-btn) с иконкой книги рядом с «Настройки» и без открытой модалки', () => {
    const html = renderToStaticMarkup(<Menu {...baseMenuProps()} />);
    expect(html).toContain('class="menu-secondary-row"');
    expect(html).toContain('Настройки');
    expect(html).toContain('data-testid="main-menu-codex-open"');
    expect(html).toContain('class="codex-open-btn"');
    expect(html).toContain('<svg');
    expect(html).toContain('Справочник');
    expect(html).not.toContain('codex-overlay');
    // Все существующие режимы остаются на месте.
    expect(html).toContain('Игра с ботом');
    expect(html).toContain('Хотсит');
    expect(html).toContain('Игра с друзьями');
    expect(html).toContain('Рейтинг');
    expect(html).toContain('Коллекция');
  });

  it('локализует кнопку «Справочник» в главном меню на английский язык', () => {
    setLanguage('en');
    const html = renderToStaticMarkup(<Menu {...baseMenuProps()} />);
    expect(html).toContain('data-testid="main-menu-codex-open"');
    expect(html).toContain('Settings');
    expect(html).toContain('Encyclopedia');
    expect(html).toContain("Commander&#x27;s Handbook");
    expect(html).not.toContain('Справочник');
  });

  it('клик по кнопке открывает CodexDialog в строгом read-only режиме (без onPick) и закрывает по onClose', () => {
    let codexOpen = false;
    const handleOpen = vi.fn(() => {
      codexOpen = true;
    });
    const handleClose = vi.fn(() => {
      codexOpen = false;
    });

    // До клика диалог не рендерится.
    expect(MainMenuCodexDialog({ open: codexOpen, onClose: handleClose })).toBeNull();

    // Клик по кнопке открывает диалог.
    const buttonTree = MainMenuCodexButton({ onClick: handleOpen, t });
    const button = findByTestId(buttonTree, 'main-menu-codex-open');
    expect(button).toBeDefined();
    expect(button!.props.className).toBe('codex-open-btn');
    expect(button!.props['aria-label']).toBe('Справочник');
    (button!.props.onClick as () => void)();
    expect(handleOpen).toHaveBeenCalledTimes(1);
    expect(codexOpen).toBe(true);

    // Открытый диалог — CodexDialog строго без onPick и getPickStatus.
    const dialogEl = MainMenuCodexDialog({ open: codexOpen, onClose: handleClose });
    expect(isValidElement(dialogEl)).toBe(true);
    expect(dialogEl!.type).toBe(CodexDialog);
    const dialogProps = dialogEl!.props as PropsMap;
    expect('onPick' in dialogProps).toBe(false);
    expect(dialogProps.onPick).toBeUndefined();
    expect(dialogProps.getPickStatus).toBeUndefined();
    expect(dialogProps.onClose).toBe(handleClose);

    // С этими же пропсами Encyclopedia рендерит 10 карточек и детали без кнопки «Добавить в армию».
    const detailHtml = renderToStaticMarkup(
      <Encyclopedia onClose={dialogProps.onClose as () => void} initialId="archer" />,
    );
    expect(detailHtml).toContain('data-testid="codex-detail" data-piece="archer"');
    expect(detailHtml).not.toContain('data-testid="codex-add"');
    expect(detailHtml).not.toContain('Добавить в армию');

    // Закрытие диалога возвращает состояние в false.
    (dialogProps.onClose as () => void)();
    expect(handleClose).toHaveBeenCalledTimes(1);
    expect(codexOpen).toBe(false);
    expect(MainMenuCodexDialog({ open: codexOpen, onClose: handleClose })).toBeNull();
  });

  it('не рендерит кнопку «Добавить в армию» ни для одной из 10 фигур в read-only режиме', () => {
    const html = renderToStaticMarkup(<Encyclopedia onClose={() => undefined} />);
    expect(html.match(/data-testid="codex-card-/g) ?? []).toHaveLength(10);
    expect(html).not.toContain('codex-add');
  });
});
