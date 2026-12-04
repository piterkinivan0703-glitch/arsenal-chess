import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { listMoves } from "@arsenal/rules-engine";
import { defaultArmy } from "./defaultArmies";
import { GameClock } from "./clock";
import { startServer, type StartedServer } from "./wsServer";
import type { RoomReadyMsg, SnapshotMsg } from "./protocol";
import { connect, sleep, type MockClient } from "./testHelpers";

/** Тесты часов: синхронизация, инкремент, падение флага (сценарий 5). */

describe("GameClock (юнит)", () => {
  it("тикает только у стороны хода; флаг пал — false", () => {
    const clock = new GameClock({ baseSec: 1, incSec: 0 }, 0);
    expect(clock.tick(500, "white")).toBe(true);
    expect(clock.view().white).toBe(500);
    expect(clock.view().black).toBe(1000); // чёрные не тратят время
    expect(clock.tick(1000, "white")).toBe(false); // флаг белых
    expect(clock.view().white).toBe(0);
  });

  it("инкремент начисляется ходившему", () => {
    const clock = new GameClock({ baseSec: 60, incSec: 5 }, 0);
    clock.tick(100, "white");
    clock.addIncrement("white");
    expect(clock.view().white).toBe(60_000 - 100 + 5000);
    expect(clock.view().black).toBe(60_000);
  });
});

describe("часы на сервере (интеграция)", () => {
  let server: StartedServer;
  let url: string;

  beforeAll(async () => {
    server = await startServer({
      config: { port: 0, armyPhaseMs: 5000, graceMs: 30_000, tickMs: 40, clockSyncMs: 150 },
      logger: () => {},
    });
    url = server.url;
  });

  afterAll(async () => {
    await server.close();
  });

  async function startGame(timeControl: { baseSec: number; incSec: number }): Promise<{
    a: MockClient;
    b: MockClient;
    readyA: RoomReadyMsg;
    snap: SnapshotMsg;
  }> {
    const a = await connect(url);
    const b = await connect(url);
    a.send({ type: "room_create", army: defaultArmy("white"), timeControl, limit: 24 });
    const readyA = await a.next("room_ready");
    b.send({ type: "room_join", code: readyA.code, army: defaultArmy("black") });
    await b.next("room_ready");
    await a.next("army_reveal");
    await b.next("army_reveal");
    const snap = await a.next("state_snapshot");
    return { a, b, readyA, snap };
  }

  it("clock_sync рассылается периодически", async () => {
    const { a, b, snap } = await startGame({ baseSec: 600, incSec: 0 });
    expect(snap.clock.white).toBe(600_000);
    expect(snap.clock.black).toBe(600_000);
    // clockSyncMs = 150 → за 600 мс должно прийти несколько синхронизаций
    await sleep(700);
    const syncs = a.messages.filter((m) => m.type === "clock_sync");
    expect(syncs.length).toBeGreaterThanOrEqual(2);
    const last = syncs[syncs.length - 1]!;
    expect(last.type).toBe("clock_sync");
    if (last.type === "clock_sync") {
      expect(last.white).toBeGreaterThan(590_000);
      expect(last.white).toBeLessThan(600_000);
    }
    a.close();
    b.close();
  });

  it("после хода приходит clock_sync, инкремент начислен", async () => {
    const { a, b, snap } = await startGame({ baseSec: 60, incSec: 5 });
    const moves = listMoves(snap.state);
    const m = moves[0]!;
    const piece = snap.state.pieces.find((p) => p.id === m.pieceId)!;
    a.send({ type: "move", from: piece.square, to: m.to, seq: 1 });
    const snap2 = await a.next("state_snapshot", 5000, (s) => s.state.totalHalfmoves === 1);
    // 60с + инкремент 5с минус миллисекунды хода
    expect(snap2.clock.white).toBeGreaterThan(64_000);
    expect(snap2.clock.black).toBeLessThanOrEqual(60_000);
    const syncs = a.messages.filter((m2) => m2.type === "clock_sync");
    expect(syncs.length).toBeGreaterThanOrEqual(1);
    a.close();
    b.close();
  });

  it("падение флага: время вышло → техническая победа соперника", async () => {
    const { a, b } = await startGame({ baseSec: 1, incSec: 0 });
    // никто не ходит: у белых (чей ход) флаг падает за ~1 секунду
    const over = await a.next("game_over", 6000);
    expect(over.reason).toBe("timeout");
    expect(over.winner).toBe("black");
    const overB = await b.next("game_over", 3000);
    expect(overB).toMatchObject({ reason: "timeout", winner: "black" });
    a.close();
    b.close();
  });
});