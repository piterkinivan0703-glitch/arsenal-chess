import { createElement, isValidElement } from 'react';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { encyclopediaEntries } from '@arsenal/catalog';
import RoomLobby, {
  ArmyPhaseBar,
  LobbyCodexButton,
  RevealWaitBar,
  isLobbyCodexPickable,
} from './RoomLobby';
import type { LobbyView } from './RoomLobby';
import { EncyclopediaView, codexReducer, initCodexState } from './Encyclopedia';
import type { ArenaClientLike } from './ratedTypes';
import { setLanguage, t } from './i18n';

afterEach(() => {
  setLanguage('ru');
});

type PropsMap = Record<string, unknown>;

/** Рекурсивно ищет элемент по data-testid, раскрывая функциональные компоненты без хуков. */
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

describe('Справочник в онлайн-лобби (RoomLobby)', () => {
  it('панель расстановки показывает кнопку «Справочник» с иконкой рядом с таймером и открывает Справочник', () => {
    let opened = false;
    const onOpenCodex = vi.fn(() => {
      opened = true;
    });
    const el = ArmyPhaseBar({
      status: 'open',
      connDot: 'green',
      secondsLeft: 42,
      onOpenCodex,
      t,
    });
    const html = renderToStaticMarkup(el);
    expect(html).toContain('42 с');
    expect(html).toContain('data-testid="lobby-codex-open"');
    expect(html).toContain('class="codex-open-btn"');
    expect(html).toContain('<svg');
    expect(html).toContain('Справочник');
    expect(html).not.toContain('army-timer danger');

    const button = findByTestId(el, 'lobby-codex-open');
    expect(button).toBeDefined();
    (button!.props.onClick as () => void)();
    expect(onOpenCodex).toHaveBeenCalledTimes(1);
    expect(opened).toBe(true);

    // В фазе выбора армии (до отправки) открывается Кодекс с кнопкой «Добавить в армию».
    expect(isLobbyCodexPickable('army', false)).toBe(true);
    const codexHtml = renderToStaticMarkup(
      createElement(EncyclopediaView, {
        t,
        state: initCodexState('archer'),
        dispatch: (a) => codexReducer(initCodexState('archer'), a),
        entries: encyclopediaEntries,
        onClose: () => undefined,
        onPick: () => undefined,
      }),
    );
    expect(codexHtml).toContain('data-testid="codex-add"');
  });

  it('экран ожидания раскрытия показывает кнопку «Справочник» и открывает её в read-only режиме', () => {
    const onOpenCodex = vi.fn();
    const el = RevealWaitBar({
      status: 'open',
      connDot: 'green',
      onOpenCodex,
      t,
    });
    const html = renderToStaticMarkup(el);
    expect(html).toContain('data-testid="lobby-wait-codex-open"');
    expect(html).toContain('class="codex-open-btn"');
    expect(html).toContain('<svg');
    expect(html).toContain('Справочник');

    const button = findByTestId(el, 'lobby-wait-codex-open');
    expect(button).toBeDefined();
    (button!.props.onClick as () => void)();
    expect(onOpenCodex).toHaveBeenCalledTimes(1);

    // После отправки армии и в ожидании раскрытия Кодекс строго read-only (без onPick).
    expect(isLobbyCodexPickable('army', true)).toBe(false);
    expect(isLobbyCodexPickable('reveal-wait', true)).toBe(false);
    const readOnlyHtml = renderToStaticMarkup(
      createElement(EncyclopediaView, {
        t,
        state: initCodexState('archer'),
        dispatch: (a) => codexReducer(initCodexState('archer'), a),
        entries: encyclopediaEntries,
        onClose: () => undefined,
      }),
    );
    expect(readOnlyHtml).not.toContain('data-testid="codex-add"');
  });

  it('при ≤10 секундах таймер подсвечивается опасным, кнопки локализуются на EN', () => {
    setLanguage('en');
    const armyHtml = renderToStaticMarkup(
      createElement(ArmyPhaseBar, {
        status: 'open',
        connDot: 'green',
        secondsLeft: 9,
        onOpenCodex: () => undefined,
        t,
      }),
    );
    expect(armyHtml).toContain('army-timer danger');
    expect(armyHtml).toContain('Encyclopedia');
    expect(armyHtml).toContain("Commander&#x27;s Handbook");

    const waitHtml = renderToStaticMarkup(
      createElement(RevealWaitBar, {
        status: 'open',
        connDot: 'green',
        onOpenCodex: () => undefined,
        t,
      }),
    );
    expect(waitHtml).toContain('data-testid="lobby-wait-codex-open"');
    expect(waitHtml).toContain('Encyclopedia');
  });

  it('LobbyCodexButton рендерит видимую кнопку с aria-label, иконкой и обработчиком клика', () => {
    const onClick = vi.fn();
    const el = LobbyCodexButton({ onClick, t });
    const html = renderToStaticMarkup(el);
    expect(html).toContain('data-testid="lobby-codex-open"');
    expect(html).toContain('aria-label="Справочник"');
    expect(html).toContain('<svg');
    const btn = findByTestId(el, 'lobby-codex-open');
    (btn!.props.onClick as () => void)();
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('стартовый экран RoomLobby (entry) рендерит кнопку «Справочник» без открытой модалки', () => {
    const fake = {
      getStatus: () => 'closed',
      onStatus: () => () => undefined,
      onMessage: () => () => undefined,
      connect: () => undefined,
      close: () => undefined,
    } as unknown as ArenaClientLike;
    const html = renderToStaticMarkup(
      createElement(RoomLobby, {
        client: fake as never,
        onExit: () => undefined,
        onOnlineGame: () => undefined,
        onToast: () => undefined,
      }),
    );
    expect(html).toContain('Играйте');
    expect(html).toContain('data-testid="lobby-codex-open"');
    expect(html).toContain('Справочник');
    expect(html).toContain('<svg');
    expect(html).not.toContain('codex-overlay');
  });

  it('добавление фигур из Кодекса разрешено только в view="army" до отправки армии', () => {
    const readOnlyViews: LobbyView[] = ['entry', 'queue', 'waiting', 'reveal-wait', 'reveal'];
    for (const v of readOnlyViews) {
      expect(isLobbyCodexPickable(v, false)).toBe(false);
      expect(isLobbyCodexPickable(v, true)).toBe(false);
    }
    expect(isLobbyCodexPickable('army', false)).toBe(true);
    expect(isLobbyCodexPickable('army', true)).toBe(false);
  });
});
