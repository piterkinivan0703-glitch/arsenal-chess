import { createAccount, mergeAccounts, normalizeAccount } from "@arsenal/cosmetics";
import type { CosmeticAccount } from "@arsenal/cosmetics";

/**
 * Косметика в памяти + write-behind callback (для юнит-тестов и кеша).
 * В проде с Cloudflare D1 используется D1Store.syncCosmetics.
 */
export class CosmeticsService {
  private readonly accounts = new Map<string, CosmeticAccount>();
  onSave?: (account: CosmeticAccount) => void;

  account(playerId: string): CosmeticAccount {
    let account = this.accounts.get(playerId);
    if (!account) {
      account = createAccount(playerId);
      this.accounts.set(playerId, account);
    }
    return account;
  }

  sync(playerId: string, input: unknown): CosmeticAccount {
    const base = this.account(playerId);
    const local = normalizeAccount(input, playerId, { defaults: false });
    if (!local) return base;
    const merged = mergeAccounts(base, local);
    this.accounts.set(playerId, merged);
    this.onSave?.(merged);
    return merged;
  }

  remove(playerId: string): void {
    this.accounts.delete(playerId);
  }

  size(): number {
    return this.accounts.size;
  }
}
