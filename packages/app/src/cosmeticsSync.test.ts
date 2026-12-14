import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAccount, getCosmeticItem } from '@arsenal/cosmetics';
import type { CosmeticAccount } from '@arsenal/cosmetics';
import { CosmeticsSync, queueBonus, queuePurchase } from './cosmeticsSync';

afterEach(() => vi.useRealTimers());
describe('очередь покупок и синхронизация', () => {
  it('покупка не изменяет баланс и владение до ответа', () => {
    const initial=createAccount('p_test',100); const next=queuePurchase(initial,getCosmeticItem('effect-particles')!,123)!;
    expect(next.gold).toBe(100); expect(next.owned).toEqual([]);
    expect(next.pendingPurchases).toEqual([{itemId:'effect-particles',timestamp:123}]);
    expect(queuePurchase(initial,getCosmeticItem('board-graphite')!)).toBeNull();
  });
  it('применяет подтверждённый баланс, игнорирует устаревший ответ', () => {
    let a=queuePurchase(createAccount('p_test',100),getCosmeticItem('effect-particles')!,1)!;
    const send=vi.fn(); const sync=new CosmeticsSync(()=>a,v=>{a=v},send,()=>true,vi.fn());
    sync.changed(); const id=send.mock.calls[0]![1] as string;
    sync.receive({...a,gold:50,owned:['effect-particles'],pendingPurchases:[],pendingBonuses:[],cosmeticsRequestId:id});
    expect(a.gold).toBe(50); expect(a.owned).toContain('effect-particles'); expect(a.pendingPurchases).toEqual([]);
    sync.receive({...a,gold:100,owned:[],pendingPurchases:[],pendingBonuses:[],cosmeticsRequestId:id});
    expect(a.gold).toBe(50); sync.dispose();
  });
  it('повторяет через 2, 4 и 8 секунд и сообщает об ошибке', () => {
    vi.useFakeTimers(); let a=queuePurchase(createAccount('p_test',100),getCosmeticItem('effect-particles')!,1)!;
    const send=vi.fn(), failure=vi.fn(); const sync=new CosmeticsSync(()=>a,v=>{a=v},send,()=>true,failure);
    sync.changed(); expect(send).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(2000); expect(send).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(4000); expect(send).toHaveBeenCalledTimes(3);
    vi.advanceTimersByTime(8000); expect(send).toHaveBeenCalledTimes(4);
    vi.advanceTimersByTime(8000); expect(failure).toHaveBeenCalledTimes(1);
    expect(a.gold).toBe(100); expect(a.owned).toEqual([]); sync.dispose();
  });
  it('очередь бонуса сохраняет баланс и не добавляет повторный id', () => {
    const a=createAccount('p_test'); const b=queueBonus(a,'__bonus:daily-2026-12-14',20);
    expect(b.gold).toBe(a.gold); expect(queueBonus(b,'__bonus:daily-2026-12-14',20)).toBe(b);
  });
});

describe('частичные ответы и отложенные покупки', () => {
  it('при недостатке средств показывает ошибку и удаляет pending без повтора', () => {
    vi.useFakeTimers(); let a=queuePurchase(createAccount('p_test',300),getCosmeticItem('effect-wave')!,1)!;
    const send=vi.fn(), failure=vi.fn(); const sync=new CosmeticsSync(()=>a,v=>{a=v},send,()=>true,failure);
    sync.changed(); const id=send.mock.calls[0]![1] as string;
    sync.receive({...a,gold:100,owned:[],pendingBonuses:[],cosmeticsRequestId:id});
    expect(a.pendingPurchases).toHaveLength(0); expect(failure).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(2000); expect(send).toHaveBeenCalledTimes(1); sync.dispose();
  });
});

 it('спустя две секунды после подтверждения не восстанавливает старый баланс или владение', () => {
    vi.useFakeTimers();
    let a=queuePurchase(createAccount('p_test',100),getCosmeticItem('effect-particles')!,1)!;
    const send=vi.fn(); const sync=new CosmeticsSync(()=>a,v=>{a=v},send,()=>true,vi.fn());
    sync.changed(); const id=send.mock.calls[0]![1] as string;
    sync.receive({...a,gold:50,owned:['effect-particles'],pendingPurchases:[],pendingBonuses:[],cosmeticsRequestId:id});
    vi.advanceTimersByTime(2000);
    sync.receive({...a,gold:100,owned:[],pendingPurchases:[],pendingBonuses:[],cosmeticsRequestId:id});
    expect(a.gold).toBe(50); expect(a.owned).toEqual(['effect-particles']); expect(send).toHaveBeenCalledTimes(1);
    sync.dispose();
 });
