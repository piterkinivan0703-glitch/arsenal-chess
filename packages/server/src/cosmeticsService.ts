import { createAccount, mergeAccounts, normalizeAccount } from "@arsenal/cosmetics";
import type { CosmeticAccount } from "@arsenal/cosmetics";

/**
 * Косметика на сервере (этап 6).
 *
 * Источник истины для синхронизации — аккаунт игрока:
 * - сервер хранит копию (память) и пишет её в Postgres write-behind;
 * - клиент играет офлайн и при подключении присылает свой прогресс;
 * - слияние: золото сервера, покупки union, экипировка — приоритет клиента.
 *
 * Платёжных операций нет: только «золото» за партии и ежедневный вход.
 */
export class CosmeticsService {
  private readonly accounts = new Map<string, CosmeticAccount>();
  /** Write-behind: аккаунт изменился → Postgres. */
  onSave?: (account: CosmeticAccount) => void;

  /** Аккаунт игрока; новый создаётся с 100 золота (без записи в БД). */
  account(playerId: string): CosmeticAccount {
    let account = this.accounts.get(playerId);
    if (!account) {
      account = createAccount(playerId);
      this.accounts.set(playerId, account);
    }
    return account;
  }

  /**
   * Слияние клиентского и серверного аккаунта. Некорректный payload
   * игнорируется (возвращается текущий аккаунт) — ошибку решает вызывающий.
   */
  sync(playerId: string, input: unknown): CosmeticAccount {
    const base = this.account(playerId);
    const local = normalizeAccount(input, playerId);
    if (!local) return base;
    const merged = mergeAccounts(base, local);
    this.accounts.set(playerId, merged);
    this.onSave?.(merged);
    return merged;
  }

  /** Удаление аккаунта (право на забвение): память чистится сразу. */
  remove(playerId: string): void {
    this.accounts.delete(playerId);
  }

  size(): number {
    return this.accounts.size;
  }
}
