import { describe, expect, it } from 'vitest';
import type { CosmeticAccount, CosmeticResult } from './types';
import {
  COSMETIC_ITEMS,
  DAILY_BONUS_GOLD,
  FREE_COSMETIC_ITEMS,
  MAX_COSMETIC_PRICE,
  MIN_COSMETIC_PRICE,
  STARTING_GOLD,
  awardGameGold,
  buyItem as queueItem,
  catalogCounts,
  claimDailyBonus,
  createAccount,
  equipItem,
  equippedOf,
  gameCosmetics,
  getCosmeticItem,
  isFreeItem,
  mergeAccounts,
  normalizeAccount,
  owns,
  unequipItem,
  utcDay,
} from './index';

/** Server-confirmed account fixture for tests of equipment, not purchase logic. */
function confirmedPurchaseFixture(account: CosmeticAccount, itemId: string): CosmeticResult {
  const result = queueItem(account, itemId, 1);
  if (!result.ok) return result;
  return {...result, account: {...result.account, gold: account.gold - result.item.price,
    owned: [...account.owned, itemId], pendingPurchases: (account.pendingPurchases ?? [])}};
}

const day = (iso: string): number => new Date(`${iso}T12:00:00Z`).getTime();

describe('каталог косметики', () => {
  it('содержит все шесть типов в нужном количестве', () => {
    expect(catalogCounts()).toEqual({
      board_skin: 8,
      figure_skin: 9,
      color_theme: 5,
      site_theme: 8,
      capture_effect: 7,
      emoji_pack: 0,
    });
  });

  it('цены платных предметов в границах 50..300 золота', () => {
    expect(MIN_COSMETIC_PRICE).toBe(50);
    expect(MAX_COSMETIC_PRICE).toBe(300);
    for (const item of COSMETIC_ITEMS) {
      if (isFreeItem(item)) {
        expect(item.price).toBe(0);
        continue;
      }
      expect(item.price).toBeGreaterThanOrEqual(50);
      expect(item.price).toBeLessThanOrEqual(300);
    }
  });

  it('новые доски: поляна, замок, море, космос, сакура — с ценами из ТЗ', () => {
    const expected: Record<string, number> = {
      'board-forest': 75,
      'board-castle': 100,
      'board-ocean': 80,
      'board-cosmos': 120,
      'board-sakura': 90,
    };
    for (const [id, price] of Object.entries(expected)) {
      const item = getCosmeticItem(id);
      expect(item, id).toBeDefined();
      expect(item!.type).toBe('board_skin');
      expect(item!.price).toBe(price);
      expect(item!.board).toBeDefined();
      expect(item!.name.length).toBeGreaterThan(0);
      expect(item!.nameEn.length).toBeGreaterThan(0);
    }
  });

  it('новые наборы фигур: 7 тем, у каждой палитра обеих армий', () => {
    const expected: Record<string, number> = {
      'figures-fantasy': 200,
      'figures-robots': 250,
      'figures-undead': 180,
      'figures-royal': 150,
      'figures-ninja': 220,
      'figures-pirates': 170,
      'figures-animals': 130,
    };
    for (const [id, price] of Object.entries(expected)) {
      const item = getCosmeticItem(id);
      expect(item, id).toBeDefined();
      expect(item!.type).toBe('figure_skin');
      expect(item!.price).toBe(price);
      expect(item!.figures).toBeDefined();
      expect(item!.figurePalette?.amber.bodyStart).toMatch(/^#[0-9a-f]{6}$/i);
      expect(item!.figurePalette?.cyan.bodyStart).toMatch(/^#[0-9a-f]{6}$/i);
    }
  });

  it('цветовые темы бесплатны и доступны сразу: 5 штук', () => {
    const themes = COSMETIC_ITEMS.filter((item) => item.type === 'color_theme');
    expect(themes).toHaveLength(5);
    expect(FREE_COSMETIC_ITEMS.filter((item) => item.type === 'color_theme')).toHaveLength(5);
    for (const theme of themes) {
      expect(theme.price).toBe(0);
      expect(isFreeItem(theme)).toBe(true);
      expect(theme.theme).toBeDefined();
      for (const key of ['light', 'dark', 'accent', 'border', 'amber', 'cyan'] as const) {
        expect(theme.theme![key]).toMatch(/^#[0-9a-f]{6}$/i);
      }
    }
  });

  it('id уникальны, у каждого предмета есть RU/EN названия', () => {
    const ids = COSMETIC_ITEMS.map((item) => item.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const item of COSMETIC_ITEMS) {
      expect(item.name.length).toBeGreaterThan(0);
      expect(item.nameEn.length).toBeGreaterThan(0);
    }
  });

  it('эмодзи отсутствуют в каталоге', () => {
    expect(COSMETIC_ITEMS.filter(item => item.type === 'emoji_pack')).toHaveLength(0);
  });

  it('доски содержат валидные HEX-палитры', () => {
    for (const board of COSMETIC_ITEMS.filter((item) => item.type === 'board_skin')) {
      expect(board.board).toBeDefined();
      expect(board.board?.light).toMatch(/^#[0-9a-f]{6}$/i);
      expect(board.board?.dark).toMatch(/^#[0-9a-f]{6}$/i);
      expect(board.board?.accent).toMatch(/^#[0-9a-f]{6}$/i);
    }
  });
});

describe('золото', () => {
  it('новый игрок получает 100 золота и пустую коллекцию', () => {
    const account = createAccount('p_test');
    expect(account.gold).toBe(STARTING_GOLD);
    expect(account.owned).toEqual([]);
    expect(account.equipped).toEqual({ board_skin: 'board-graphite', figure_skin: 'figures-classic', site_theme: 'site-default' });
    expect(account.lastDailyBonus).toBeNull();
  });

  it('награда за партию: победа +10, поражение +3, ничья +5', () => {
    const account = createAccount('p_test');
    expect(awardGameGold(account, 'win').amount).toBe(10);
    expect(awardGameGold(account, 'win').account.gold).toBe(110);
    expect(awardGameGold(account, 'loss').amount).toBe(3);
    expect(awardGameGold(account, 'loss').account.gold).toBe(103);
    expect(awardGameGold(account, 'draw').amount).toBe(5);
    expect(awardGameGold(account, 'draw').account.gold).toBe(105);
  });

  it('ежедневный бонус +20 начисляется один раз в UTC-день', () => {
    const account = createAccount('p_test');
    const first = claimDailyBonus(account, day('2026-12-05'));
    expect(first.amount).toBe(DAILY_BONUS_GOLD);
    expect(first.account.gold).toBe(120);
    expect(first.account.lastDailyBonus).toBe('2026-12-05');

    const repeat = claimDailyBonus(first.account, day('2026-12-05'));
    expect(repeat.amount).toBe(0);
    expect(repeat.account.gold).toBe(120);

    const tomorrow = claimDailyBonus(first.account, day('2026-12-06'));
    expect(tomorrow.amount).toBe(20);
    expect(tomorrow.account.gold).toBe(140);
    expect(utcDay(day('2026-12-06'))).toBe('2026-12-06');
  });
});

describe('покупка и экипировка', () => {
  it('базовая доска и фигуры бесплатны и экипируются без owned', () => {
    const account = createAccount('p_test', 0);
    for (const [id, type] of [['board-graphite', 'board_skin'], ['figures-classic', 'figure_skin']] as const) {
      const item = getCosmeticItem(id)!;
      expect(item.type).toBe(type);
      expect(item.free).toBe(true);
      expect(item.price).toBe(0);
      expect(isFreeItem(item)).toBe(true);
      expect(FREE_COSMETIC_ITEMS).toContain(item);
      expect(owns(account, id)).toBe(true);
      expect(account.owned).not.toContain(id);
      expect(account.equipped[type]).toBe(id);
      const attempt = confirmedPurchaseFixture(account, id);
      expect(attempt.ok).toBe(false);
      expect(attempt.account.gold).toBe(0);
      expect(equipItem({ ...account, equipped: {} }, id).ok).toBe(true);
    }
    const normalized = normalizeAccount({ ...account, owned: [] })!;
    expect(normalized.owned).toEqual([]);
    expect(normalized.equipped).toEqual(account.equipped);
    expect(mergeAccounts({ ...account, equipped: {} }, normalized).equipped).toEqual(account.equipped);
  });

  it('подтверждённые сервером покупки доступны для экипировки', () => {
    for (const [id, price] of [['board-marble', 150], ['board-neon', 300], ['figures-neon', 200], ['figures-fantasy', 200]] as const) {
      const account = createAccount('p_test', 500);
      expect(owns(account, id)).toBe(false);
      expect(equipItem(account, id).ok).toBe(false);
      const bought = confirmedPurchaseFixture(account, id);
      expect(bought.ok).toBe(true);
      expect(bought.account.gold).toBe(500 - price);
      expect(bought.account.owned).toContain(id);
      expect(equipItem(bought.account, id).ok).toBe(true);
    }
  });

  it('подтверждённая сервером покупка меняет баланс и владение', () => {
    const account = createAccount('p_test');
    const result = confirmedPurchaseFixture(account, 'effect-particles');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.account.gold).toBe(50);
    expect(owns(result.account, 'effect-particles')).toBe(true);
    expect(account.gold).toBe(100); // старый объект не мутирован
  });

  it('нельзя купить предмет дороже баланса', () => {
    const account = createAccount('p_test');
    const result = confirmedPurchaseFixture(account, 'board-neon');
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe('NOT_ENOUGH_GOLD');
    expect(result.account.gold).toBe(100);
  });

  it('нельзя купить предмет дважды или неизвестный предмет', () => {
    const bought = confirmedPurchaseFixture(createAccount('p_test'), 'effect-particles');
    expect(bought.ok).toBe(true);
    if (!bought.ok) return;
    const duplicate = confirmedPurchaseFixture(bought.account, 'effect-particles');
    expect(duplicate.ok).toBe(false);
    if (!duplicate.ok) expect(duplicate.code).toBe('ALREADY_OWNED');

    const unknown = confirmedPurchaseFixture(bought.account, 'board-diamond');
    expect(unknown.ok).toBe(false);
    if (!unknown.ok) expect(unknown.code).toBe('UNKNOWN_ITEM');
  });

  it('экипировать можно только купленный предмет', () => {
    const account = createAccount('p_test');
    const notOwned = equipItem(account, 'board-marble');
    expect(notOwned.ok).toBe(false);
    if (!notOwned.ok) expect(notOwned.code).toBe('NOT_OWNED');
  });

  it('экипировка переключается внутри типа, покупки сохраняются', () => {
    let account = createAccount('p_test', 500);
    for (const id of ['board-marble', 'board-neon']) {
      const result = confirmedPurchaseFixture(account, id);
      expect(result.ok).toBe(true);
      if (result.ok) account = result.account;
    }
    expect(account.owned).toHaveLength(2);

    const first = equipItem(account, 'board-graphite');
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(equippedOf(first.account, 'board_skin')?.id).toBe('board-graphite');

    const second = equipItem(first.account, 'board-neon');
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(equippedOf(second.account, 'board_skin')?.id).toBe('board-neon');
    expect(second.account.owned).toHaveLength(2);

    const cleared = unequipItem(second.account, 'board_skin');
    expect(equippedOf(cleared, 'board_skin')?.id).toBe('board-graphite');
  });

  it('бесплатные темы не покупаются и не списывают золото', () => {
    const account = createAccount('p_test', 100);
    const attempt = confirmedPurchaseFixture(account, 'theme-crimson');
    expect(attempt.ok).toBe(false);
    if (!attempt.ok) expect(attempt.code).toBe('ALREADY_OWNED');
    expect(attempt.account.gold).toBe(100);
    // Но доступны без покупки.
    expect(owns(account, 'theme-crimson')).toBe(true);
    expect(owns(account, 'theme-mono')).toBe(true);
  });

  it('бесплатную тему можно экипировать сразу, платную — только после покупки', () => {
    const account = createAccount('p_test', 500);
    const themed = equipItem(account, 'theme-ocean');
    expect(themed.ok).toBe(true);
    if (!themed.ok) return;
    expect(equippedOf(themed.account, 'color_theme')?.id).toBe('theme-ocean');

    const paidTheme = equipItem(account, 'figures-fantasy');
    expect(paidTheme.ok).toBe(false);
    if (!paidTheme.ok) expect(paidTheme.code).toBe('NOT_OWNED');
  });

  it('новые платные наборы фигур покупаются по цене из ТЗ', () => {
    let account = createAccount('p_test', 500);
    for (const [id, price] of Object.entries({
      'figures-animals': 130,
      'figures-royal': 150,
      'figures-pirates': 170,
    })) {
      const before = account.gold;
      const result = confirmedPurchaseFixture(account, id);
      expect(result.ok, id).toBe(true);
      if (!result.ok) return;
      expect(result.account.gold).toBe(before - price);
      account = result.account;
    }
    expect(account.gold).toBe(500 - 130 - 150 - 170);
  });

  it('на 100 стартовых золота можно купить частицы', () => {
    const result = confirmedPurchaseFixture(createAccount('p_test'), 'effect-particles');
    expect(result.ok).toBe(true);
    expect(result.account.gold).toBe(50);
  });

});

describe('gameCosmetics: применение в партии', () => {
  it('без косметики — базовые значения', () => {
    expect(gameCosmetics(null)).toMatchObject({
      board: null,
      figures: 'classic',
      effect: 'particles',
    });
  });

  it('экипированные скины попадают в Game', () => {
    let account = createAccount('p_test', 700);
    for (const id of ['board-marble', 'figures-neon', 'effect-wave']) {
      const bought = confirmedPurchaseFixture(account, id);
      expect(bought.ok).toBe(true);
      if (!bought.ok) return;
      account = bought.account;
      const equipped = equipItem(account, id);
      expect(equipped.ok).toBe(true);
      if (!equipped.ok) return;
      account = equipped.account;
    }
    const view = gameCosmetics(account);
    expect(view.board).toEqual(getCosmeticItem('board-marble')?.board);
    expect(view.figures).toBe('neon');
    expect(view.effect).toBe('wave');
    expect(view.boardId).toBe('board-marble');
    expect(view.figureId).toBe('figures-neon');
    expect(view.effectId).toBe('effect-wave');
  });

  it('бесплатная цветовая тема и палитра фигур попадают в Game', () => {
    let account = createAccount('p_test', 400);
    const theme = equipItem(account, 'theme-mono');
    expect(theme.ok).toBe(true);
    if (!theme.ok) return;
    account = theme.account;
    const skin = confirmedPurchaseFixture(account, 'figures-fantasy');
    expect(skin.ok).toBe(true);
    if (!skin.ok) return;
    account = equipItem(skin.account, 'figures-fantasy').account as typeof account;
    const view = gameCosmetics(account);
    expect(view.themeId).toBe('theme-mono');
    expect(view.theme).toEqual(getCosmeticItem('theme-mono')?.theme);
    expect(view.figures).toBe('fantasy');
    expect(view.figurePalette?.amber.bodyStart).toBe(
      getCosmeticItem('figures-fantasy')?.figurePalette?.amber.bodyStart,
    );
  });

  it('без скина фигур палитра не задана (стандартные металлы)', () => {
    expect(gameCosmetics(createAccount('p_test')).figurePalette).toBeNull();
    expect(gameCosmetics(createAccount('p_test')).theme).toBeNull();
  });

  it('чужая экипировка без владения игнорируется', () => {
    const raw = {
      playerId: 'p_test',
      gold: 100,
      owned: [],
      equipped: { board_skin: 'board-neon' },
      lastDailyBonus: null,
    };
    const account = normalizeAccount(raw);
    expect(account).not.toBeNull();
    expect(account?.equipped).toEqual({ board_skin: 'board-graphite', figure_skin: 'figures-classic', site_theme: 'site-default' });
    expect(gameCosmetics(account).boardId).toBe('board-graphite');
  });
});

describe('нормализация и слияние аккаунтов', () => {
  it('пустые и невалидные слоты получают дефолты, валидные остаются', () => {
    const defaults = { board_skin: 'board-graphite', figure_skin: 'figures-classic', site_theme: 'site-default' };
    expect(normalizeAccount({ playerId: 'new', owned: [], equipped: {} })?.equipped).toEqual(defaults);
    expect(normalizeAccount({ playerId: 'new', owned: [], equipped: { board_skin: 'board-castle', figure_skin: 'figures-neon' } })?.equipped).toEqual(defaults);
    const selected = normalizeAccount({ playerId: 'new', owned: ['board-castle', 'figures-neon'], equipped: { board_skin: 'board-castle', figure_skin: 'figures-neon', site_theme: 'site-light' } })!;
    expect(selected.equipped).toEqual({ board_skin: 'board-castle', figure_skin: 'figures-neon', site_theme: 'site-light' });
    expect(selected.owned).not.toContain('site-light');
  });

  it('стандартная тема бесплатна, заполняет пустой слот и не заменяет купленную', () => {
    const account = normalizeAccount({ playerId: 'p_test', owned: [], equipped: {} })!;
    expect(account.equipped.site_theme).toBe('site-default');
    expect(owns(account, 'site-default')).toBe(true);
    expect(confirmedPurchaseFixture(account, 'site-default').ok).toBe(false);
    expect(account.owned).not.toContain('site-default');
    expect(normalizeAccount({ ...account, equipped: { site_theme: 'site-cosmos' } })!.equipped.site_theme).toBe('site-default');
    expect(normalizeAccount({ ...account, owned: ['site-cosmos'], equipped: { site_theme: 'site-cosmos' } })!.equipped.site_theme).toBe('site-cosmos');
    expect(unequipItem(account, 'site_theme').equipped.site_theme).toBe('site-default');
  });

  it('слияние не затирает серверную покупку дефолтом нового устройства', () => {
    const server = { ...createAccount('p_test'), owned: ['board-castle'], equipped: { board_skin: 'board-castle' } };
    const guest = createAccount('p_test');
    expect(mergeAccounts(server, guest).equipped.board_skin).toBe('board-castle');
    // Когда клиент уже знает о покупке, выбор дефолта может быть намеренным.
    expect(mergeAccounts(server, { ...guest, owned: ['board-castle'] }).equipped.board_skin).toBe('board-graphite');
  });

  it('нормализация отбрасывает мусор, дубли и неизвестные id', () => {
    const account = normalizeAccount({
      playerId: 'p_test',
      gold: 501.9,
      owned: ['board-graphite', 'board-graphite', 'board-hacked', 42],
      equipped: {
        board_skin: 'board-graphite',
        figure_skin: 'figures-neon',
        capture_effect: 'board-graphite',
      },
      lastDailyBonus: '2026-12-05',
    });
    expect(account).toEqual({
      playerId: 'p_test',
      gold: 501,
      owned: ['board-graphite'],
      equipped: { board_skin: 'board-graphite', figure_skin: 'figures-classic', site_theme: 'site-default' },
      lastDailyBonus: '2026-12-05',
    });
    expect(normalizeAccount(null)).toBeNull();
    expect(normalizeAccount({ playerId: '' })).toBeNull();
  });

  it('слияние сохраняет серверный баланс и приоритет локальной экипировки', () => {
    const server = {
      ...createAccount('p_test', 40),
      owned: ['board-graphite', 'figures-classic'],
      equipped: { board_skin: 'board-graphite' },
      lastDailyBonus: '2026-12-04',
    };
    const local = {
      ...createAccount('p_test', 120),
      owned: ['effect-particles', 'board-graphite'],
      equipped: { board_skin: 'board-graphite', capture_effect: 'effect-particles' },
      lastDailyBonus: '2026-12-05',
    };
    const merged = mergeAccounts(server, local);
    expect(merged.gold).toBe(40);
    expect(merged.owned).toEqual(['board-graphite', 'figures-classic', 'effect-particles']);
    expect(merged.equipped).toEqual({
      board_skin: 'board-graphite',
      capture_effect: 'effect-particles',
      figure_skin: 'figures-classic',
      site_theme: 'site-default',
    });
    expect(merged.lastDailyBonus).toBe('2026-12-05');
  });

  it('золото не уходит в минус и не переполняется', () => {
    const account = normalizeAccount({ playerId: 'p_test', gold: -500 });
    expect(account?.gold).toBe(0);
    const bought = confirmedPurchaseFixture(createAccount('p_test', 0), 'board-graphite');
    expect(bought.ok).toBe(false);
    if (!bought.ok) expect(bought.account.gold).toBe(0);
    const rich = normalizeAccount({ playerId: 'p_test', gold: Number.MAX_SAFE_INTEGER });
    expect(rich?.gold).toBeLessThanOrEqual(1_000_000);
  });
});


describe('удалённые эмодзи и новые эффекты', () => {
  it('нормализует старую экипировку без потери остальных предметов', () => {
    const account = normalizeAccount({ playerId:'legacy', gold:200, owned:['emoji-gold','board-neon','effect-wave'], equipped:{emoji_pack:'emoji-gold',board_skin:'board-neon',capture_effect:'effect-wave'} })!;
    expect(account.owned).toEqual(['board-neon','effect-wave']);
    expect(account.equipped).toMatchObject({board_skin:'board-neon',capture_effect:'effect-wave'});
    expect(account.equipped.emoji_pack).toBeUndefined();
  });
  it.each([
    ['lightning',130,'rare','⚡ Молния','⚡ Lightning'], ['fire',150,'rare','🔥 Огонь','🔥 Fire'],
    ['ice',200,'epic','❄️ Лёд','❄️ Ice'], ['burst',250,'epic','💥 Взрыв','💥 Burst'],
  ] as const)('%s: каталог, покупка и владение', (id,price,rarity,name,nameEn) => {
    const item = COSMETIC_ITEMS.find(x => x.id === `effect-${id}`)!;
    expect(item).toMatchObject({type:'capture_effect',effect:id,price,rarity,name,nameEn});
    expect(item.description.length).toBeGreaterThan(5);
    expect(item.descriptionEn.length).toBeGreaterThan(5);
    const bought = confirmedPurchaseFixture(createAccount('test',1000), item.id);
    expect(bought.ok).toBe(true);
    expect(owns(bought.account,item.id)).toBe(true);
    expect(bought.account.gold).toBe(1000-price);
  });
});


describe('платная покупка только через подтверждение сервера', () => {
  it('buyItem ставит запрос в очередь, не меняя gold и owned', () => {
    const original=createAccount('pending_test',100);
    const result=queueItem(original,'effect-particles',123);
    expect(result.ok).toBe(true);
    expect(result.account.gold).toBe(100);
    expect(result.account.owned).toEqual([]);
    expect(result.account.pendingPurchases).toEqual([{itemId:'effect-particles',timestamp:123}]);
    expect(queueItem(result.account,'effect-particles',124).ok).toBe(false);
  });
  it('mergeAccounts всегда использует серверный баланс даже если локальный выше', () => {
    const server={...createAccount('p',50),owned:['effect-particles']};
    const local=createAccount('p',100);
    expect(mergeAccounts(server,local).gold).toBe(50);
    expect(mergeAccounts(server,local).owned).toContain('effect-particles');
  });
});
