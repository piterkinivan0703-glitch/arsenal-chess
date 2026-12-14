import type { CosmeticAccount, CosmeticItem } from '@arsenal/cosmetics';
/** Purchases are not applied optimistically: ownership comes only from D1. */
export declare function queuePurchase(account: CosmeticAccount, item: CosmeticItem, timestamp?: number): CosmeticAccount | null;
export declare function queueBonus(account: CosmeticAccount, id: string, gold: number): CosmeticAccount;
type Reply = CosmeticAccount & {
    cosmeticsRequestId?: string;
};
/** Single-flight sync with request IDs: a late response must not undo a later purchase. */
export declare class CosmeticsSync {
    private readonly get;
    private readonly apply;
    private readonly send;
    private readonly isOpen;
    private readonly onFailure;
    private sent;
    private requestId;
    private timer;
    private retries;
    private dirty;
    private serial;
    private readonly nonce;
    constructor(get: () => CosmeticAccount, apply: (account: CosmeticAccount) => void, send: (account: CosmeticAccount, id: string) => void, isOpen: () => boolean, onFailure: () => void);
    changed(): void;
    connected(): void;
    private clear;
    private pump;
    private transmit;
    private fail;
    receive(reply: Reply): void;
    dispose(): void;
}
export {};
//# sourceMappingURL=cosmeticsSync.d.ts.map