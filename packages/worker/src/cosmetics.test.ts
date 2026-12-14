import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { CosmeticsService } from "./cosmeticsService";
import { D1Store } from "./d1";
import { parseClientMessage } from "./protocol";
import { connect } from "./testHelpers";

describe("CosmeticsService", () => {
  it("новый игрок получает 100 золота", () => {
    const service = new CosmeticsService();
    const account = service.account("p_new");
    expect(account.gold).toBe(100);
    expect(account.owned).toEqual([]);
    expect(account.equipped).toEqual({ board_skin: "board-graphite", figure_skin: "figures-classic", site_theme: "site-default" });
  });

  it("sync сливает офлайн-прогресс: золото max, покупки union", () => {
    const service = new CosmeticsService();
    const saved: number[] = [];
    service.onSave = (account) => saved.push(account.gold);

    const first = service.sync("p1", {
      playerId: "p1",
      gold: 150,
      owned: ["board-graphite"],
      equipped: { board_skin: "board-graphite" },
      lastDailyBonus: "2026-12-05",
    });
    expect(first.gold).toBe(150);
    expect(first.owned).toEqual(["board-graphite"]);
    expect(first.equipped.board_skin).toBe("board-graphite");

    const second = service.sync("p1", {
      playerId: "p1",
      gold: 120,
      owned: ["effect-particles"],
      equipped: { capture_effect: "effect-particles" },
      lastDailyBonus: "2026-12-04",
    });
    expect(second.gold).toBe(150);
    expect(second.owned).toEqual(["board-graphite", "effect-particles"]);
    expect(second.equipped.capture_effect).toBe("effect-particles");
    expect(saved).toHaveLength(2);
  });

  it("некорректный payload не ломает аккаунт", () => {
    const service = new CosmeticsService();
    service.sync("p1", { playerId: "p1", gold: 100, owned: [] });
    const result = service.sync("p1", { gold: "много", owned: "всё" });
    expect(result.gold).toBe(100);
    expect(service.account("p1").gold).toBe(100);
  });

  it("remove очищает аккаунт", () => {
    const service = new CosmeticsService();
    service.sync("p1", { playerId: "p1", gold: 200, owned: ["board-neon"] });
    expect(service.size()).toBe(1);
    service.remove("p1");
    expect(service.size()).toBe(0);
    expect(service.account("p1").gold).toBe(100);
  });
});

describe("протокол косметики", () => {
  it("cosmetics_sync принимает корректный payload", () => {
    const result = parseClientMessage({
      type: "cosmetics_sync",
      playerId: "p_test",
      gold: 120,
      owned: ["board-graphite", "board-graphite"],
      equipped: { board_skin: "board-graphite" },
      lastDailyBonus: "2026-12-05",
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.msg.type).toBe("cosmetics_sync");
    if (result.msg.type !== "cosmetics_sync") return;
    expect(result.msg.owned).toEqual(["board-graphite"]);
    expect(result.msg.gold).toBe(120);
  });

  it("cosmetics_sync отклоняет мусор", () => {
    expect(
      parseClientMessage({ type: "cosmetics_sync", playerId: "p", gold: -1, owned: [] }).ok,
    ).toBe(false);
    expect(
      parseClientMessage({
        type: "cosmetics_sync",
        playerId: "p",
        gold: 100,
        owned: ["ok"],
        equipped: { hat: "x" },
      }).ok,
    ).toBe(false);
    expect(
      parseClientMessage({
        type: "cosmetics_sync",
        playerId: "p",
        gold: 100,
        owned: ["ok"],
        lastDailyBonus: "05.12.2026",
      }).ok,
    ).toBe(false);
  });

  it("account_delete требует playerId", () => {
    expect(parseClientMessage({ type: "account_delete", playerId: "p_test" }).ok).toBe(true);
    expect(parseClientMessage({ type: "account_delete", playerId: "" }).ok).toBe(false);
  });
});

describe("интеграция: синхронизация и удаление аккаунта (D1)", () => {
  it("дефолты вычисляются без записей в D1, платный выбор и free-тема переживают sync", async () => {
    const playerId = "p_defaults_sync";
    const store = new D1Store(env.DB);
    const sync = (owned: string[], equipped: Record<string, string>) =>
      store.syncCosmetics(playerId, { playerId, gold: 200, owned, equipped });
    const first = await sync([], { board_skin: "board-graphite", figure_skin: "figures-classic", site_theme: "site-light" });
    expect(first.owned).toEqual([]);
    expect(first.equipped).toMatchObject({ board_skin: "board-graphite", figure_skin: "figures-classic", site_theme: "site-light" });
    const rows = await env.DB.prepare("SELECT itemId FROM UserCosmetic WHERE userId = ?").bind(playerId).all<{ itemId: string }>();
    expect(rows.results.map(row => row.itemId)).toEqual(["site-light"]);
    const loaded = await sync([], {});
    expect(loaded.equipped).toMatchObject({ board_skin: "board-graphite", figure_skin: "figures-classic", site_theme: "site-light" });
    const paid = await sync(["board-castle"], { board_skin: "board-castle" });
    expect(paid.equipped.board_skin).toBe("board-castle");
    const reloaded = await sync([], {});
    expect(reloaded.equipped.board_skin).toBe("board-castle");
    expect(reloaded.owned).toContain("board-castle");
    const newDevice = await sync([], { board_skin: "board-graphite", figure_skin: "figures-classic" });
    expect(newDevice.equipped.board_skin).toBe("board-castle");
    const explicitReset = await sync(["board-castle"], { board_skin: "board-graphite" });
    expect(explicitReset.equipped.board_skin).toBe("board-graphite");
  });

  it("D1 восстанавливает стандартную тему без записи о владении", async () => {
    const playerId = "p_site_default";
    const store = new D1Store(env.DB);
    const first = await store.syncCosmetics(playerId, { playerId, owned: [], equipped: {} });
    expect(first.equipped.site_theme).toBe("site-default");
    expect(first.owned).toEqual([]);
    const rows = await env.DB.prepare("SELECT itemId FROM UserCosmetic WHERE userId = ?").bind(playerId).all<{ itemId: string }>();
    expect(rows.results).toEqual([]);
    const loaded = await store.syncCosmetics(playerId, { playerId, owned: [], equipped: {} });
    expect(loaded.equipped.site_theme).toBe("site-default");
    const paid = await store.syncCosmetics(playerId, { playerId, owned: ["site-cosmos"], equipped: { site_theme: "site-cosmos" } });
    expect(paid.equipped.site_theme).toBe("site-cosmos");
    expect((await store.syncCosmetics(playerId, { playerId, owned: [], equipped: {} })).equipped.site_theme).toBe("site-cosmos");
  });

  it("старый emoji id пропускается при реальной синхронизации без потери экипировки", async () => {
    const client = await connect();
    await client.next("season_state", 20000);
    client.send({ type:"cosmetics_sync", playerId:"p_legacy_emoji", gold:150,
      owned:["emoji-gold","board-neon","effect-fire"],
      equipped:{ emoji_pack:"emoji-gold", board_skin:"board-neon", capture_effect:"effect-fire" } });
    const response = await client.next("cosmetics", 20000);
    expect(response.owned).toContain("board-neon");
    expect(response.owned).toContain("effect-fire");
    expect(response.owned).not.toContain("emoji-gold");
    expect(response.equipped).toMatchObject({board_skin:"board-neon", capture_effect:"effect-fire"});
    expect(response.equipped.emoji_pack).toBeUndefined();
    const loaded = await new D1Store(env.DB).syncCosmetics("p_legacy_emoji", {playerId:"p_legacy_emoji",owned:[],equipped:{}});
    expect(loaded.equipped).toMatchObject({board_skin:"board-neon",capture_effect:"effect-fire"});
    expect(loaded.owned).not.toContain("emoji-gold");
    client.close();
  }, 30000);

  it("cosmetics_sync принимает бесплатные дефолты без owned", async () => {
    const client = await connect();
    await client.next("season_state", 20000);
    client.send({ type: "cosmetics_sync", playerId: "p_wire_free", gold: 0, owned: [], equipped: { board_skin: "board-graphite", figure_skin: "figures-classic" } });
    const response = await client.next("cosmetics", 20000);
    expect(response.owned).toEqual([]);
    expect(response.equipped).toMatchObject({ board_skin: "board-graphite", figure_skin: "figures-classic" });
    client.close();
  }, 30000);

  it("синхронизирует коллекцию и удаляет User со всеми данными в D1", async () => {
    const client = await connect();
    await client.next("season_state");

    client.send({
      type: "cosmetics_sync",
      playerId: "p_delete_me",
      gold: 175,
      owned: ["board-graphite", "figures-neon"],
      equipped: { board_skin: "board-graphite", figure_skin: "figures-neon" },
      lastDailyBonus: "2026-12-05",
    });
    const account = await client.next("cosmetics");
    expect(account.playerId).toBe("p_delete_me");
    expect(account.gold).toBe(175);
    expect(account.owned).toEqual(["board-graphite", "figures-neon"]);
    expect(account.equipped.figure_skin).toBe("figures-neon");

    // Проверяем реальную запись в D1
    const userBefore = await env.DB.prepare("SELECT id, gold FROM User WHERE id = ?")
      .bind("p_delete_me")
      .first<{ id: string; gold: number }>();
    expect(userBefore?.gold).toBe(175);

    client.send({ type: "account_delete", playerId: "p_delete_me" });
    const deleted = await client.next("account_deleted");
    expect(deleted.playerId).toBe("p_delete_me");

    const userAfter = await env.DB.prepare("SELECT id FROM User WHERE id = ?")
      .bind("p_delete_me")
      .first();
    expect(userAfter).toBeNull();
    const cosmeticsAfter = await env.DB.prepare("SELECT id FROM UserCosmetic WHERE userId = ?")
      .bind("p_delete_me")
      .all();
    expect(cosmeticsAfter.results).toHaveLength(0);

    client.close();
  });
});

describe('журнал золота', () => {
  it('один раз начисляет бонус и проводит покупку, сохраняет маркер', async () => {
    const store = new D1Store(env.DB);
    const playerId='p_journal_check';
    const input={playerId,gold:100,owned:[],equipped:{},pendingBonuses:[{id:'__bonus:game-123',gold:10}],pendingPurchases:[{itemId:'effect-particles',timestamp:1}]};
    const one=await store.syncCosmetics(playerId,input);
    expect(one.gold).toBe(60);
    expect(one.owned).toContain('effect-particles');
    expect(one.owned).not.toContain('__bonus:game-123');
    const two=await store.syncCosmetics(playerId,input);
    expect(two.gold).toBe(60);
    expect(two.pendingPurchases).toEqual([]);
    const marker=await env.DB.prepare('SELECT itemId FROM UserCosmetic WHERE userId = ? AND itemId = ?').bind(playerId,'__bonus:game-123').first();
    expect(marker).not.toBeNull();
  });
});

describe('защита журнала', () => {
  it('параллельные повторы бонуса начисляются однократно', async () => {
    const store = new D1Store(env.DB);
    const playerId='p_parallel_journal';
    const input={playerId,gold:100,owned:[],equipped:{},pendingBonuses:[{id:'__bonus:game-parallel',gold:10}],pendingPurchases:[]};
    await Promise.all([store.syncCosmetics(playerId,input),store.syncCosmetics(playerId,input)]);
    const row=await env.DB.prepare('SELECT gold FROM User WHERE id = ?').bind(playerId).first<{gold:number}>();
    expect(row?.gold).toBe(110);
  });
  it('не покупает при недостаточном балансе', async () => {
    const store = new D1Store(env.DB); const playerId='p_no_money_journal';
    const result=await store.syncCosmetics(playerId,{playerId,gold:100,owned:[],equipped:{},pendingBonuses:[],pendingPurchases:[{itemId:'effect-wave',timestamp:1}]});
    expect(result.gold).toBe(100);
    expect(result.owned).not.toContain('effect-wave');
    expect(result.pendingPurchases).toHaveLength(1);
  });
});

describe('журнал через cosmetics_sync', () => {
  it('передаёт расширенный snapshot без изменения protocol.ts', async () => {
    const client=await connect();
    await client.next('season_state',20000);
    client.send({type:'cosmetics_sync',playerId:'p_wire_journal',gold:100,owned:[],equipped:{},pendingBonuses:[{id:'__bonus:daily-2026-12-14',gold:20}],pendingPurchases:[{itemId:'effect-particles',timestamp:1}],cosmeticsRequestId:'request_123'});
    const result=await client.next('cosmetics',20000);
    expect(result.gold).toBe(70);
    expect(result.owned).toContain('effect-particles');
    expect(result.owned).not.toContain('__bonus:daily-2026-12-14');
    expect((result as unknown as {cosmeticsRequestId:string}).cosmeticsRequestId).toBe('request_123');
    expect((result as unknown as {pendingPurchases:unknown[]}).pendingPurchases).toEqual([]);
    client.close();
  },30000);
});

describe('сохранение после покупки', () => {
  it('устаревший обычный sync не возвращает потраченное золото и не стирает покупку', async () => {
    const store=new D1Store(env.DB), playerId='p_stale_journal';
    const purchased=await store.syncCosmetics(playerId,{playerId,gold:100,owned:[],equipped:{},pendingBonuses:[],pendingPurchases:[{itemId:'effect-particles',timestamp:1}]});
    expect(purchased.gold).toBe(50);
    await store.syncCosmetics(playerId,{playerId,gold:100,owned:[],equipped:{}});
    const again=await store.syncCosmetics(playerId,{playerId,gold:100,owned:[],equipped:{},pendingBonuses:[],pendingPurchases:[]});
    expect(again.gold).toBe(50); expect(again.owned).toContain('effect-particles');
  });
  it('экипировка платного предмета сохраняется при journal sync', async () => {
    const store=new D1Store(env.DB), playerId='p_equip_journal';
    await store.syncCosmetics(playerId,{playerId,gold:100,owned:[],equipped:{},pendingBonuses:[],pendingPurchases:[{itemId:'effect-particles',timestamp:1}]});
    const result=await store.syncCosmetics(playerId,{playerId,gold:50,owned:['effect-particles'],equipped:{capture_effect:'effect-particles'},pendingBonuses:[],pendingPurchases:[]});
    expect(result.equipped.capture_effect).toBe('effect-particles');
  });
});

describe('покупка из клиентской очереди до D1', () => {
  it('подтверждает клиенту только сохранённое списание и не откатывает баланс', async () => {
    const appModulePath = '../../app/src/cosmeticsSync';
    const {CosmeticsSync,queuePurchase}=await import(appModulePath);
    const {createAccount,getCosmeticItem}=await import('@arsenal/cosmetics');
    const client=await connect(); await client.next('season_state',20000);
    let account=queuePurchase(createAccount('p_integrated_purchase',100),getCosmeticItem('effect-particles')!,1)!;
    const sync=new CosmeticsSync(()=>account,(a: import('@arsenal/cosmetics').CosmeticAccount)=>{account=a},(snapshot: import('@arsenal/cosmetics').CosmeticAccount,id: string)=>client.send({type:'cosmetics_sync',...snapshot,equipped:{board_skin:snapshot.equipped.board_skin,figure_skin:snapshot.equipped.figure_skin,capture_effect:snapshot.equipped.capture_effect},cosmeticsRequestId:id}),()=>true,()=>{throw new Error('unexpected sync error')});
    sync.changed();
    expect(account.gold).toBe(100); expect(account.owned).toEqual([]);
    const reply=await client.next('cosmetics',20000);
    sync.receive(reply as Parameters<typeof sync.receive>[0]);
    expect(account.gold).toBe(50); expect(account.owned).toContain('effect-particles');
    const row=await env.DB.prepare('SELECT gold FROM User WHERE id=?').bind(account.playerId).first<{gold:number}>();
    expect(row?.gold).toBe(50);
    await new D1Store(env.DB).syncCosmetics(account.playerId,{playerId:account.playerId,gold:100,owned:[],equipped:{}});
    const again=await env.DB.prepare('SELECT gold FROM User WHERE id=?').bind(account.playerId).first<{gold:number}>();
    expect(again?.gold).toBe(50);
    sync.dispose(); client.close();
  },30000);
});
