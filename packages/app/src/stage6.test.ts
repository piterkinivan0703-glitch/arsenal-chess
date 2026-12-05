import { createElement } from 'react';
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { createGame } from '@arsenal/rules-engine';
import {
  buyItem,
  createAccount,
  equipItem,
  gameCosmetics,
} from '@arsenal/cosmetics';
import type { CosmeticAccount, CosmeticItem } from '@arsenal/cosmetics';
import Collection from './Collection';
import Legal from './Legal';
import Settings from './Settings';
import Game from './Game';
import { makePreset } from './data';

/**
 * Дым-тесты экрана «Коллекция», правовых страниц и применения скинов в Game.
 * SSR без DOM: ловим падения и проверяем ключевую разметку до открытия браузера.
 */

const noop = () => undefined;

function maxedAccount(): CosmeticAccount {
  let account = createAccount('p_test', 1000);
  for (const id of ['board-marble', 'figures-neon', 'effect-wave']) {
    const bought = buyItem(account, id);
    expect(bought.ok).toBe(true);
    if (!bought.ok) continue;
    account = bought.account;
    const equipped = equipItem(account, id);
    expect(equipped.ok).toBe(true);
    if (equipped.ok) account = equipped.account;
  }
  return account;
}

function renderCollection(account: CosmeticAccount): string {
  return renderToStaticMarkup(
    createElement(Collection, {
      account,
      onBack: noop,
      onBuy: (_item: CosmeticItem) => undefined,
      onEquip: (_item: CosmeticItem) => undefined,
      onUnequip: noop,
      onClaimDaily: noop,
    }),
  );
}

describe('экран «Коллекция»', () => {
  it('показывает баланс золота и три доски во вкладке по умолчанию', () => {
    const html = renderCollection(createAccount('p_test'));
    expect(html).toContain('ЗОЛОТО');
    expect(html).toContain('100');
    expect(html).toContain('Графит');
    expect(html).toContain('Мрамор');
    expect(html).toContain('Неон');
    expect(html).toContain('Купить');
    // вкладки всех четырёх типов
    for (const label of ['Доски', 'Фигуры', 'Эффекты', 'Эмодзи']) {
      expect(html).toContain(label);
    }
  });

  it('экипированный предмет помечается, доступно «Снять»', () => {
    const html = renderCollection(maxedAccount());
    expect(html).toContain('Мрамор');
    expect(html).toContain('Экипировано');
    expect(html).toContain('Снять');
  });

  it('недостаток золота блокирует кнопку покупки', () => {
    const account = { ...createAccount('p_test'), gold: 0 };
    const html = renderCollection(account);
    expect(html).toContain('Мало золота');
    expect(html).toContain('disabled');
  });
});

describe('правовые страницы и настройки', () => {
  it('политика конфиденциальности содержит ключевые обещания', () => {
    const html = renderToStaticMarkup(createElement(Legal, { kind: 'privacy', onBack: noop }));
    expect(html).toContain('Политика');
    expect(html).toContain('не передаём');
    expect(html).toContain('Удалить аккаунт');
    expect(html).toContain('privacy@arsenal.app');
  });

  it('условия описывают бесплатную игру и earn-only косметику', () => {
    const html = renderToStaticMarkup(createElement(Legal, { kind: 'terms', onBack: noop }));
    expect(html).toContain('Игра бесплатная');
    expect(html).toContain('pay-to-win');
    expect(html).toContain('Аккаунт можно удалить');
  });

  it('в настройках есть ссылки на политику/условия и удаление аккаунта', () => {
    const html = renderToStaticMarkup(
      createElement(Settings, {
        mute: false,
        title: 'Тактик',
        gold: 120,
        toggleMute: noop,
        onBack: noop,
        onReplayTutorial: noop,
        onPrivacy: noop,
        onTerms: noop,
        onDeleteAccount: async () => true,
      }),
    );
    expect(html).toContain('Политика конфиденциальности');
    expect(html).toContain('Условия использования');
    expect(html).toContain('Удалить аккаунт');
    expect(html).toContain('120');
  });
});

describe('скины в партии (Game)', () => {
  const game = createGame(
    { white: makePreset('Классика', 'white'), black: makePreset('Классика', 'black') },
    { weightLimit: 24 },
  );

  function renderGame(account: CosmeticAccount): string {
    return renderToStaticMarkup(
      createElement(Game, {
        game,
        pending: [],
        move: null,
        selected: null,
        targeting: false,
        lastEvents: [],
        previous: null,
        captures: 0,
        castCount: 0,
        handoff: false,
        passEnabled: false,
        select: noop,
        setTargeting: noop,
        addCast: noop,
        removeCast: noop,
        chooseMove: noop,
        clear: noop,
        commit: noop,
        continueTurn: noop,
        togglePass: noop,
        exit: noop,
        rematch: noop,
        cosmetics: gameCosmetics(account),
      }),
    );
  }

  it('по умолчанию — классические глифы и базовая палитра из CSS', () => {
    const html = renderGame(createAccount('p_test'));
    expect(html).toContain('skin-classic');
    expect(html).toContain('effect-particles');
    // Без экипированной доски инлайн-переменных нет — цвета берутся из CSS.
    expect(html).not.toContain('--board-light');
  });

  it('экипированные скины меняют палитру, глифы и эффект взятия', () => {
    const html = renderGame(maxedAccount());
    expect(html).toContain('--board-light:#d6d1c2');
    expect(html).toContain('--board-dark:#a9a494');
    expect(html).toContain('skin-neon');
    expect(html).toContain('effect-wave');
    expect(html).not.toContain('--board-light:#60665b');
  });
});
