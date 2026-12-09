import { SELF, env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { listMoves } from "@arsenal/rules-engine";
import type { Color } from "@arsenal/rules-engine";
import { defaultArmy } from "./defaultArmies";
import type { RoomReadyMsg, SnapshotMsg } from "./protocol";
import { connect, sleep, type MockClient } from "./testHelpers";

describe("интеграция: два клиента играют партию (Worker + DO)", () => {
  async function duo(): Promise<{ a: MockClient; b: MockClient; readyA: RoomReadyMsg; readyB: RoomReadyMsg }> {
    const a = await connect();
    const b = await connect();
    a.send({ type: "room_create", army: defaultArmy("white"), timeControl: { baseSec: 600, incSec: 0 }, limit: 24, nickname: "Алиса" });
    const readyA = await a.next("room_ready");
    b.send({ type: "room_join", code: readyA.code, army: defaultArmy("black"), nickname: "Боб" });
    const readyB = await b.next("room_ready");
    return { a, b, readyA, readyB };
  }

  async function waitPlaying(a: MockClient, b: MockClient): Promise<[SnapshotMsg, SnapshotMsg]> {
    await a.next("army_reveal");
    await b.next("army_reveal");
    const snapA = await a.next("state_snapshot");
    const snapB = await b.next("state_snapshot");
    expect(snapA.state.pieces).toHaveLength(24);
    expect(snapA.state.turn).toBe("white");
    return [snapA, snapB];
  }

  function legalMove(snap: SnapshotMsg, color: Color, seq: number) {
    expect(snap.state.turn).toBe(color);
    const moves = listMoves(snap.state);
    const m = moves[0]!;
    const piece = snap.state.pieces.find((p) => p.id === m.pieceId)!;
    return { msg: { type: "move", from: piece.square, to: m.to, seq }, piece };
  }

  it("создание → вход по коду → раскрытие → ходы → сдача", async () => {
    const { a, b, readyA, readyB } = await duo();
    expect(readyA.code).toMatch(/^\d{6}$/);
    expect(readyB.code).toBe(readyA.code);
    expect(readyA.color).toBe("white");
    expect(readyB.color).toBe("black");
    expect(readyA.link).toBe(`arsenal://join?code=${readyA.code}`);
    expect(readyB.token).not.toBe(readyA.token);

    const [snapA] = await waitPlaying(a, b);

    const { msg } = legalMove(snapA, "white", 1);
    a.send(msg);
    const snapA2 = await a.next("state_snapshot", 5000, (s) => s.state.totalHalfmoves === 1);
    const snapB2 = await b.next("state_snapshot", 5000, (s) => s.state.totalHalfmoves === 1);
    expect(snapA2.state.turn).toBe("black");
    expect(snapB2.state.totalHalfmoves).toBe(1);
    expect(snapA2.seq).toBe(snapB2.seq);

    const { msg: msg2 } = legalMove(snapB2, "black", 1);
    b.send(msg2);
    await a.next("state_snapshot", 5000, (s) => s.state.totalHalfmoves === 2);
    await b.next("state_snapshot", 5000, (s) => s.state.totalHalfmoves === 2);

    a.send({ type: "resign" });
    const overA = await a.next("game_over");
    const overB = await b.next("game_over");
    expect(overA).toMatchObject({ reason: "resignation", winner: "black" });
    expect(overB).toMatchObject(overA);

    await sleep(50);
    const saved = await env.DB.prepare(
      "SELECT id, result, reason FROM Game WHERE id LIKE ?",
    )
      .bind(`${readyA.roomId}_%`)
      .first<{ id: string; result: string; reason: string }>();
    expect(saved).toMatchObject({
      result: "black",
      reason: "resignation",
    });

    a.close();
    b.close();
  });

  it("сервер отклоняет нелегальные намерения хода", async () => {
    const { a, b } = await duo();
    const [snapA] = await waitPlaying(a, b);

    b.send({ type: "move", from: "e7", to: "e5", seq: 99 });
    const errB = await b.next("error", 3000, (m) => m.code === "NOT_YOUR_TURN");
    expect(errB.message.length).toBeGreaterThan(0);

    a.send({ type: "move", from: "h5", to: "h6", seq: 1 });
    await a.next("error", 3000, (m) => m.code === "INVALID_MOVE");

    const piece = snapA.state.pieces.find((p) => p.color === "white")!;
    a.send({ type: "move", from: piece.square, to: "h8", seq: 2 });
    await a.next("error", 3000, (m) => m.code === "ILLEGAL_MOVE");

    await a.expectSilence("state_snapshot", 300);
    const lastSnap = a.messages.filter((m) => m.type === "state_snapshot").at(-1) as SnapshotMsg;
    expect(lastSnap.state.totalHalfmoves).toBe(0);

    a.close();
    b.close();
  });

  it("двойной тап по ходу: ход применяется один раз (идемпотентность seq)", async () => {
    const { a, b } = await duo();
    const [snapA] = await waitPlaying(a, b);
    const { msg } = legalMove(snapA, "white", 5);

    const snapsBefore = a.count("state_snapshot");
    a.send(msg);
    await a.next("state_snapshot", 5000, (s) => s.state.totalHalfmoves === 1);
    a.send(msg);
    a.send(msg);
    await sleep(300);
    const snapsAfter = a.count("state_snapshot");
    expect(snapsAfter).toBe(snapsBefore + 1);
    const last = a.messages.filter((m) => m.type === "state_snapshot").at(-1) as SnapshotMsg;
    expect(last.state.totalHalfmoves).toBe(1);

    a.close();
    b.close();
  });

  it("нелегальная армия отклоняется сервером", async () => {
    const a = await connect();
    a.send({
      type: "room_create",
      army: [{ type: "commander", square: "e4" }],
      nickname: "Сомнительная",
    });
    const ready = await a.next("room_ready");
    const err = await a.next("error", 3000, (m) => m.code.length > 0);
    expect(ready.code).toMatch(/^\d{6}$/);
    expect(err.message.length).toBeGreaterThan(0);
    a.close();
  });

  it("heartbeat: ping → pong", async () => {
    const a = await connect();
    a.send({ type: "ping" });
    const pong = await a.next("pong");
    expect(typeof pong.t).toBe("number");
    a.close();
  });

  it("мусорное сообщение отклоняется без падения сервера", async () => {
    const a = await connect();
    a.sendRaw("не json");
    await a.next("error", 3000, (m) => m.code === "BAD_JSON");
    a.send({ type: "ping" });
    await a.next("pong");
    a.close();
  });

  it("вход в несуществующую комнату и в полную комнату", async () => {
    const { a, b, readyA } = await duo();
    const c = await connect();
    c.send({ type: "room_join", code: "000000" });
    await c.next("error", 3000, (m) => m.code === "ROOM_NOT_FOUND");

    const d = await connect();
    d.send({ type: "room_join", code: readyA.code });
    const dErr = await d.next("error", 3000, (m) => m.code === "ROOM_FULL");
    expect(dErr.message.length).toBeGreaterThan(0);
    a.close();
    b.close();
    c.close();
    d.close();
  });

  it("прямой WebSocket к RoomDO (/ws/room/:code) поддерживает гибернацию и ходы", async () => {
    const { a, b, readyA } = await duo();
    const [snapA] = await waitPlaying(a, b);
    a.close();
    await b.next("player_disconnected", 3000);

    const direct = await connect(`/ws/room/${readyA.code}?color=white`);
    direct.send({ type: "reconnect", roomId: readyA.roomId, token: readyA.token });
    const re = await direct.next("reconnected", 3000);
    expect(re.color).toBe("white");

    const { msg } = legalMove(snapA, "white", 1);
    direct.send(msg);
    const snapDirect = await direct.next("state_snapshot", 5000, (s) => s.state.totalHalfmoves === 1);
    expect(snapDirect.state.turn).toBe("black");
    await b.next("state_snapshot", 5000, (s) => s.state.totalHalfmoves === 1);

    direct.close();
    b.close();
  });
});

/**
 * Регрессия «браузер не может открыть WebSocket, а curl может».
 *
 * Тесты connect() ходили БЕЗ заголовка Origin — ровно так, как curl.
 * Браузер Origin шлёт всегда, и именно он проходит через originAllowed().
 */
describe("CORS/Origin при WebSocket-upgrade", () => {
  async function upgrade(origin?: string) {
    const headers: Record<string, string> = { Upgrade: "websocket" };
    if (origin !== undefined) headers.Origin = origin;
    return SELF.fetch(`https://example.com/ws`, { headers });
  }

  it("без Origin (curl) handshake проходит", async () => {
    const res = await upgrade();
    expect(res.status).toBe(101);
    res.webSocket?.accept();
    res.webSocket?.close();
  });

  it("браузерный Origin pages.dev при пустом ALLOWED_ORIGINS проходит", async () => {
    // В тестовом окружении ALLOWED_ORIGINS не задан → разрешены все.
    const res = await upgrade("https://arsenal-chess.pages.dev");
    expect(res.status).toBe(101);
    res.webSocket?.accept();
    res.webSocket?.close();
  });

  it("localhost в dev тоже проходит", async () => {
    const res = await upgrade("http://localhost:5173");
    expect(res.status).toBe(101);
    res.webSocket?.accept();
    res.webSocket?.close();
  });

  it("остальные маршруты живы: /healthz отвечает 200", async () => {
    const res = await SELF.fetch("https://example.com/healthz");
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("arsenal-worker ok");
  });
});
