import { afterEach, describe, expect, it } from "vitest";
import { CosmeticsService } from "./cosmeticsService";
import { parseClientMessage } from "./protocol";
import { startServer, type StartedServer } from "./wsServer";
import { connect, MockClient } from "./testHelpers";

/**
 * Этап 6: косметика на сервере и удаление аккаунта.
 * Платёжных операций нет — только earn-only золото и синхронизация.
 */

const servers: StartedServer[] = [];
const clients: MockClient[] = [];

afterEach(async () => {
  for (const client of clients.splice(0)) client.close();
  for (const server of servers.splice(0)) await server.close();
});

async function boot(): Promise<StartedServer> {
  const server = await startServer({ config: { port: 0, host: "127.0.0.1" } });
  servers.push(server);
  return server;
}

describe("CosmeticsService", () => {
  it("новый игрок получает 100 золота", () => {
    const service = new CosmeticsService();
    const account = service.account("p_new");
    expect(account.gold).toBe(100);
    expect(account.owned).toEqual([]);
    expect(account.equipped).toEqual({});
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

describe("интеграция: синхронизация и удаление аккаунта", () => {
  it("синхронизирует коллекцию и удаляет User со всеми данными", async () => {
    const server = await boot();
    const client = await connect(server.url);
    clients.push(client);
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

    // Игрок успел появиться в рейтинге — удаление должно убрать и профиль.
    server.ratings.profile("p_delete_me", "Удаляемый");
    expect(server.cosmetics.size()).toBe(1);

    client.send({ type: "account_delete", playerId: "p_delete_me" });
    const deleted = await client.next("account_deleted");
    expect(deleted.playerId).toBe("p_delete_me");
    expect(server.cosmetics.size()).toBe(0);
    expect(server.ratings.allProfiles().some((p) => p.playerId === "p_delete_me")).toBe(false);
  });
});
