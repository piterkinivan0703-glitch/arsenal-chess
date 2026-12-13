// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { gameCosmetics } from '@arsenal/cosmetics';
import { COSMETICS_KEY, loadCosmeticAccount } from './cosmeticsStore';

describe('гостевой аккаунт косметики', () => {
  beforeEach(() => window.localStorage.clear());

  it('при первом заходе экипирует дефолты без покупок', () => {
    const guest = loadCosmeticAccount('guest');
    expect(guest.owned).toEqual([]);
    expect(guest.equipped).toEqual({ board_skin: 'board-graphite', figure_skin: 'figures-classic', site_theme: 'site-default' });
    expect(gameCosmetics(guest)).toMatchObject({ boardId: 'board-graphite', figureId: 'figures-classic' });
  });

  it('старое локальное сохранение с пустыми слотами восстанавливает дефолты', () => {
    window.localStorage.setItem(COSMETICS_KEY, JSON.stringify({ playerId: 'guest', owned: [], equipped: {} }));
    expect(loadCosmeticAccount('guest').equipped).toEqual({ board_skin: 'board-graphite', figure_skin: 'figures-classic', site_theme: 'site-default' });
  });
});
