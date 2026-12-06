import { createElement, isValidElement } from 'react';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import RoomLobby, { ArmyPhaseBar } from './RoomLobby';
import type { ArenaClientLike } from './ratedTypes';
import { setLanguage, t } from './i18n';

afterEach(() => {
  setLanguage('ru');
});

function findByTestId(node: ReactNode, id: string): { props: Record<string, unknown> } | undefined {
  if (!isValidElement(node)) return undefined;
  const props = node.props as Record<string, unknown>;
  if (props['data-testid'] === id) return { props };
  const children = (props.children ?? []) as ReactNode[];
  const list = Array.isArray(children) ? children : [children];
  for (const child of list) {
    const found = findByTestId(child, id);
    if (found) return found;
  }
  return undefined;
}

describe('Кодекс в онлайн-лобби (RoomLobby)', () => {
  it('панель расстановки показывает кнопку «Кодекс» рядом с таймером и вызывает onOpenCodex', () => {
    const onOpenCodex = vi.fn();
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
    expect(html).toContain('Кодекс');
    expect(html).not.toContain('army-timer danger');

    const button = findByTestId(el, 'lobby-codex-open');
    expect(button).toBeDefined();
    (button!.props.onClick as () => void)();
    expect(onOpenCodex).toHaveBeenCalledTimes(1);
  });

  it('при ≤10 секундах таймер подсвечивается опасным, кнопка локализуется на EN', () => {
    setLanguage('en');
    const html = renderToStaticMarkup(
      createElement(ArmyPhaseBar, {
        status: 'open',
        connDot: 'green',
        secondsLeft: 9,
        onOpenCodex: () => undefined,
        t,
      }),
    );
    expect(html).toContain('army-timer danger');
    expect(html).toContain('Codex');
    expect(html).toContain("Commander&#x27;s Handbook");
  });

  it('стартовый экран лобби рендерится без падения', () => {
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
    expect(html).not.toContain('codex-overlay');
  });
});
