import { DurableObject } from "cloudflare:workers";
import type { BotLevel } from "@arsenal/bot";
import type { ArmyUnit, Color } from "@arsenal/rules-engine";
import { parseEnv, type TimeControl, type WorkerConfig } from "../config";
import { D1Store, type FinishedGameInfo } from "../d1";
import type { Env } from "../env";
import {
  parseClientMessageJson,
  type ClientMessage,
  type ServerMessage,
} from "../protocol";
import {
  Room,
  roomReadyMsg,
  type RatingViewData,
  type RoomSlot,
  type RoomTransport,
  type SerializedRoom,
} from "../room";
import { issueToken } from "../tokens";

interface OutboxItem {
  color: Color;
  payload: string;
}

export interface RoomActionResult {
  /** Сообщения, адресованные вызывающему SessionDO (доставляются синхронно по возврату RPC). */
  callerMessages: string[];
  error?: { code: string; message: string };
}

export class RoomDO extends DurableObject<Env> {
  private room: Room | null = null;
  private closedAt: number | null = null;
  private outbox: OutboxItem[] = [];
  private cfg: WorkerConfig;
  private store: D1Store;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.cfg = parseEnv(env);
    this.store = new D1Store(env.DB);
    void this.ctx.blockConcurrencyWhile(async () => {
      const saved = await this.ctx.storage.get<SerializedRoom>("room");
      const closedAt = await this.ctx.storage.get<number>("closedAt");
      this.closedAt = closedAt ?? null;
      if (saved && !saved.closed) {
        this.room = Room.restore(saved, this.cfg, this.makeTransport());
      }
    });
  }

  private makeTransport(): RoomTransport {
    return {
      sendToSlot: (_roomId, color, msg) => {
        this.outbox.push({ color, payload: JSON.stringify(msg) });
      },
      broadcastRoom: (_roomId, msg) => {
        const payload = JSON.stringify(msg);
        this.outbox.push({ color: "white", payload });
        this.outbox.push({ color: "black", payload });
      },
      onRoomClosed: () => {
        this.closedAt = Date.now();
        this.ctx.waitUntil(
          Promise.all([
            this.ctx.storage.delete("room"),
            this.ctx.storage.put("closedAt", this.closedAt),
            this.ctx.storage.deleteAlarm(),
          ]).catch(() => {}),
        );
      },
      onGameOver: (info: FinishedGameInfo) => {
        this.ctx.waitUntil(this.store.recordCasualGame(info).catch(() => {}));
      },
      onRatedGame: async (input) => {
        const { outcome, persist } = await this.store.computeAndQueueRatedGame(
          input,
          this.cfg.seasonAutoRollover,
        );
        this.ctx.waitUntil(persist().catch(() => {}));
        return outcome;
      },
      onRatedPenalty: (playerId, durationMs) => {
        const queueId = this.env.MATCHMAKING_DO.idFromName("rated");
        const stub = this.env.MATCHMAKING_DO.get(queueId);
        this.ctx.waitUntil(stub.applyPenalty(playerId, durationMs).catch(() => {}));
      },
      closeSocket: (socketId) => {
        if (socketId.startsWith("direct:")) {
          const tag = socketId.slice("direct:".length);
          for (const ws of this.ctx.getWebSockets(tag)) {
            try {
              ws.close(1000, "reconnected");
            } catch {
              // ignore
            }
          }
          return;
        }
        try {
          const stub = this.env.SESSION_DO.get(this.env.SESSION_DO.idFromString(socketId));
          this.ctx.waitUntil(stub.closeConnection().catch(() => {}));
        } catch {
          // ignore invalid id
        }
      },
    };
  }

  private async persistAndSchedule(now: number): Promise<void> {
    if (!this.room || this.room.closed) {
      await this.ctx.storage.delete("room");
      await this.ctx.storage.deleteAlarm();
      return;
    }
    await this.ctx.storage.put("room", this.room.serialize());
    const next = this.room.nextAlarmAt(now);
    if (next !== null) {
      await this.ctx.storage.setAlarm(Math.max(Date.now() + 1, next));
    } else {
      await this.ctx.storage.deleteAlarm();
    }
  }

  /**
   * Отправляет накопленный outbox: прямым WS в RoomDO и удалённым SessionDO.
   * Сообщения, предназначенные `callerSessionId`, возвращаются вызывающему RPC,
   * чтобы избежать обратной петли RPC и сохранить строгий порядок доставки.
   */
  private async flushOutbox(callerSessionId?: string): Promise<string[]> {
    const items = this.outbox.splice(0, this.outbox.length);
    const callerMessages: string[] = [];
    const byColor: Record<Color, string[]> = { white: [], black: [] };

    for (const item of items) {
      byColor[item.color].push(item.payload);
    }

    const deliveries: Promise<unknown>[] = [];
    for (const color of ["white", "black"] as const) {
      const payloads = byColor[color];
      if (payloads.length === 0) continue;

      // 1) Прямые hibernatable WebSockets, подключённые к этому RoomDO
      for (const ws of this.ctx.getWebSockets(color)) {
        for (const p of payloads) {
          try {
            ws.send(p);
          } catch {
            // ignore
          }
        }
      }

      // 2) Подключения через SessionDO
      const slot = this.room?.slots[color];
      if (slot?.socketId && !slot.socketId.startsWith("direct:")) {
        if (callerSessionId && slot.socketId === callerSessionId) {
          callerMessages.push(...payloads);
        } else {
          try {
            const stub = this.env.SESSION_DO.get(
              this.env.SESSION_DO.idFromString(slot.socketId),
            );
            deliveries.push(stub.deliverBatch(payloads).catch(() => {}));
          } catch {
            // ignore
          }
        }
      }
    }

    if (deliveries.length > 0) {
      await Promise.all(deliveries);
    }
    return callerMessages;
  }

  private async ensurePendingFinish(): Promise<void> {
    if (this.room) {
      await this.room.waitForPendingFinish();
      // Если был назначен штраф, дождёмся его отправки до рассылки/возврата game_over
      if (
        this.room.mode === "rated" &&
        this.room.searchPenaltyMs > 0 &&
        this.room.searchPenaltyColor &&
        this.room.lastRatedOutcome &&
        this.room.lastRatedOutcome[this.room.searchPenaltyColor].update.delta < 0
      ) {
        const pid = this.room.slots[this.room.searchPenaltyColor]?.playerId;
        if (pid) {
          const queueId = this.env.MATCHMAKING_DO.idFromName("rated");
          const stub = this.env.MATCHMAKING_DO.get(queueId);
          await stub.applyPenalty(pid, this.room.searchPenaltyMs).catch(() => {});
        }
      }
    }
  }

  // ——————————————————————————————
  // RPC-методы для SessionDO и MatchmakingQueueDO
  // ——————————————————————————————

  async isAvailable(now = Date.now()): Promise<boolean> {
    if (this.room && !this.room.closed) return false;
    if (this.closedAt !== null && now - this.closedAt < this.cfg.roomTtlMs) return false;
    return true;
  }

  async createRoom(opts: {
    code: string;
    mode?: "casual" | "rated";
    side?: Color;
    timeControl: TimeControl;
    limit: number;
    creator: {
      name: string;
      socketId: string;
      playerId?: string | null;
      ratingView?: RatingViewData | null;
    };
    army?: ArmyUnit[];
    armyLimit?: number;
  }): Promise<{ ok: true; color: Color; token: string; messages: string[] } | { ok: false; code: string; message: string }> {
    const now = Date.now();
    if (!(await this.isAvailable(now))) {
      return { ok: false, code: "CODE_TAKEN", message: "Код комнаты уже занят." };
    }
    this.closedAt = null;
    const room = new Room(opts.code, this.cfg, this.makeTransport());
    room.mode = opts.mode ?? "casual";
    room.configure({ timeControl: opts.timeControl, limit: opts.limit });
    const color: Color = opts.side === "black" ? "black" : "white";
    const token = await issueToken(this.cfg.jwtSecret, opts.code, color, now);
    const slot = room.addPlayer(color, {
      name: opts.creator.name,
      socketId: opts.creator.socketId,
      token,
      playerId: opts.creator.playerId ?? null,
      ratingView: opts.creator.ratingView ?? null,
    });
    this.room = room;
    await this.ctx.storage.delete("closedAt");

    const ready = JSON.stringify(roomReadyMsg(room, slot, this.cfg.armyPhaseMs));
    const messages = [ready];

    if (opts.army) {
      const res = room.submitArmy(slot, opts.army, opts.armyLimit, now);
      if (!res.ok) {
        messages.push(JSON.stringify({ type: "error", code: res.code, message: res.message }));
      }
    }

    const extra = await this.flushOutbox(opts.creator.socketId);
    messages.push(...extra);
    await this.persistAndSchedule(now);
    return { ok: true, color, token, messages };
  }

  async joinRoom(opts: {
    socketId: string;
    name: string;
    hasNickname?: boolean;
    side?: Color;
    playerId?: string | null;
    ratingView?: RatingViewData | null;
    army?: ArmyUnit[];
    armyLimit?: number;
  }): Promise<
    | { ok: true; roomId: string; color: Color; token: string; messages: string[] }
    | { ok: false; code: string; message: string }
  > {
    const now = Date.now();
    const room = this.room;
    if (!room || room.closed) {
      return {
        ok: false,
        code: "ROOM_NOT_FOUND",
        message: "Комната не найдена или уже закрыта.",
      };
    }
    if (room.phase === "over") {
      return { ok: false, code: "ROOM_OVER", message: "Партия в этой комнате уже завершена." };
    }
    const whiteFree = !room.slots.white;
    const blackFree = !room.slots.black;
    let color: Color | null = null;
    if (opts.side === "white" && whiteFree) color = "white";
    else if (opts.side === "black" && blackFree) color = "black";
    else if (whiteFree) color = "white";
    else if (blackFree) color = "black";
    if (!color) {
      return { ok: false, code: "ROOM_FULL", message: "В комнате уже играют два игрока." };
    }

    const token = await issueToken(this.cfg.jwtSecret, room.id, color, now);
    const displayName =
      opts.hasNickname === false
        ? color === "white"
          ? "Игрок 1"
          : "Игрок 2"
        : opts.name;

    const slot = room.addPlayer(color, {
      name: displayName,
      socketId: opts.socketId,
      token,
      playerId: opts.playerId ?? null,
      ratingView: opts.ratingView ?? null,
    });

    /*
     * ПОРЯДОК КРИТИЧЕН: сначала переносим комнату в фазу армий, и только
     * потом формируем `room_ready`.
     *
     * Раньше `roomReadyMsg()` вызывался первым и фиксировал `phase: room.phase`
     * в момент, когда комната ещё была в "waiting". Вошедший по коду получал
     * room_ready с phase="waiting" и навсегда оставался на экране «Ожидаем
     * второго игрока», хотя создатель уже видел выбор армии. `startArmyPhase`
     * заодно рассылает `room_update` с phase="army" — его получает создатель.
     */
    if (room.phase === "waiting") {
      room.startArmyPhase(now);
    }

    const messages: string[] = [
      JSON.stringify(roomReadyMsg(room, slot, this.cfg.armyPhaseMs)),
    ];

    if (opts.army) {
      const res = room.submitArmy(slot, opts.army, opts.armyLimit, now);
      if (!res.ok) {
        messages.push(JSON.stringify({ type: "error", code: res.code, message: res.message }));
      }
    }

    const extra = await this.flushOutbox(opts.socketId);
    messages.push(...extra);
    await this.persistAndSchedule(now);
    return { ok: true, roomId: room.id, color, token, messages };
  }

  /** Создание и одновременный старт сматченной комнаты (casual или rated). */
  async createMatchedRoom(opts: {
    code: string;
    mode: "casual" | "rated";
    timeControl: TimeControl;
    limit: number;
    white: {
      name: string;
      socketId: string;
      playerId?: string | null;
      ratingView?: RatingViewData | null;
    };
    black: {
      name: string;
      socketId: string;
      playerId?: string | null;
      ratingView?: RatingViewData | null;
    };
  }): Promise<{
    ok: true;
    whiteMessages: string[];
    blackMessages: string[];
  } | { ok: false; code: string; message: string }> {
    const now = Date.now();
    if (!(await this.isAvailable(now))) {
      return { ok: false, code: "CODE_TAKEN", message: "Код комнаты уже занят." };
    }
    this.closedAt = null;
    await this.ctx.storage.delete("closedAt");

    const room = new Room(opts.code, this.cfg, this.makeTransport());
    room.mode = opts.mode;
    room.configure({ timeControl: opts.timeControl, limit: opts.limit });

    const whiteToken = await issueToken(this.cfg.jwtSecret, opts.code, "white", now);
    const blackToken = await issueToken(this.cfg.jwtSecret, opts.code, "black", now);

    const whiteSlot = room.addPlayer("white", {
      name: opts.white.name,
      socketId: opts.white.socketId,
      token: whiteToken,
      playerId: opts.white.playerId ?? null,
      ratingView: opts.white.ratingView ?? null,
    });
    const blackSlot = room.addPlayer("black", {
      name: opts.black.name,
      socketId: opts.black.socketId,
      token: blackToken,
      playerId: opts.black.playerId ?? null,
      ratingView: opts.black.ratingView ?? null,
    });

    this.room = room;

    const whiteMessages: string[] = [
      JSON.stringify(roomReadyMsg(room, whiteSlot, this.cfg.armyPhaseMs)),
    ];
    const blackMessages: string[] = [
      JSON.stringify(roomReadyMsg(room, blackSlot, this.cfg.armyPhaseMs)),
    ];

    if (opts.mode === "rated") {
      room.startArmyPhase(now);
      room.beginRatedGame(now);
    } else {
      room.startArmyPhase(now);
    }

    const items = this.outbox.splice(0, this.outbox.length);
    for (const item of items) {
      if (item.color === "white") whiteMessages.push(item.payload);
      else blackMessages.push(item.payload);
    }

    await this.persistAndSchedule(now);
    return { ok: true, whiteMessages, blackMessages };
  }

  /** Создание комнаты «человек + бот» по таймауту очереди. */
  async createBotRoom(opts: {
    code: string;
    mode: "casual" | "rated";
    timeControl: TimeControl;
    limit: number;
    botLevel: BotLevel;
    botName: string;
    human: {
      name: string;
      socketId: string;
      playerId?: string | null;
      ratingView?: RatingViewData | null;
    };
  }): Promise<{ ok: true; messages: string[] } | { ok: false; code: string; message: string }> {
    const now = Date.now();
    if (!(await this.isAvailable(now))) {
      return { ok: false, code: "CODE_TAKEN", message: "Код комнаты уже занят." };
    }
    this.closedAt = null;
    await this.ctx.storage.delete("closedAt");

    const room = new Room(opts.code, this.cfg, this.makeTransport());
    room.mode = opts.mode;
    room.configure({ timeControl: opts.timeControl, limit: opts.limit });

    const token = await issueToken(this.cfg.jwtSecret, opts.code, "white", now);
    const slot = room.addPlayer("white", {
      name: opts.human.name,
      socketId: opts.human.socketId,
      token,
      playerId: opts.human.playerId ?? null,
      ratingView: opts.human.ratingView ?? null,
    });
    room.addBot("black", opts.botName, opts.botLevel);
    this.room = room;

    const messages: string[] = [
      JSON.stringify(roomReadyMsg(room, slot, this.cfg.armyPhaseMs)),
    ];

    room.startArmyPhase(now);
    if (opts.mode === "rated") {
      room.beginRatedGame(now);
    }

    const items = this.outbox.splice(0, this.outbox.length);
    for (const item of items) {
      if (item.color === "white") messages.push(item.payload);
    }

    await this.persistAndSchedule(now);
    return { ok: true, messages };
  }

  async handleGameAction(
    sessionId: string,
    color: Color,
    msg: ClientMessage,
  ): Promise<RoomActionResult> {
    const now = Date.now();
    const room = this.room;
    if (!room || room.closed) {
      return {
        callerMessages: [
          JSON.stringify({ type: "error", code: "ROOM_NOT_FOUND", message: "Комната закрыта." }),
        ],
        error: { code: "ROOM_NOT_FOUND", message: "Комната закрыта." },
      };
    }
    const slot = room.slots[color];
    if (!slot || slot.bot || slot.socketId !== sessionId) {
      return {
        callerMessages: [
          JSON.stringify({
            type: "error",
            code: "NOT_AUTHORIZED",
            message: "Соединение не привязано к игроку.",
          }),
        ],
      };
    }

    if (msg.type === "game_exit") {
      if (room.phase !== "playing" || !slot.connected) {
        return {callerMessages: [JSON.stringify({type:"error", code:"GAME_NOT_ONGOING", message:"Партия не идёт."})]};
      }
      room.disconnect(slot, now);
      // Keep the transport for the countdown and final result while the player is absent.
      slot.socketId = sessionId;
      const callerMessages = await this.flushOutbox(sessionId);
      callerMessages.push(JSON.stringify({type:"return_wait", deadline:slot.graceDeadline}));
      await this.persistAndSchedule(now);
      return {callerMessages};
    }
    if (msg.type === "game_return") {
      const res = await room.reconnect(sessionId, slot.token, now);
      if (!res.ok) return {callerMessages:[JSON.stringify({type:"error",code:res.code,message:res.message})]};
      const callerMessages = [JSON.stringify(res.msg), ...await this.flushOutbox(sessionId)];
      await this.persistAndSchedule(now);
      return {callerMessages};
    }
    this.applySlotMessage(room, slot, msg, now);
    await this.ensurePendingFinish();
    const callerMessages = await this.flushOutbox(sessionId);
    await this.persistAndSchedule(now);
    return { callerMessages };
  }

  private applySlotMessage(room: Room, slot: RoomSlot, msg: ClientMessage, now: number): void {
    const sendErr = (code: string, message: string) => {
      this.outbox.push({
        color: slot.color,
        payload: JSON.stringify({ type: "error", code, message }),
      });
    };

    switch (msg.type) {
      case "army_unready": {
        const res = room.unsubmitArmy(slot);
        if (!res.ok) sendErr(res.code,res.message);
        return;
      }
      case "army_submit": {
        const res = room.submitArmy(slot, msg.army, msg.limit, now);
        if (!res.ok) sendErr(res.code, res.message);
        return;
      }
      case "turn_commit": {
        const res = room.commitSelfCasts(slot, msg.seq, now);
        if (!res.ok) sendErr(res.code, res.message);
        return;
      }
      case "move": {
        const res = room.move(slot, msg, now);
        if (!res.ok) sendErr(res.code, res.message);
        return;
      }
      case "ability": {
        const res = room.ability(slot, msg);
        if (!res.ok) sendErr(res.code, res.message);
        return;
      }
      case "ability_cancel": {
        const res = room.cancelAbility(slot, msg.index);
        if (!res.ok) sendErr(res.code, res.message);
        return;
      }
      case "state_request": {
        /*
         * Дозапрос состояния: экран партии монтируется уже после стартового
         * `state_snapshot`, поэтому без него первый снимок терялся.
         */
        room.sendStateTo(slot);
        return;
      }
      case "resign": {
        const res = room.resign(slot, now);
        if (!res.ok) sendErr(res.code, res.message);
        return;
      }
      case "draw_offer": {
        const res = room.drawOffer(slot);
        if (!res.ok) sendErr(res.code, res.message);
        return;
      }
      case "draw_accept": {
        const res = room.drawAccept(slot, now);
        if (!res.ok) sendErr(res.code, res.message);
        return;
      }
      case "draw_decline": {
        const res = room.drawDecline(slot);
        if (!res.ok) sendErr(res.code, res.message);
        return;
      }
      case "rematch_request": {
        const res = room.rematchRequest(slot, now);
        if (!res.ok) sendErr(res.code, res.message);
        return;
      }
      default:
        sendErr(
          "UNSUPPORTED_IN_ROOM",
          `Сообщение «${msg.type}» здесь не поддерживается.`,
        );
    }
  }

  async reconnectPlayer(
    sessionId: string,
    token: string,
  ): Promise<
    | { ok: true; color: Color; messages: string[] }
    | { ok: false; code: string; message: string }
  > {
    const now = Date.now();
    const room = this.room;
    if (!room || room.closed) {
      return {
        ok: false,
        code: "ROOM_NOT_FOUND",
        message: "Комната не найдена или уже закрыта.",
      };
    }
    const res = await room.reconnect(sessionId, token, now);
    if (!res.ok) return res;

    if (res.staleSocketId && !res.staleSocketId.startsWith("direct:")) {
      try {
        const staleStub = this.env.SESSION_DO.get(
          this.env.SESSION_DO.idFromString(res.staleSocketId),
        );
        await staleStub.closeConnection().catch(() => {});
      } catch {
        // ignore
      }
    }

    const messages: string[] = [JSON.stringify(res.msg)];
    const extra = await this.flushOutbox(sessionId);
    messages.push(...extra);
    await this.persistAndSchedule(now);
    return { ok: true, color: res.color, messages };
  }

  async disconnectPlayer(sessionId: string, color: Color): Promise<void> {
    const now = Date.now();
    const room = this.room;
    if (!room || room.closed) return;
    const slot = room.slots[color];
    if (!slot || slot.socketId !== sessionId) return;

    /*
     * До начала партии «сокет закрылся» — это выход из лобби, а не временный
     * обрыв: реконнектиться некуда. Раньше здесь безоговорочно вызывался
     * `room.disconnect()`, который лишь ставил грейс-дедлайн, и оставшийся
     * игрок бесконечно видел «Ожидаем второго игрока».
     *
     * Это точка входа ВАЖНЕЕ `webSocketClose`: при игре через SessionDO
     * (основной путь клиента) именно этот метод вызывается на закрытие
     * сессии, поэтому логику выхода держим здесь.
     */
    if (room.phase !== "playing" && room.phase !== "reveal") {
      console.log(`[RoomDO] player left before start ${room.id} color=${color}`);
      room.leaveBeforeStart(slot, now);
      await this.flushOutbox();
      await this.persistAndSchedule(now);
      return;
    }

    room.disconnect(slot, now);
    await this.flushOutbox();
    await this.persistAndSchedule(now);
  }

  // ——————————————————————————————
  // Durable Object Alarm (часы, таймаут армии, грейс, бот, TTL)
  // ——————————————————————————————

  override async alarm(): Promise<void> {
    const now = Date.now();
    const room = this.room;
    if (!room || room.closed) return;
    await room.tick(now);
    await this.ensurePendingFinish();
    await this.flushOutbox();
    await this.persistAndSchedule(now);
  }

  // ——————————————————————————————
  // WebSocket Hibernation API (прямое подключение к RoomDO при необходимости)
  // ——————————————————————————————

  override async fetch(request: Request): Promise<Response> {
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
      return new Response("Expected WebSocket", { status: 426 });
    }
    const url = new URL(request.url);
    const colorParam = url.searchParams.get("color");
    const color: Color = colorParam === "black" ? "black" : "white";
    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];
    this.ctx.acceptWebSocket(server, [color]);
    server.serializeAttachment({ color, socketId: `direct:${color}` });
    return new Response(null, { status: 101, webSocket: client });
  }

  override async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    const raw = typeof message === "string" ? message : new TextDecoder().decode(message);
    const parsed = parseClientMessageJson(raw);
    if (!parsed.ok) {
      ws.send(JSON.stringify({ type: "error", code: parsed.code, message: parsed.message }));
      return;
    }
    const msg = parsed.msg;
    if (msg.type === "ping") {
      ws.send(JSON.stringify({ type: "pong", t: Date.now() }));
      return;
    }
    const att = ws.deserializeAttachment() as { color?: Color; socketId?: string } | null;
    const color = att?.color ?? "white";
    const socketId = att?.socketId ?? `direct:${color}`;

    if (msg.type === "reconnect") {
      const res = await this.reconnectPlayer(socketId, msg.token);
      if (!res.ok) {
        ws.send(JSON.stringify({ type: "error", code: res.code, message: res.message }));
        return;
      }
      ws.serializeAttachment({ color: res.color, socketId: `direct:${res.color}` });
      for (const m of res.messages) ws.send(m);
      return;
    }

    const res = await this.handleGameAction(socketId, color, msg);
    for (const m of res.callerMessages) ws.send(m);
  }

  override async webSocketClose(
    ws: WebSocket,
    code?: number,
    reason?: string,
  ): Promise<void> {
    const att = ws.deserializeAttachment() as { color?: Color; socketId?: string } | null;
    if (att?.color && att.socketId) {
      const now = Date.now();
      const room = this.room;
      const slot = room && !room.closed ? room.slots[att.color] : null;

      /*
       * До начала партии закрытие сокета — это выход из лобби, а не
       * временный обрыв: реконнектиться некуда. Раньше здесь безоговорочно
       * вызывался `disconnectPlayer`, который лишь ставил грейс-дедлайн —
       * и оставшийся игрок бесконечно видел «Ожидаем второго игрока»,
       * потому что события `player_left` вообще не существовало.
       */
      if (room && slot && slot.socketId === att.socketId && room.phase !== "playing" && room.phase !== "reveal") {
        console.log(`[RoomDO] player left before start ${room.id} color=${att.color}`);
        room.leaveBeforeStart(slot, now);
        await this.flushOutbox();
        await this.persistAndSchedule(now);
        return;
      }
      console.log(
        `[RoomDO] socket closed ${this.room?.id ?? "?"} color=${att.color} code=${code ?? "?"} reason=${reason ?? ""}`,
      );
      await this.disconnectPlayer(att.socketId, att.color);
    }
  }

  override async webSocketError(ws: WebSocket): Promise<void> {
    await this.webSocketClose(ws);
  }
}
