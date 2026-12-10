import { describe, expect, it } from "vitest";
import { createTestState } from "@arsenal/rules-engine";
import type { GameState } from "@arsenal/rules-engine";
import { defaultConfig } from "./config";
import {
  Room,
  type RoomSlot,
  type RoomTransport,
} from "./room";
import type { ServerMessage, SnapshotMsg } from "./protocol";

/**
 * Счётчики за партию в state_snapshot и game_over.
 *
 * Баг с прода: модалка конца игры всегда показывала «Взятий 0 · Кастов 0» —
 * клиентская доска онлайн-партии получала захардкоженные нули. Теперь сервер
 * считает взятия и касты сам и отдаёт их аддитивным полем `stats`.
 *
 * Здесь проверяется сам `Room` (без WebSocket): так можно поставить фигуры
 * рядом и детерминированно получить и взятие, и каст.
 */

interface Harness {
  room: Room;
  white: RoomSlot;
  black: RoomSlot;
  snapshots: SnapshotMsg[];
  gameOvers: ServerMessage[];
}

function makeRoom(state: GameState, limit = 50): Harness {
  const snapshots: SnapshotMsg[] = [];
  const gameOvers: ServerMessage[] = [];

  const transport: RoomTransport = {
    sendToSlot: (_roomId, _color, msg) => {
      if (msg.type === "state_snapshot") snapshots.push(msg);
      if (msg.type === "game_over") gameOvers.push(msg);
    },
    broadcastRoom: (_roomId, msg) => {
      if (msg.type === "state_snapshot") snapshots.push(msg);
      if (msg.type === "game_over") gameOvers.push(msg);
    },
    onRoomClosed: () => undefined,
    onGameOver: () => undefined,
    closeSocket: () => undefined,
  };

  const cfg = defaultConfig();
  const room = new Room("123456", cfg, transport);
  room.limit = limit;
  room.configure({ timeControl: { baseSec: 600, incSec: 0 }, limit });

  const white = room.addPlayer("white", { name: "Алиса", socketId: "s-white", token: "t1" });
  const black = room.addPlayer("black", { name: "Боб", socketId: "s-black", token: "t2" });
  room.startArmyPhase(Date.now());

  // Обе армии «пришли», затем подменяем состояние на подготовленное.
  white.army = state.pieces
    .filter((p) => p.color === "white")
    .map((p) => ({ type: p.type, square: p.square }));
  black.army = state.pieces
    .filter((p) => p.color === "black")
    .map((p) => ({ type: p.type, square: p.square }));
  room.armies = { white: white.army, black: black.army };
  room.state = state;
  room.phase = "playing";

  return { room, white, black, snapshots, gameOvers };
}

const lastSnapshot = (h: Harness): SnapshotMsg => h.snapshots[h.snapshots.length - 1]!;

describe("stats: взятия", () => {
  it("применённое взятие увеличивает captures в снимке", () => {
    // Белый командир e1, чёрный лучник e2 — взятие в один ход.
    const state = createTestState(
      [
        { id: "w1", type: "commander", color: "white", square: "e1" },
        { id: "w2", type: "pawn", color: "white", square: "a2" },
        { id: "b1", type: "commander", color: "black", square: "a8" },
        { id: "b2", type: "archer", color: "black", square: "e2" },
        { id: "b3", type: "pawn", color: "black", square: "h8" },
      ],
      { turn: "white", mana: { white: 0, black: 0 } },
    );
    const h = makeRoom(state);

    expect(h.room.stats().captures).toBe(0);

    const res = h.room.move(h.white, { from: "e1", to: "e2", seq: 1 }, Date.now());
    expect(res.ok).toBe(true);

    // Один взятый лучник.
    expect(h.room.stats().captures).toBe(1);
    expect(lastSnapshot(h).stats?.captures).toBe(1);
    expect(h.room.state!.pieces.some((p) => p.id === "b2")).toBe(false);
  });

  it("обычный ход без взятия не трогает счётчик", () => {
    const state = createTestState(
      [
        { id: "w1", type: "commander", color: "white", square: "e1" },
        { id: "w2", type: "pawn", color: "white", square: "a2" },
        { id: "b1", type: "commander", color: "black", square: "a8" },
        { id: "b2", type: "pawn", color: "black", square: "h8" },
        { id: "b3", type: "pawn", color: "black", square: "h7" },
      ],
      { turn: "white" },
    );
    const h = makeRoom(state);

    const res = h.room.move(h.white, { from: "e1", to: "f2", seq: 1 }, Date.now());
    expect(res.ok).toBe(true);
    expect(h.room.stats().captures).toBe(0);
    expect(lastSnapshot(h).stats?.halfmoves).toBe(1);
  });
});

describe("stats: касты", () => {
  it("активированная способность увеличивает casts", () => {
    /*
     * Маг льда с маной замораживает коня — затем ход применяется с кастом.
     * pendingCasts копится в слоте, поэтому сначала ability(), потом move().
     */
    const state = createTestState(
      [
        { id: "w1", type: "commander", color: "white", square: "a1" },
        { id: "w3", type: "iceMage", color: "white", square: "d4" },
        { id: "w2", type: "pawn", color: "white", square: "b2" },
        { id: "b1", type: "commander", color: "black", square: "a8" },
        { id: "b2", type: "knight", color: "black", square: "e5" },
        { id: "b3", type: "pawn", color: "black", square: "h8" },
      ],
      { turn: "white", mana: { white: 8, black: 0 } },
    );
    const h = makeRoom(state);
    expect(h.room.stats().casts).toBe(0);

    // Каст: заморозка коня b2 на e5.
    const castRes = h.room.ability(
      h.white,
      { figureId: "w3", target: "e5" },
    );
    expect(castRes.ok).toBe(true);
    expect(h.white.pendingCasts).toHaveLength(1);

    // Ход, который применяет каст вместе с перемещением.
    const moveRes = h.room.move(h.white, { from: "b2", to: "b3", seq: 1 }, Date.now());
    expect(moveRes.ok).toBe(true);

    expect(h.room.stats().casts).toBe(1);
    expect(lastSnapshot(h).stats?.casts).toBe(1);
    // Каст сброшен после применения.
    expect(h.white.pendingCasts).toHaveLength(0);
  });
});

describe("stats: game_over", () => {
  it("несёт итоговые счётчики (взятия сохраняются до конца)", () => {
    const state = createTestState(
      [
        { id: "w1", type: "commander", color: "white", square: "e1" },
        { id: "w2", type: "pawn", color: "white", square: "a2" },
        { id: "b1", type: "commander", color: "black", square: "a8" },
        { id: "b2", type: "archer", color: "black", square: "e2" },
        { id: "b3", type: "pawn", color: "black", square: "h8" },
      ],
      { turn: "white", mana: { white: 0, black: 0 } },
    );
    const h = makeRoom(state);

    h.room.move(h.white, { from: "e1", to: "e2", seq: 1 }, Date.now());
    expect(h.room.stats().captures).toBe(1);

    h.room.resign(h.white, Date.now());
    return h.room.waitForPendingFinish().then(() => {
      const over = h.gameOvers.find((m) => m.type === "game_over");
      expect(over).toBeDefined();
      if (over?.type === "game_over") {
        expect(over.stats).toBeDefined();
        expect(over.stats?.captures).toBe(1);
        expect(over.stats?.halfmoves).toBe(1);
      }
    });
  });
});

describe("stats: сериализация", () => {
  it("переживает serialize/restore (DO hibernation)", () => {
    const state = createTestState(
      [
        { id: "w1", type: "commander", color: "white", square: "e1" },
        { id: "w2", type: "pawn", color: "white", square: "a2" },
        { id: "b1", type: "commander", color: "black", square: "a8" },
        { id: "b2", type: "archer", color: "black", square: "e2" },
        { id: "b3", type: "pawn", color: "black", square: "h8" },
      ],
      { turn: "white" },
    );
    const h = makeRoom(state);
    h.room.move(h.white, { from: "e1", to: "e2", seq: 1 }, Date.now());
    expect(h.room.stats().captures).toBe(1);

    const transport: RoomTransport = {
      sendToSlot: () => undefined,
      broadcastRoom: () => undefined,
      onRoomClosed: () => undefined,
      onGameOver: () => undefined,
      closeSocket: () => undefined,
    };
    const restored = Room.restore(h.room.serialize(), defaultConfig(), transport);
    expect(restored.stats().captures).toBe(1);
    expect(restored.stats().halfmoves).toBe(1);
  });
});
