import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { listMoves } from "@arsenal/rules-engine";
import { defaultArmy } from "./defaultArmies";
import { fallbackBotLevel } from "./matchmaking";
import { startServer, type StartedServer } from "./wsServer";
import type { RoomReadyMsg, SnapshotMsg } from "./protocol";
import { connect, sleep, type MockClient } from "./testHelpers";

/**
 * Матчмейкинг casual (часть 3): пары по (mode, timeControl),
 * таймаут 45с (в тестах — урезан) → комната с ботом, queue_cancel.
 */

describe("матчмейкинг casual", () => {
  let server: StartedServer;
  let url: string;

  beforeAll(async () => {
    server = await startServer({
      config: {
        port: 0,
        armyPhaseMs: 5000,
        graceMs: 30_000,
        tickMs: 40,
        clockSyncMs: 100_000,
        matchTimeoutMs: 250,
      },
      logger: () => {},
    });
    url = server.url;
  });

  afterAll(async () => {
    await server.close();
  });

  it("fallbackBotLevel детерминирован по времени контроля", () => {
    expect(fallbackBotLevel({ baseSec: 60, incSec: 0 })).toBe("novice");
    expect(fallbackBotLevel({ baseSec: 180, incSec: 2 })).toBe("casual");
    expect(fallbackBotLevel({ baseSec: 300, incSec: 0 })).toBe("casual");
    expect(fallbackBotLevel({ baseSec: 600, incSec: 5 })).toBe("tactician");
    expect(fallbackBotLevel({ baseSec: 900, incSec: 10 })).toBe("tactician");
  });

  it("два клиента в очереди спариваются и играют", async () => {
    const a = await connect(url);
    const b = await connect(url);
    const tc = { baseSec: 300, incSec: 0 };

    a.send({ type: "queue_join", timeControl: tc, limit: 24, nickname: "Алиса" });
    const qA = await a.next("queue_update", 3000, (m) => m.status === "queued");
    expect(qA.position).toBe(1);

    b.send({ type: "queue_join", timeControl: tc, limit: 24, nickname: "Боб" });
    const matchedA = await a.next("queue_update", 3000, (m) => m.status === "matched");
    const matchedB = await b.next("queue_update", 3000, (m) => m.status === "matched");
    expect(matchedA.code).toBe(matchedB.code);
    expect(matchedA.code).toMatch(/^\d{6}$/);

    const readyA = await a.next("room_ready", 3000);
    const readyB = await b.next("room_ready", 3000);
    expect(readyA.color).toBe("white");
    expect(readyB.color).toBe("black");

    // фазы армий и раскрытие
    a.send({ type: "army_submit", army: defaultArmy("white") });
    b.send({ type: "army_submit", army: defaultArmy("black") });
    await a.next("army_reveal", 3000);
    await b.next("army_reveal", 3000);
    const snapA = await a.next("state_snapshot", 3000);
    expect(snapA.state.turn).toBe("white");

    a.close();
    b.close();
  });

  it("очередь с разными timeControl не спаривается", async () => {
    const a = await connect(url);
    const b = await connect(url);
    a.send({ type: "queue_join", timeControl: { baseSec: 300, incSec: 0 } });
    await a.next("queue_update", 3000, (m) => m.status === "queued");
    b.send({ type: "queue_join", timeControl: { baseSec: 600, incSec: 5 } });
    await b.next("queue_update", 3000, (m) => m.status === "queued");
    await sleep(150); // меньше matchTimeoutMs=250 — спаривания не было
    expect(b.messages.filter((m) => m.type === "queue_update" && m.status === "matched")).toHaveLength(0);
    a.send({ type: "queue_cancel" });
    b.send({ type: "queue_cancel" });
    await a.next("queue_update", 3000, (m) => m.status === "cancelled");
    await b.next("queue_update", 3000, (m) => m.status === "cancelled");
    a.close();
    b.close();
  });

  it("queue_cancel выходит из очереди", async () => {
    const a = await connect(url);
    a.send({ type: "queue_join", timeControl: { baseSec: 300, incSec: 0 } });
    await a.next("queue_update", 3000, (m) => m.status === "queued");
    a.send({ type: "queue_cancel" });
    const cancelled = await a.next("queue_update", 3000, (m) => m.status === "cancelled");
    expect(cancelled.status).toBe("cancelled");
    a.close();
  });

  it("таймаут поиска → комната с ботом; бот отвечает легальным ходом", async () => {
    const a = await connect(url);
    a.send({ type: "queue_join", timeControl: { baseSec: 300, incSec: 0 }, limit: 24, nickname: "Одинокий" });
    await a.next("queue_update", 3000, (m) => m.status === "queued");

    // matchTimeoutMs = 250 → ждём бота
    const botGame = await a.next("queue_update", 5000, (m) => m.status === "bot_game");
    expect(botGame.botLevel).toBe("casual");
    const ready = await a.next("room_ready", 3000);
    expect(ready.players.black?.bot).toBe(true);
    expect(ready.players.black?.name).toContain("Бот");

    // армия человека → раскрытие → игра
    a.send({ type: "army_submit", army: defaultArmy("white") });
    await a.next("army_reveal", 3000);
    const snap = await a.next("state_snapshot", 3000);
    expect(snap.state.turn).toBe("white");
    expect(snap.players.black?.bot).toBe(true);

    // ход белых → бот (чёрные) отвечает через несколько сотен мс
    const moves = listMoves(snap.state);
    const m = moves[0]!;
    const piece = snap.state.pieces.find((p) => p.id === m.pieceId)!;
    a.send({ type: "move", from: piece.square, to: m.to, seq: 1 });
    const afterBot = await a.next(
      "state_snapshot",
      8000,
      (s: SnapshotMsg) => s.state.totalHalfmoves === 2 && s.state.turn === "white",
    );
    expect(afterBot.state.status).toBe("ongoing");

    // реванш с ботом — мгновенный
    a.send({ type: "resign" });
    await a.next("game_over", 3000);
    a.send({ type: "rematch_request" });
    await a.next("army_reveal", 5000);
    const rematchSnap = await a.next("state_snapshot", 5000, (s) => s.state.totalHalfmoves === 0);
    expect(rematchSnap.state.status).toBe("ongoing");

    a.close();
  }, 20_000);

  it("после выхода из очереди бот не приходит", async () => {
    const a = await connect(url);
    a.send({ type: "queue_join", timeControl: { baseSec: 300, incSec: 0 } });
    await a.next("queue_update", 3000, (m) => m.status === "queued");
    a.send({ type: "queue_cancel" });
    await a.next("queue_update", 3000, (m) => m.status === "cancelled");
    await sleep(600); // > matchTimeoutMs
    expect(a.messages.filter((m) => m.type === "queue_update" && m.status === "bot_game")).toHaveLength(0);
    a.close();
  });
});