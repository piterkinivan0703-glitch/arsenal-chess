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
