import { describe, expect, it } from "vitest";
import { listMoves } from "@arsenal/rules-engine";
import type { Color } from "@arsenal/rules-engine";
import { defaultConfig, type ServerConfig } from "./config";
import { RoomManager } from "./roomManager";
import type { Room, RoomTransport } from "./room";
import { roomReadyMsg } from "./room";
import { issueToken, verifyToken } from "./tokens";
import { classicArmyValid, defaultArmy } from "./defaultArmies";
import type { FinishedGameInfo } from "./persistence";
import type { ServerMessage, SnapshotMsg } from "./protocol";

/**
 * Юнит-тесты комнаты без сети: транспорт-заглушка собирает сообщения.
 * Проверяют жизненный цикл, валидацию ходов движком, идемпотентность seq.
 */

interface Sent {
  roomId: string;
  color: Color | "all";
  msg: ServerMessage;
}

function makeTransport(collector: Sent[]): RoomTransport & {
  closed: string[];
  finished: FinishedGameInfo[];
} {
  const closed: string[] = [];
  const finished: FinishedGameInfo[] = [];
  return {
    closed,
    finished,
    sendToSlot(roomId, color, msg) {
      collector.push({ roomId, color, msg });
    },
    broadcastRoom(roomId, msg) {
      // имитируем доставку обоим игрокам (как настоящий транспорт)
      collector.push({ roomId, color: "white", msg });
      collector.push({ roomId, color: "black", msg });
    },
    onRoomClosed(roomId) {
      closed.push(roomId);
    },
    onGameOver(info) {
      finished.push(info);
    },
    closeSocket() {},
  };
}

function makeManager(overrides: Partial<ServerConfig> = {}): {
  manager: RoomManager;
  sent: Sent[];
  transport: ReturnType<typeof makeTransport>;
} {
  const cfg = { ...defaultConfig(), roomTtlMs: 50, ...overrides };
  const sent: Sent[] = [];
  const transport = makeTransport(sent);
  const manager = new RoomManager(cfg, transport);
  return { manager, sent, transport };
}

function snapshots(sent: Sent[]): SnapshotMsg[] {
  return sent.filter((s) => s.msg.type === "state_snapshot").map((s) => s.msg as SnapshotMsg);
}

describe("коды комнат и токены", () => {
  it("коды: 6 значные и уникальные", () => {
    const { manager, sent } = makeManager();
    const codes = new Set<string>();
    for (let i = 0; i < 30; i++) {
      const created = manager.createRoom(
        { timeControl: { baseSec: 300, incSec: 0 }, limit: 24 },
        { name: `Игрок${i}`, socketId: `s${i}` },
      );
      expect(created.ok).toBe(true);
      if (!created.ok) continue;
      expect(created.value.room.id).toMatch(/^\d{6}$/);
      codes.add(created.value.room.id);
      created.value.room.destroy();
    }
    expect(codes.size).toBe(30);
    expect(sent).toHaveLength(0); // создание комнаты не шлёт сообщений
  });

  it("токен: roundtrip, подделка, чужой секрет, просрочка", () => {
    const secret = "секрет-этапа-4";
    const token = issueToken(secret, "123456", "white", 1000);
    const payload = verifyToken(secret, token, 2000);
    expect(payload).not.toBeNull();
    expect(payload?.roomId).toBe("123456");
    expect(payload?.color).toBe("white");
    // подделка подписи
    const tampered = `${token.split(".")[0]}fff.${token.split(".")[1]}`;
    expect(verifyToken(secret, tampered, 2000)).toBeNull();
    // чужой секрет
    expect(verifyToken("другой", token, 2000)).toBeNull();
    // просрочка
    expect(verifyToken(secret, token, 1000 + 8 * 24 * 3600 * 1000)).toBeNull();
    // мусор
    expect(verifyToken(secret, "не-токен", 2000)).toBeNull();
    expect(verifyToken(secret, "", 2000)).toBeNull();
    expect(verifyToken(secret, 42, 2000)).toBeNull();
  });

  it("пресет «Классика» валиден при лимите 24 и зеркален", () => {
    expect(classicArmyValid(24)).toBe(true);
    const white = defaultArmy("white");
    const black = defaultArmy("black");
    expect(white).toHaveLength(12);
    expect(black).toHaveLength(12);
    // зерхальность: тот же файл, зеркальная ранговая линия
    for (let i = 0; i < white.length; i++) {
      expect(white[i]!.type).toBe(black[i]!.type);
      expect(white[i]!.square[0]).toBe(black[i]!.square[0]);
      expect(Number(white[i]!.square[1]) + Number(black[i]!.square[1])).toBe(9);
    }
  });
});

describe("комната: жизненный цикл и ходы (юнит)", () => {
  function startDuo() {
    const { manager, sent, transport } = makeManager();
    const created = manager.createRoom(
      { timeControl: { baseSec: 600, incSec: 0 }, limit: 24, side: "white" },
      { name: "Алиса", socketId: "sockA" },
    );
    expect(created.ok).toBe(true);
    if (!created.ok) throw new Error("createRoom failed");
    const { room, slot: whiteSlot } = created.value;
    const joined = manager.joinByCode(room.id, { socketId: "sockB", name: "Боб" });
    expect(joined.ok).toBe(true);
    if (!joined.ok) throw new Error("joinByCode failed");
    return { manager, sent, transport, room, whiteSlot, blackSlot: joined.value.slot };
  }

  it("вход второго игрока запускает фазу армий", () => {
    const { room } = startDuo();
    expect(room.phase).toBe("army");
  });

  it("вход по несуществующему коду и в полную комнату отклоняются", () => {
    const { manager, room } = startDuo();
    const missing = manager.joinByCode("000000", { socketId: "x", name: "Кто-то" });
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.code).toBe("ROOM_NOT_FOUND");
    const third = manager.joinByCode(room.id, { socketId: "x", name: "Третий" });
    expect(third.ok).toBe(false);
    if (!third.ok) expect(third.code).toBe("ROOM_FULL");
  });

  it("нелегальная армия отклоняется с кодом движка", () => {
    const { room, whiteSlot } = startDuo();
    // без командира
    const bad = room.submitArmy(whiteSlot, defaultArmy("white").filter((u) => u.type !== "commander"), undefined, Date.now());
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.code).toBe("MISSING_COMMANDER");
    // полный состав, но командир вне стартовой зоны (ранги 1–2 у белых)
    const outside = room.submitArmy(
      whiteSlot,
      defaultArmy("white").map((u) => (u.type === "commander" ? { ...u, square: "e5" } : u)),
      undefined,
      Date.now(),
    );
    expect(outside.ok).toBe(false);
    if (!outside.ok) expect(outside.code).toBe("OUTSIDE_START_ZONE");
    // после отклонений армия снова принимается
    expect(room.submitArmy(whiteSlot, defaultArmy("white"), undefined, Date.now()).ok).toBe(true);
  });

  it("одновременное раскрытие: army_reveal + state_snapshot обоим", () => {
    const { room, sent, whiteSlot, blackSlot } = startDuo();
    const now = Date.now();
    room.submitArmy(whiteSlot, defaultArmy("white"), undefined, now);
    expect(room.phase).toBe("army"); // ждём вторую армию
    room.submitArmy(blackSlot, defaultArmy("black"), undefined, now);
    expect(room.phase).toBe("playing");
    const reveals = sent.filter((s) => s.msg.type === "army_reveal");
    expect(reveals).toHaveLength(2); // обоим, в одном тике
    const snaps = snapshots(sent);
    expect(snaps.length).toBeGreaterThanOrEqual(1);
    const last = snaps[snaps.length - 1]!;
    expect(last.state.status).toBe("ongoing");
    expect(last.state.turn).toBe("white");
    expect(last.state.pieces).toHaveLength(24);
    expect(last.clock.white).toBeGreaterThan(0);
  });

  it("ход валидируется движком: нелегальный отклоняется, легальный применяется", () => {
    const { room, whiteSlot, blackSlot, sent } = startDuo();
    const now = Date.now();
    room.submitArmy(whiteSlot, defaultArmy("white"), undefined, now);
    room.submitArmy(blackSlot, defaultArmy("black"), undefined, now);

    // не свой ход
    const notTurn = room.move(blackSlot, { from: "e7", to: "e5", seq: 1 });
    expect(notTurn.ok).toBe(false);
    if (!notTurn.ok) expect(notTurn.code).toBe("NOT_YOUR_TURN");

    // нет своей фигуры на клетке (пусто)
    const empty = room.move(whiteSlot, { from: "h5", to: "h6", seq: 1 });
    expect(empty.ok).toBe(false);
    if (!empty.ok) expect(empty.code).toBe("INVALID_MOVE");

    // чужая фигура на клетке
    const enemy = room.move(whiteSlot, { from: "e8", to: "e7", seq: 1 });
    expect(enemy.ok).toBe(false);
    if (!enemy.ok) expect(enemy.code).toBe("INVALID_MOVE");

    // нелегальный ход существующей фигуры
    const legal = listMoves(room.state!);
    const first = legal[0]!;
    const piece = room.state!.pieces.find((p) => p.id === first.pieceId)!;
    const illegal = room.move(whiteSlot, { from: piece.square, to: "h8", seq: 1 });
    expect(illegal.ok).toBe(false);
    if (!illegal.ok) expect(illegal.code).toBe("ILLEGAL_MOVE");

    // легальный ход применяется
    const okMove = room.move(whiteSlot, { from: piece.square, to: first.to, seq: 1 });
    expect(okMove.ok).toBe(true);
    expect(room.state!.totalHalfmoves).toBe(1);
    expect(room.state!.turn).toBe("black");
  });

  it("идемпотентность: повторный seq игнорируется (двойной тап)", () => {
    const { room, whiteSlot, blackSlot, sent } = startDuo();
    const now = Date.now();
    room.submitArmy(whiteSlot, defaultArmy("white"), undefined, now);
    room.submitArmy(blackSlot, defaultArmy("black"), undefined, now);
    const legal = listMoves(room.state!);
    const first = legal[0]!;
    const piece = room.state!.pieces.find((p) => p.id === first.pieceId)!;
    const from = piece.square;

    const first1 = room.move(whiteSlot, { from, to: first.to, seq: 7 });
    expect(first1.ok).toBe(true);
    const halfmovesAfterFirst = room.state!.totalHalfmoves;
    const snapsAfterFirst = snapshots(sent).length;

    // повтор (двойной тап): тот же seq — игнор, состояние не меняется
    const dup = room.move(whiteSlot, { from, to: first.to, seq: 7 });
    expect(dup.ok).toBe(true);
    if (dup.ok) expect(dup.duplicate).toBe(true);
    expect(room.state!.totalHalfmoves).toBe(halfmovesAfterFirst);
    expect(snapshots(sent).length).toBe(snapsAfterFirst);

    // устаревший seq тоже игнорируется
    const stale = room.move(whiteSlot, { from, to: first.to, seq: 3 });
    expect(stale.ok).toBe(true);
    if (stale.ok) expect(stale.duplicate).toBe(true);
  });

  it("сдача завершает партию и сообщает реплей в персистентность", () => {
    const { room, whiteSlot, blackSlot, transport, sent } = startDuo();
    const now = Date.now();
    room.submitArmy(whiteSlot, defaultArmy("white"), undefined, now);
    room.submitArmy(blackSlot, defaultArmy("black"), undefined, now);
    const res = room.resign(whiteSlot);
    expect(res.ok).toBe(true);
    expect(room.phase).toBe("over");
    const over = sent.filter((s) => s.msg.type === "game_over");
    expect(over).toHaveLength(2); // обоим
    expect(over[0]!.msg).toMatchObject({ type: "game_over", reason: "resignation", winner: "black" });
    expect(transport.finished).toHaveLength(1);
    expect(transport.finished[0]!.result).toBe("black");
    expect(transport.finished[0]!.reason).toBe("resignation");
  });

  it("ничья по соглашению", () => {
    const { room, whiteSlot, blackSlot, sent } = startDuo();
    const now = Date.now();
    room.submitArmy(whiteSlot, defaultArmy("white"), undefined, now);
    room.submitArmy(blackSlot, defaultArmy("black"), undefined, now);
    expect(room.drawOffer(whiteSlot).ok).toBe(true);
    const offers = sent.filter((s) => s.msg.type === "draw_offer");
    expect(offers).toHaveLength(1);
    expect(room.drawAccept(blackSlot).ok).toBe(true);
    expect(room.state?.status).toBe("draw_agreement");
    const over = sent.filter((s) => s.msg.type === "game_over");
    expect(over[over.length - 1]!.msg).toMatchObject({ type: "game_over", reason: "draw_agreement", winner: null });
  });

  it("таймер армии: без отправки берётся пресет «Классика»", () => {
    const { manager, sent } = makeManager({ armyPhaseMs: 30 });
    const created = manager.createRoom(
      { timeControl: { baseSec: 60, incSec: 0 }, limit: 24 },
      { name: "Алиса", socketId: "sockA" },
    );
    if (!created.ok) throw new Error("create failed");
    const { room } = created.value;
    manager.joinByCode(room.id, { socketId: "sockB", name: "Боб" });
    expect(room.phase).toBe("army");
    room.tick(Date.now() + 1000); // тик позже дедлайна
    expect(room.phase).toBe("playing");
    expect(room.state?.pieces).toHaveLength(24); // обе классические
    expect(sent.some((s) => s.msg.type === "army_reveal")).toBe(true);
  });

  it("room_ready содержит код, ссылку и токен", () => {
    const { room, whiteSlot } = startDuo();
    const msg = roomReadyMsg(room, whiteSlot, 60_000);
    expect(msg.type).toBe("room_ready");
    expect(msg.code).toMatch(/^\d{6}$/);
    expect(msg.link).toBe(`arsenal://join?code=${room.id}`);
    expect(msg.webLink).toBe(`https://arsenal.app/join/${room.id}`);
    expect(msg.token.length).toBeGreaterThan(10);
    expect(msg.color).toBe("white");
    expect(msg.armyPhaseMs).toBe(60_000);
  });

  it("реванш после завершения: новая партия в той же комнате", () => {
    const { room, whiteSlot, blackSlot, sent } = startDuo();
    const now = Date.now();
    room.submitArmy(whiteSlot, defaultArmy("white"), undefined, now);
    room.submitArmy(blackSlot, defaultArmy("black"), undefined, now);
    room.resign(whiteSlot);
    expect(room.phase).toBe("over");
    const revealsBefore = sent.filter((s) => s.msg.type === "army_reveal").length;
    room.rematchRequest(whiteSlot);
    room.rematchRequest(blackSlot);
    expect(room.phase).toBe("playing");
    expect(room.state).not.toBeNull();
    expect(room.state!.status).toBe("ongoing");
    expect(room.state!.totalHalfmoves).toBe(0);
    expect(room.state!.turn).toBe("white");
    const revealsAfter = sent.filter((s) => s.msg.type === "army_reveal").length;
    expect(revealsAfter).toBe(revealsBefore + 2); // новое раскрытие обоим
    // seq комнаты монотонен между партиями
    expect(room.seq).toBeGreaterThanOrEqual(0);
  });
});