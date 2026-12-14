import { buyItem, clampGold, mergeAccounts } from '@arsenal/cosmetics';
/** Purchases are not applied optimistically: ownership comes only from D1. */
export function queuePurchase(account, item, timestamp = Date.now()) {
    if (item.free || !buyItem(account, item.id).ok || account.pendingPurchases?.some(p => p.itemId === item.id))
        return null;
    return { ...account, pendingPurchases: [...(account.pendingPurchases ?? []), { itemId: item.id, timestamp }] };
}
export function queueBonus(account, id, gold) {
    if (account.pendingBonuses?.some(b => b.id === id))
        return account;
    return { ...account, pendingBonuses: [...(account.pendingBonuses ?? []), { id, gold }] };
}
/** Single-flight sync with request IDs: a late response must not undo a later purchase. */
export class CosmeticsSync {
    get;
    apply;
    send;
    isOpen;
    onFailure;
    sent = null;
    requestId = '';
    timer;
    retries = 0;
    dirty = false;
    serial = 0;
    nonce = Math.random().toString(36).slice(2);
    constructor(get, apply, send, isOpen, onFailure) {
        this.get = get;
        this.apply = apply;
        this.send = send;
        this.isOpen = isOpen;
        this.onFailure = onFailure;
    }
    changed() { this.dirty = true; this.pump(); }
    connected() { if (this.sent) {
        this.sent = null;
        this.clear();
    } this.retries = 0; this.dirty = true; this.pump(); }
    clear() { if (this.timer)
        clearTimeout(this.timer); this.timer = undefined; }
    pump() {
        if (!this.dirty || this.sent || !this.isOpen())
            return;
        this.dirty = false;
        this.transmit(this.get());
    }
    transmit(snapshot) {
        snapshot = { ...snapshot, pendingPurchases: (snapshot.pendingPurchases ?? []).slice(0, 64), pendingBonuses: (snapshot.pendingBonuses ?? []).slice(0, 64) };
        this.sent = snapshot;
        this.requestId = `${this.nonce}-${++this.serial}`;
        this.send(snapshot, this.requestId);
        this.clear();
        const delays = [2000, 4000, 8000];
        this.timer = setTimeout(() => {
            if (this.retries >= delays.length) {
                this.fail();
                return;
            }
            this.retries++;
            this.transmit(this.get());
        }, delays[Math.min(this.retries, delays.length - 1)]);
    }
    fail() {
        const current = this.get();
        if (current.pendingPurchases?.length)
            this.onFailure();
        // Unconfirmed bonuses remain persisted for the next reconnect.
        const timedOut = new Set((this.sent?.pendingPurchases ?? []).map(p => `${p.itemId}:${p.timestamp}`));
        this.apply({ ...current, pendingPurchases: (current.pendingPurchases ?? []).filter(p => !timedOut.has(`${p.itemId}:${p.timestamp}`)) });
        this.sent = null;
        this.retries = 0;
        this.clear();
    }
    receive(reply) {
        if (!this.sent || reply.cosmeticsRequestId !== this.requestId || !Array.isArray(reply.pendingPurchases) || !Array.isArray(reply.pendingBonuses))
            return;
        this.clear();
        const sent = this.sent;
        const current = this.get();
        const remaining = new Set(reply.pendingPurchases.map(p => `${p.itemId}:${p.timestamp}`));
        const sentPurchases = new Set((sent.pendingPurchases ?? []).map(p => `${p.itemId}:${p.timestamp}`));
        const purchases = (current.pendingPurchases ?? []).filter(p => !sentPurchases.has(`${p.itemId}:${p.timestamp}`) || remaining.has(`${p.itemId}:${p.timestamp}`));
        const rejected = (sent.pendingPurchases ?? []).some(p => !remaining.has(`${p.itemId}:${p.timestamp}`) && !reply.owned.includes(p.itemId));
        if (rejected)
            this.onFailure();
        const acknowledged = reply.processedBonusIds ?? {};
        const bonuses = (current.pendingBonuses ?? []).filter(b => !Object.prototype.hasOwnProperty.call(acknowledged, b.id));
        const merged = mergeAccounts(reply, current);
        const account = { ...current, gold: clampGold(reply.gold), owned: merged.owned, equipped: merged.equipped,
            lastDailyBonus: current.lastDailyBonus && (!reply.lastDailyBonus || current.lastDailyBonus > reply.lastDailyBonus) ? current.lastDailyBonus : reply.lastDailyBonus,
            pendingPurchases: purchases, pendingBonuses: bonuses };
        this.apply(account);
        this.sent = null;
        const waiting = reply.pendingPurchases.length > 0;
        if (waiting) {
            this.sent = account;
            const delays = [2000, 4000, 8000];
            this.timer = setTimeout(() => {
                if (this.retries >= delays.length) {
                    this.fail();
                    return;
                }
                this.retries++;
                this.transmit(this.get());
            }, delays[Math.min(this.retries, delays.length - 1)]);
            return;
        }
        this.retries = 0;
        if (purchases.length || bonuses.length)
            this.dirty = true;
        this.pump();
    }
    dispose() { this.clear(); this.sent = null; }
}
//# sourceMappingURL=cosmeticsSync.js.map