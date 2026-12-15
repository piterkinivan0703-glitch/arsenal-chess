import { describe, expect, it } from "vitest";
import { createTestState, listMoves } from "@arsenal/rules-engine";
import type { Color } from "@arsenal/rules-engine";
import { defaultConfig, type WorkerConfig } from "./config";
import type { FinishedGameInfo } from "./d1";
import { defaultArmy, classicArmyValid } from "./defaultArmies";
import type { ServerMessage, SnapshotMsg } from "./protocol";
import { Room, roomReadyMsg, type RoomTransport } from "./room";
import { issueToken, verifyToken } from "./tokens";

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

function makeRoom(overrides: Partial<WorkerConfig> = {}) {
  const cfg = { ...defaultConfig(), roomTtlMs: 50, ...overrides };
  const sent: Sent[] = [];
  const transport = makeTransport(sent);
  const room = new Room("123456", cfg, transport);
  return { cfg, sent, transport, room };
}

function snapshots(sent: Sent[]): SnapshotMsg[] {
  return sent.filter((s) => s.msg.type === "state_snapshot").map((s) => s.msg as SnapshotMsg);
}

describe("коды комнат и токены", () => {
  it("токен: roundtrip, подделка, чужой секрет, просрочка (Web Crypto HMAC)", async () => {
    const secret = "секрет-этапа-7";
    const token = await issueToken(secret, "123456", "white", 1000);
    const payload = await verifyToken(secret, token, 2000);
    expect(payload).not.toBeNull();
    expect(payload?.roomId).toBe("123456");
    expect(payload?.color).toBe("white");

    const tampered = `${token.split(".")[0]}fff.${token.split(".")[1]}`;
    expect(await verifyToken(secret, tampered, 2000)).toBeNull();
    expect(await verifyToken("другой", token, 2000)).toBeNull();
    expect(await verifyToken(secret, token, 1000 + 8 * 24 * 3600 * 1000)).toBeNull();
    expect(await verifyToken(secret, "не-токен", 2000)).toBeNull();
    expect(await verifyToken(secret, "", 2000)).toBeNull();
    expect(await verifyToken(secret, 42, 2000)).toBeNull();
  });

  it("пресет «Классика» валиден при лимите 24 и зеркален", () => {
    expect(classicArmyValid(24)).toBe(true);
    const white = defaultArmy("white");
    const black = defaultArmy("black");
    expect(white).toHaveLength(12);
    expect(black).toHaveLength(12);
    for (let i = 0; i < white.length; i++) {
      expect(white[i]!.type).toBe(black[i]!.type);
      expect(white[i]!.square[0]).toBe(black[i]!.square[0]);
      expect(Number(white[i]!.square[1]) + Number(black[i]!.square[1])).toBe(9);
    }
  });
});

describe("комната: жизненный цикл и ходы (юнит)", () => {
  async function startDuo(overrides: Partial<WorkerConfig> = {}) {
    const { cfg, sent, transport, room } = makeRoom(overrides);
    room.configure({ timeControl: { baseSec: 600, incSec: 0 }, limit: 24 });
    const whiteToken = await issueToken(cfg.jwtSecret, room.id, "white");
    const blackToken = await issueToken(cfg.jwtSecret, room.id, "black");
    const whiteSlot = room.addPlayer("white", { name: "Алиса", socketId: "sockA", token: whiteToken });
    const blackSlot = room.addPlayer("black", { name: "Боб", socketId: "sockB", token: blackToken });
    room.startArmyPhase(Date.now());
    return { cfg, sent, transport, room, whiteSlot, blackSlot };
  }

  it("немедленно отправляет действие и откат сопернику, не завершая ход", async () => {
    const {room,sent,whiteSlot}=await startDuo();
    room.phase="playing";
    room.state=createTestState([{id:"wc",type:"commander",color:"white",square:"a1"},{id:"archer",type:"archer",color:"white",square:"d4"},{id:"victim",type:"pawn",color:"black",square:"d6"},{id:"bc",type:"commander",color:"black",square:"h8"}],{mana:{white:10,black:0}});
    expect(room.ability(whiteSlot,{figureId:"archer",target:"d6"}).ok).toBe(true);
    const action=sent.find(x=>x.color==="black"&&x.msg.type==="action_update");
    expect(action?.msg.type).toBe("action_update");
    if(action?.msg.type!=="action_update")throw Error("нет события");
    expect(action.msg.action).toBe("useAbility");
    expect(action.msg.state.pieces.some(p=>p.id==="victim")).toBe(false);
    expect(action.msg.state.capturedPieces?.white).toEqual([{type:"pawn",color:"black"}]);
    expect(action.msg.events.some(e=>e.type==="cast")).toBe(true);
    expect(room.state.pieces.some(p=>p.id==="victim")).toBe(true);
    expect(room.cancelAbility(whiteSlot,0).ok).toBe(true);
    const rollback=sent.find(x=>x.msg.type==="action_update"&&x.msg.action==="cancelAbility");
    expect(rollback?.msg.type).toBe("action_update");
    if(rollback?.msg.type==="action_update"){expect(rollback.msg.state.pieces.some(p=>p.id==="victim")).toBe(true);expect(rollback.msg.state.capturedPieces?.white).toEqual([]);}
  });

  it("готовность можно отменить до старта, не раскрывая состав", async () => {
    const {room,whiteSlot,blackSlot,sent}=await startDuo();
    expect(room.submitArmy(whiteSlot,defaultArmy("white"),undefined,Date.now()).ok).toBe(true);
    expect(room.playersView().white?.ready).toBe(true);
    expect(room.unsubmitArmy(whiteSlot).ok).toBe(true);
    expect(room.playersView().white?.ready).toBe(false);
    expect(room.submitArmy(blackSlot,defaultArmy("black"),undefined,Date.now()).ok).toBe(true);
    expect(room.phase).toBe("army");
    expect(sent.some(m=>m.msg.type==="room_update"&&m.msg.players.black?.ready===true)).toBe(true);
    expect(room.submitArmy(whiteSlot,defaultArmy("white"),undefined,Date.now()).ok).toBe(true);
    expect(room.phase).toBe("playing");
  });

  it("останавливает часы при отключении и возобновляет их без списания грейса", async () => {
    const {room,whiteSlot,blackSlot,cfg,transport}=await startDuo({graceMs:60_000});
    const now=Date.now();
    room.submitArmy(whiteSlot,defaultArmy("white"),undefined,now);
    room.submitArmy(blackSlot,defaultArmy("black"),undefined,now);
    room.disconnect(blackSlot,now+2_000);
    const frozen=room.clock!.view();
    expect(frozen.white).toBe(598_000);
    await room.tick(now+12_000);
    expect(room.clock!.view()).toEqual(frozen);
    const restored=Room.restore(room.serialize(),cfg,transport);
    await restored.tick(now+22_000);
    expect(restored.clock!.view()).toEqual(frozen);
    expect((await restored.reconnect("new-sock",blackSlot.token,now+30_000)).ok).toBe(true);
    await restored.tick(now+33_000);
    expect(restored.clock!.view().white).toBe(595_000);
  });

  it("если оба отключились, по первому дедлайну фиксируется ничья", async () => {
    const {room,whiteSlot,blackSlot,transport}=await startDuo({graceMs:5_000});
    const now=Date.now();
    room.submitArmy(whiteSlot,defaultArmy("white"),undefined,now);
    room.submitArmy(blackSlot,defaultArmy("black"),undefined,now);
    room.disconnect(whiteSlot,now+100);
    room.disconnect(blackSlot,now+200);
    await room.tick(now+5_100);
    expect(room.phase).toBe("over");
    expect(transport.finished.at(-1)?.result).toBe("draw");
  });

  it("имена и история взятий сохраняются при восстановлении комнаты", async () => {
    const {room,whiteSlot,cfg,transport}=await startDuo();
    room.phase="playing";
    room.state=createTestState([{id:"wc",type:"commander",color:"white",square:"a1"},{id:"ws",type:"striker",color:"white",square:"e4"},{id:"bp",type:"pawn",color:"black",square:"d5"},{id:"bc",type:"commander",color:"black",square:"h8"}]);
    expect(room.move(whiteSlot,{from:"e4",to:"d5",seq:1}).ok).toBe(true);
    const restored=Room.restore(room.serialize(),cfg,transport);
    expect(restored.state?.capturedPieces?.white).toEqual([{type:"pawn",color:"black"}]);
    expect(restored.playersView().white?.name).toBe("Алиса");
    expect(restored.playersView().black?.name).toBe("Боб");
  });

  it("передаёт выбор превращения в движок",async()=>{
    const {room,whiteSlot}=await startDuo();room.phase="playing";
    room.state=createTestState([{id:"wc",type:"commander",color:"white",square:"h1"},{id:"wp",type:"pawn",color:"white",square:"d7"},{id:"bc",type:"commander",color:"black",square:"h8"}]);
    expect(room.move(whiteSlot,{from:"d7",to:"d8",seq:1,promotionPiece:"bishop"}).ok).toBe(true);
    expect(room.state?.pieces.find(p=>p.id==="wp")?.type).toBe("bishop");
  });

  it("вход второго игрока запускает фазу армий", async () => {
    const { room } = await startDuo();
    expect(room.phase).toBe("army");
  });

  it("нелегальная армия отклоняется с кодом движка", async () => {
    const { room, whiteSlot } = await startDuo();
    const bad = room.submitArmy(
      whiteSlot,
      defaultArmy("white").filter((u) => u.type !== "commander"),
      undefined,
      Date.now(),
    );
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.code).toBe("MISSING_COMMANDER");

    const outside = room.submitArmy(
      whiteSlot,
      defaultArmy("white").map((u) => (u.type === "commander" ? { ...u, square: "e5" } : u)),
      undefined,
      Date.now(),
    );
    expect(outside.ok).toBe(false);
    if (!outside.ok) expect(outside.code).toBe("OUTSIDE_START_ZONE");

    expect(room.submitArmy(whiteSlot, defaultArmy("white"), undefined, Date.now()).ok).toBe(true);
  });

  it("одновременное раскрытие: army_reveal + state_snapshot обоим", async () => {
    const { room, sent, whiteSlot, blackSlot } = await startDuo();
    const now = Date.now();
    room.submitArmy(whiteSlot, defaultArmy("white"), undefined, now);
    expect(room.phase).toBe("army");
    room.submitArmy(blackSlot, defaultArmy("black"), undefined, now);
    expect(room.phase).toBe("playing");
    const reveals = sent.filter((s) => s.msg.type === "army_reveal");
    expect(reveals).toHaveLength(2);
    const snaps = snapshots(sent);
    expect(snaps.length).toBeGreaterThanOrEqual(1);
    const last = snaps[snaps.length - 1]!;
    expect(last.state.status).toBe("ongoing");
    expect(last.state.turn).toBe("white");
    expect(last.state.pieces).toHaveLength(24);
    expect(last.clock.white).toBeGreaterThan(0);
  });

  it("ход валидируется движком: нелегальный отклоняется, легальный применяется", async () => {
    const { room, whiteSlot, blackSlot } = await startDuo();
    const now = Date.now();
    room.submitArmy(whiteSlot, defaultArmy("white"), undefined, now);
    room.submitArmy(blackSlot, defaultArmy("black"), undefined, now);

    const notTurn = room.move(blackSlot, { from: "e7", to: "e5", seq: 1 }, now);
    expect(notTurn.ok).toBe(false);
    if (!notTurn.ok) expect(notTurn.code).toBe("NOT_YOUR_TURN");

    const empty = room.move(whiteSlot, { from: "h5", to: "h6", seq: 1 }, now);
    expect(empty.ok).toBe(false);
    if (!empty.ok) expect(empty.code).toBe("INVALID_MOVE");

    const enemy = room.move(whiteSlot, { from: "e8", to: "e7", seq: 1 }, now);
    expect(enemy.ok).toBe(false);
    if (!enemy.ok) expect(enemy.code).toBe("INVALID_MOVE");

    const legal = listMoves(room.state!);
    const first = legal[0]!;
    const piece = room.state!.pieces.find((p) => p.id === first.pieceId)!;
    const illegal = room.move(whiteSlot, { from: piece.square, to: "h8", seq: 1 }, now);
    expect(illegal.ok).toBe(false);
    if (!illegal.ok) expect(illegal.code).toBe("ILLEGAL_MOVE");

    const okMove = room.move(whiteSlot, { from: piece.square, to: first.to, seq: 1 }, now);
    expect(okMove.ok).toBe(true);
    expect(room.state!.totalHalfmoves).toBe(1);
    expect(room.state!.turn).toBe("black");
  });

  it("идемпотентность: повторный seq игнорируется (двойной тап)", async () => {
    const { room, whiteSlot, blackSlot, sent } = await startDuo();
    const now = Date.now();
    room.submitArmy(whiteSlot, defaultArmy("white"), undefined, now);
    room.submitArmy(blackSlot, defaultArmy("black"), undefined, now);
    const legal = listMoves(room.state!);
    const first = legal[0]!;
    const piece = room.state!.pieces.find((p) => p.id === first.pieceId)!;
    const from = piece.square;

    const first1 = room.move(whiteSlot, { from, to: first.to, seq: 7 }, now);
    expect(first1.ok).toBe(true);
    const halfmovesAfterFirst = room.state!.totalHalfmoves;
    const snapsAfterFirst = snapshots(sent).length;

    const dup = room.move(whiteSlot, { from, to: first.to, seq: 7 }, now);
    expect(dup.ok).toBe(true);
    if (dup.ok) expect(dup.duplicate).toBe(true);
    expect(room.state!.totalHalfmoves).toBe(halfmovesAfterFirst);
    expect(snapshots(sent).length).toBe(snapsAfterFirst);

    const stale = room.move(whiteSlot, { from, to: first.to, seq: 3 }, now);
    expect(stale.ok).toBe(true);
    if (stale.ok) expect(stale.duplicate).toBe(true);
  });

  it("сдача завершает партию и сообщает реплей в персистентность", async () => {
    const { room, whiteSlot, blackSlot, transport, sent } = await startDuo();
    const now = Date.now();
    room.submitArmy(whiteSlot, defaultArmy("white"), undefined, now);
    room.submitArmy(blackSlot, defaultArmy("black"), undefined, now);
    const res = room.resign(whiteSlot, now);
    expect(res.ok).toBe(true);
    expect(room.phase).toBe("over");
    const over = sent.filter((s) => s.msg.type === "game_over");
    expect(over).toHaveLength(2);
    expect(over[0]!.msg).toMatchObject({ type: "game_over", reason: "resignation", winner: "black" });
    expect(transport.finished).toHaveLength(1);
    expect(transport.finished[0]!.result).toBe("black");
    expect(transport.finished[0]!.reason).toBe("resignation");
  });

  it("ничья по соглашению", async () => {
    const { room, whiteSlot, blackSlot, sent } = await startDuo();
    const now = Date.now();
    room.submitArmy(whiteSlot, defaultArmy("white"), undefined, now);
    room.submitArmy(blackSlot, defaultArmy("black"), undefined, now);
    expect(room.drawOffer(whiteSlot).ok).toBe(true);
    const offers = sent.filter((s) => s.msg.type === "draw_offer");
    expect(offers).toHaveLength(1);
    expect(room.drawAccept(blackSlot, now).ok).toBe(true);
    expect(room.state?.status).toBe("draw_agreement");
    const over = sent.filter((s) => s.msg.type === "game_over");
    expect(over[over.length - 1]!.msg).toMatchObject({
      type: "game_over",
      reason: "draw_agreement",
      winner: null,
    });
  });

  it("таймер армии: без отправки берётся пресет «Классика»", async () => {
    const { room, sent } = await startDuo({ armyPhaseMs: 30 });
    expect(room.phase).toBe("army");
    await room.tick(Date.now() + 1000);
    expect(room.phase).toBe("playing");
    expect(room.state?.pieces).toHaveLength(24);
    expect(sent.some((s) => s.msg.type === "army_reveal")).toBe(true);
  });

  it("room_ready содержит код, ссылку и токен", async () => {
    const { room, whiteSlot } = await startDuo();
    const msg = roomReadyMsg(room, whiteSlot, 60_000);
    expect(msg.type).toBe("room_ready");
    expect(msg.code).toMatch(/^\d{6}$/);
    expect(msg.link).toBe(`arsenal://join?code=${room.id}`);
    expect(msg.webLink).toBe(`https://arsenal.app/join/${room.id}`);
    expect(msg.token.length).toBeGreaterThan(10);
    expect(msg.color).toBe("white");
    expect(msg.armyPhaseMs).toBe(60_000);
  });

  it("реванш после завершения: новая партия в той же комнате", async () => {
    const { room, whiteSlot, blackSlot, sent } = await startDuo();
    const now = Date.now();
    room.submitArmy(whiteSlot, defaultArmy("white"), undefined, now);
    room.submitArmy(blackSlot, defaultArmy("black"), undefined, now);
    room.resign(whiteSlot, now);
    expect(room.phase).toBe("over");
    const revealsBefore = sent.filter((s) => s.msg.type === "army_reveal").length;
    room.rematchRequest(whiteSlot, now);
    room.rematchRequest(blackSlot, now);
    expect(room.phase).toBe("playing");
    expect(room.state).not.toBeNull();
    expect(room.state!.status).toBe("ongoing");
    expect(room.state!.totalHalfmoves).toBe(0);
    expect(room.state!.turn).toBe("white");
    const revealsAfter = sent.filter((s) => s.msg.type === "army_reveal").length;
    expect(revealsAfter).toBe(revealsBefore + 2);
    expect(room.seq).toBeGreaterThanOrEqual(0);
  });

  it("сериализация и восстановление Room (гибернация DO)", async () => {
    const { cfg, sent, transport, room, whiteSlot, blackSlot } = await startDuo();
    const now = Date.now();
    room.submitArmy(whiteSlot, defaultArmy("white"), undefined, now);
    room.submitArmy(blackSlot, defaultArmy("black"), undefined, now);
    const legal = listMoves(room.state!)[0]!;
    const piece = room.state!.pieces.find((p) => p.id === legal.pieceId)!;
    room.move(whiteSlot, { from: piece.square, to: legal.to, seq: 1 }, now);

    const snapshot = room.serialize();
    const restored = Room.restore(snapshot, cfg, transport);
    expect(restored.seq).toBe(room.seq);
    expect(restored.state?.totalHalfmoves).toBe(1);
    expect(restored.slots.white?.lastSeq).toBe(1);
    expect(restored.clock?.view()).toEqual(room.clock?.view());
    expect(sent.length).toBeGreaterThan(0);
  });
});
