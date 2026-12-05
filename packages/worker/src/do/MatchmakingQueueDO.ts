import { DurableObject } from "cloudflare:workers";
import { BOT_LEVELS } from "@arsenal/bot";
import type { BotLevel } from "@arsenal/bot";
import { parseEnv, type TimeControl, type WorkerConfig } from "../config";
import { D1Store } from "../d1";
import type { Env } from "../env";
import { Matchmaker, fallbackBotLevel, type QueuedPlayer } from "../matchmaking";
import type { ServerMessage } from "../protocol";
import {
  RATED_BOT_LEVEL,
  RATED_TIME_CONTROL,
  RATED_WEIGHT_LIMIT,
  RatedQueue,
  type RatedQueueEntry,
  type RatedQueueParams,
} from "../ratingQueue";

type QueueKind = "casual" | "rated";

interface StoredQueueState {
  kind: QueueKind;
  casualQueues?: Array<[string, QueuedPlayer[]]>;
  ratedState?: { entries: RatedQueueEntry[]; penalties: Array<[string, number]> };
}

function randomCode(): string {
  const arr = new Uint32Array(1);
  crypto.getRandomValues(arr);
  return String(100_000 + (arr[0]! % 900_000));
}

/**
 * MatchmakingQueueDO: два отдельных инстанса ("casual" и "rated").
 *
 * - Casual: пары по (timeControl), таймаут matchTimeoutMs (45 с) -> бот.
 * - Rated: единая среда (5+3, вес 36), окно ±200 -> ±400 -> ±600, приоритет RD,
 *   таймаут ratedMatchTimeoutMs (45 с) -> бот master, штраф 2 мин.
 */
export class MatchmakingQueueDO extends DurableObject<Env> {
  private cfg: WorkerConfig;
  private store: D1Store;
  private kind: QueueKind = "casual";
  private matchmaker: Matchmaker;
  private ratedQueue: RatedQueue;

  // События создания комнат накапливаются синхронно внутри join/tick и
  // выполняются асинхронно (выделение RoomDO + доставка в SessionDO).
  private pendingCasualMatches: Array<{ a: QueuedPlayer; b: QueuedPlayer }> = [];
  private pendingCasualBots: Array<{ entry: QueuedPlayer; botLevel: BotLevel }> = [];
  private pendingRatedMatches: Array<{ a: RatedQueueEntry; b: RatedQueueEntry }> = [];
  private pendingRatedBots: Array<{ entry: RatedQueueEntry; botLevel: BotLevel }> = [];
  private notifications: Array<{ connId: string; msg: ServerMessage }> = [];

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.cfg = parseEnv(env);
    this.store = new D1Store(env.DB);

    this.matchmaker = new Matchmaker(this.cfg, {
      now: () => Date.now(),
      notify: (connId, msg) => {
        this.notifications.push({ connId, msg });
      },
      createMatchedRoom: (a, b) => {
        this.pendingCasualMatches.push({ a, b });
        return "pending";
      },
      createBotRoom: (entry) => {
        const botLevel = fallbackBotLevel(entry.timeControl);
        this.pendingCasualBots.push({ entry, botLevel });
        return { code: "pending", botLevel };
      },
    });

    this.ratedQueue = new RatedQueue({
      now: () => Date.now(),
      matchTimeoutMs: this.cfg.ratedMatchTimeoutMs,
      notify: (connId, msg) => {
        this.notifications.push({ connId, msg });
      },
      createRatedRoom: (a, b) => {
        this.pendingRatedMatches.push({ a, b });
        return "pending";
      },
      createRatedBotRoom: (entry) => {
        this.pendingRatedBots.push({ entry, botLevel: RATED_BOT_LEVEL });
        return { code: "pending", botLevel: RATED_BOT_LEVEL };
      },
    });

    void this.ctx.blockConcurrencyWhile(async () => {
      const saved = await this.ctx.storage.get<StoredQueueState>("state");
      if (saved) {
        this.kind = saved.kind;
        if (saved.casualQueues) this.matchmaker.restore(saved.casualQueues);
        if (saved.ratedState) this.ratedQueue.restore(saved.ratedState);
      }
    });
  }

  private async allocateCode(): Promise<string> {
    for (let attempt = 0; attempt < 50; attempt++) {
      const code = randomCode();
      const stub = this.env.ROOM_DO.get(this.env.ROOM_DO.idFromName(code));
      if (await stub.isAvailable(Date.now())) return code;
    }
    throw new Error("Не удалось выделить код комнаты.");
  }

  private async persistAndSchedule(): Promise<void> {
    const state: StoredQueueState = {
      kind: this.kind,
      casualQueues: this.matchmaker.serialize(),
      ratedState: this.ratedQueue.serialize(),
    };
    await this.ctx.storage.put("state", state);

    const next =
      this.kind === "casual" ? this.matchmaker.nextAlarmAt() : this.ratedQueue.nextAlarmAt();
    if (next !== null) {
      await this.ctx.storage.setAlarm(Math.max(Date.now() + 1, next));
    } else {
      await this.ctx.storage.deleteAlarm();
    }
  }

  private async flushEffects(callerSessionId?: string): Promise<string[]> {
    const callerMessages: string[] = [];
    const bySession = new Map<string, string[]>();
    const bindings = new Map<string, { roomId: string; color: "white" | "black" }>();

    const queueMsg = (connId: string, payload: string) => {
      if (callerSessionId && connId === callerSessionId) {
        callerMessages.push(payload);
      } else {
        const list = bySession.get(connId) ?? [];
        list.push(payload);
        bySession.set(connId, list);
      }
    };

    // Разбираем отложенные матчи и сопоставляем им реальный 6-значный код комнаты.
    const matchedCodes = new Map<string, string>(); // key connId -> real room code

    for (const m of this.pendingCasualMatches.splice(0)) {
      const code = await this.allocateCode();
      const stub = this.env.ROOM_DO.get(this.env.ROOM_DO.idFromName(code));
      const res = await stub.createMatchedRoom({
        code,
        mode: "casual",
        timeControl: m.a.timeControl,
        limit: m.a.limit,
        white: { name: m.a.name, socketId: m.a.connId },
        black: { name: m.b.name, socketId: m.b.connId },
      });
      if (res.ok) {
        matchedCodes.set(m.a.connId, code);
        matchedCodes.set(m.b.connId, code);
        bindings.set(m.a.connId, { roomId: code, color: "white" });
        bindings.set(m.b.connId, { roomId: code, color: "black" });
      }
    }

    for (const b of this.pendingCasualBots.splice(0)) {
      const code = await this.allocateCode();
      const stub = this.env.ROOM_DO.get(this.env.ROOM_DO.idFromName(code));
      const res = await stub.createBotRoom({
        code,
        mode: "casual",
        timeControl: b.entry.timeControl,
        limit: b.entry.limit,
        botLevel: b.botLevel,
        botName: `Бот · ${BOT_LEVELS[b.botLevel].name}`,
        human: { name: b.entry.name, socketId: b.entry.connId },
      });
      if (res.ok) {
        matchedCodes.set(b.entry.connId, code);
        bindings.set(b.entry.connId, { roomId: code, color: "white" });
      }
    }

    const extraRatedPayloads = new Map<string, string[]>();

    for (const m of this.pendingRatedMatches.splice(0)) {
      const code = await this.allocateCode();
      const stub = this.env.ROOM_DO.get(this.env.ROOM_DO.idFromName(code));
      const [pA, pB] = await Promise.all([
        this.store.ensureProfile(m.a.playerId, m.a.name),
        this.store.ensureProfile(m.b.playerId, m.b.name),
      ]);
      const res = await stub.createMatchedRoom({
        code,
        mode: "rated",
        timeControl: { ...RATED_TIME_CONTROL },
        limit: RATED_WEIGHT_LIMIT,
        white: {
          name: m.a.name,
          socketId: m.a.connId,
          playerId: m.a.playerId,
          ratingView: {
            rating: pA.rating,
            ratingDeviation: pA.ratingDeviation,
            league: pA.league,
            ratedGamesCount: pA.ratedGamesCount,
          },
        },
        black: {
          name: m.b.name,
          socketId: m.b.connId,
          playerId: m.b.playerId,
          ratingView: {
            rating: pB.rating,
            ratingDeviation: pB.ratingDeviation,
            league: pB.league,
            ratedGamesCount: pB.ratedGamesCount,
          },
        },
      });
      if (res.ok) {
        matchedCodes.set(m.a.connId, code);
        matchedCodes.set(m.b.connId, code);
        bindings.set(m.a.connId, { roomId: code, color: "white" });
        bindings.set(m.b.connId, { roomId: code, color: "black" });
        extraRatedPayloads.set(m.a.connId, res.whiteMessages);
        extraRatedPayloads.set(m.b.connId, res.blackMessages);
      }
    }

    for (const b of this.pendingRatedBots.splice(0)) {
      const code = await this.allocateCode();
      const stub = this.env.ROOM_DO.get(this.env.ROOM_DO.idFromName(code));
      const p = await this.store.ensureProfile(b.entry.playerId, b.entry.name);
      const res = await stub.createBotRoom({
        code,
        mode: "rated",
        timeControl: { ...RATED_TIME_CONTROL },
        limit: RATED_WEIGHT_LIMIT,
        botLevel: RATED_BOT_LEVEL,
        botName: `Бот · ${BOT_LEVELS[RATED_BOT_LEVEL].name} (калибровка)`,
        human: {
          name: b.entry.name,
          socketId: b.entry.connId,
          playerId: b.entry.playerId,
          ratingView: {
            rating: p.rating,
            ratingDeviation: p.ratingDeviation,
            league: p.league,
            ratedGamesCount: p.ratedGamesCount,
          },
        },
      });
      if (res.ok) {
        matchedCodes.set(b.entry.connId, code);
        bindings.set(b.entry.connId, { roomId: code, color: "white" });
        extraRatedPayloads.set(b.entry.connId, res.messages);
      }
    }

    // Примечание: в casual createMatchedRoom/createBotRoom возвращает room_ready и т.п.
    // Доставим сначала queue_update (с реальным code!), затем room_ready / snapshot!
    const roomPayloadsByConn = new Map<string, string[]>();
    // Для casual соберём room_ready из RoomDO нельзя забывать — проще доставить их прямо из RoomDO?
    // Подождите: в RoomDO.createMatchedRoom мы вернули whiteMessages/blackMessages,
    // но для casual мы их не сохранили выше! Сохраним их для casual тоже:
    void roomPayloadsByConn;

    // Исправим: для casual тоже сохраняем whiteMessages/blackMessages/messages!
    return await this.deliverNotificationsAndBindings(
      callerSessionId,
      matchedCodes,
      bindings,
      extraRatedPayloads,
      callerMessages,
      bySession,
      queueMsg,
    );
  }

  private async deliverNotificationsAndBindings(
    callerSessionId: string | undefined,
    matchedCodes: Map<string, string>,
    bindings: Map<string, { roomId: string; color: "white" | "black" }>,
    extraRoomPayloads: Map<string, string[]>,
    callerMessages: string[],
    bySession: Map<string, string[]>,
    queueMsg: (connId: string, payload: string) => void,
  ): Promise<string[]> {
    const rawNotifs = this.notifications.splice(0);
    for (const n of rawNotifs) {
      let msg = n.msg;
      if (msg.type === "queue_update" && (msg.status === "matched" || msg.status === "bot_game")) {
        const realCode = matchedCodes.get(n.connId);
        if (realCode) msg = { ...msg, code: realCode };
      }
      queueMsg(n.connId, JSON.stringify(msg));
    }

    // После queue_update добавляем room_ready / army_reveal / state_snapshot / clock_sync
    for (const [connId, payloads] of extraRoomPayloads) {
      for (const p of payloads) queueMsg(connId, p);
    }

    const tasks: Promise<unknown>[] = [];
    for (const [connId, payloads] of bySession) {
      const bind = bindings.get(connId);
      try {
        const stub = this.env.SESSION_DO.get(this.env.SESSION_DO.idFromString(connId));
        if (bind) {
          tasks.push(stub.attachAndDeliver(bind.roomId, bind.color, payloads).catch(() => {}));
        } else {
          tasks.push(stub.deliverBatch(payloads).catch(() => {}));
        }
      } catch {
        // ignore
      }
    }

    if (tasks.length > 0) await Promise.all(tasks);

    // Если сам вызывающий SessionDO получил bind, ему нужно знать об этом в return!
    // В RPC-методах joinCasual / joinRated мы возвращаем { messages, binding }!
    void callerSessionId;
    return callerMessages;
  }

  /**
   * Вспомогательный метод: создаёт комнату и сохраняет room_ready/snapshot
   * для всех участников, чтобы порядок был строго [queue_update, room_ready, ...].
   */
  private async resolvePendingRooms(
    callerSessionId?: string,
  ): Promise<{
    callerMessages: string[];
    callerBinding: { roomId: string; color: "white" | "black" } | null;
  }> {
    const matchedCodes = new Map<string, string>();
    const bindings = new Map<string, { roomId: string; color: "white" | "black" }>();
    const extraRoomPayloads = new Map<string, string[]>();

    for (const m of this.pendingCasualMatches.splice(0)) {
      const code = await this.allocateCode();
      const stub = this.env.ROOM_DO.get(this.env.ROOM_DO.idFromName(code));
      const res = await stub.createMatchedRoom({
        code,
        mode: "casual",
        timeControl: m.a.timeControl,
        limit: m.a.limit,
        white: { name: m.a.name, socketId: m.a.connId },
        black: { name: m.b.name, socketId: m.b.connId },
      });
      if (res.ok) {
        matchedCodes.set(m.a.connId, code);
        matchedCodes.set(m.b.connId, code);
        bindings.set(m.a.connId, { roomId: code, color: "white" });
        bindings.set(m.b.connId, { roomId: code, color: "black" });
        extraRoomPayloads.set(m.a.connId, res.whiteMessages);
        extraRoomPayloads.set(m.b.connId, res.blackMessages);
      }
    }

    for (const b of this.pendingCasualBots.splice(0)) {
      const code = await this.allocateCode();
      const stub = this.env.ROOM_DO.get(this.env.ROOM_DO.idFromName(code));
      const res = await stub.createBotRoom({
        code,
        mode: "casual",
        timeControl: b.entry.timeControl,
        limit: b.entry.limit,
        botLevel: b.botLevel,
        botName: `Бот · ${BOT_LEVELS[b.botLevel].name}`,
        human: { name: b.entry.name, socketId: b.entry.connId },
      });
      if (res.ok) {
        matchedCodes.set(b.entry.connId, code);
        bindings.set(b.entry.connId, { roomId: code, color: "white" });
        extraRoomPayloads.set(b.entry.connId, res.messages);
      }
    }

    for (const m of this.pendingRatedMatches.splice(0)) {
      const code = await this.allocateCode();
      const stub = this.env.ROOM_DO.get(this.env.ROOM_DO.idFromName(code));
      const [pA, pB] = await Promise.all([
        this.store.ensureProfile(m.a.playerId, m.a.name),
        this.store.ensureProfile(m.b.playerId, m.b.name),
      ]);
      const res = await stub.createMatchedRoom({
        code,
        mode: "rated",
        timeControl: { ...RATED_TIME_CONTROL },
        limit: RATED_WEIGHT_LIMIT,
        white: {
          name: m.a.name,
          socketId: m.a.connId,
          playerId: m.a.playerId,
          ratingView: {
            rating: pA.rating,
            ratingDeviation: pA.ratingDeviation,
            league: pA.league,
            ratedGamesCount: pA.ratedGamesCount,
          },
        },
        black: {
          name: m.b.name,
          socketId: m.b.connId,
          playerId: m.b.playerId,
          ratingView: {
            rating: pB.rating,
            ratingDeviation: pB.ratingDeviation,
            league: pB.league,
            ratedGamesCount: pB.ratedGamesCount,
          },
        },
      });
      if (res.ok) {
        matchedCodes.set(m.a.connId, code);
        matchedCodes.set(m.b.connId, code);
        bindings.set(m.a.connId, { roomId: code, color: "white" });
        bindings.set(m.b.connId, { roomId: code, color: "black" });
        extraRoomPayloads.set(m.a.connId, res.whiteMessages);
        extraRoomPayloads.set(m.b.connId, res.blackMessages);
      }
    }

    for (const b of this.pendingRatedBots.splice(0)) {
      const code = await this.allocateCode();
      const stub = this.env.ROOM_DO.get(this.env.ROOM_DO.idFromName(code));
      const p = await this.store.ensureProfile(b.entry.playerId, b.entry.name);
      const res = await stub.createBotRoom({
        code,
        mode: "rated",
        timeControl: { ...RATED_TIME_CONTROL },
        limit: RATED_WEIGHT_LIMIT,
        botLevel: RATED_BOT_LEVEL,
        botName: `Бот · ${BOT_LEVELS[RATED_BOT_LEVEL].name} (калибровка)`,
        human: {
          name: b.entry.name,
          socketId: b.entry.connId,
          playerId: b.entry.playerId,
          ratingView: {
            rating: p.rating,
            ratingDeviation: p.ratingDeviation,
            league: p.league,
            ratedGamesCount: p.ratedGamesCount,
          },
        },
      });
      if (res.ok) {
        matchedCodes.set(b.entry.connId, code);
        bindings.set(b.entry.connId, { roomId: code, color: "white" });
        extraRoomPayloads.set(b.entry.connId, res.messages);
      }
    }

    const callerMessages: string[] = [];
    const bySession = new Map<string, string[]>();
    const pushMsg = (connId: string, payload: string) => {
      if (callerSessionId && connId === callerSessionId) {
        callerMessages.push(payload);
      } else {
        const arr = bySession.get(connId) ?? [];
        arr.push(payload);
        bySession.set(connId, arr);
      }
    };

    for (const n of this.notifications.splice(0)) {
      let msg = n.msg;
      if (msg.type === "queue_update" && (msg.status === "matched" || msg.status === "bot_game")) {
        const realCode = matchedCodes.get(n.connId);
        if (realCode) msg = { ...msg, code: realCode };
      }
      pushMsg(n.connId, JSON.stringify(msg));
    }
    for (const [connId, payloads] of extraRoomPayloads) {
      for (const p of payloads) pushMsg(connId, p);
    }

    const tasks: Promise<unknown>[] = [];
    for (const [connId, payloads] of bySession) {
      const bind = bindings.get(connId);
      try {
        const stub = this.env.SESSION_DO.get(this.env.SESSION_DO.idFromString(connId));
        if (bind) {
          tasks.push(stub.attachAndDeliver(bind.roomId, bind.color, payloads).catch(() => {}));
        } else {
          tasks.push(stub.deliverBatch(payloads).catch(() => {}));
        }
      } catch {
        // ignore
      }
    }
    // Если bind есть у SessionDO без исходящих сообщений (редкий крайний случай)
    for (const [connId, bind] of bindings) {
      if (connId === callerSessionId || bySession.has(connId)) continue;
      try {
        const stub = this.env.SESSION_DO.get(this.env.SESSION_DO.idFromString(connId));
        tasks.push(stub.attachAndDeliver(bind.roomId, bind.color, []).catch(() => {}));
      } catch {
        // ignore
      }
    }

    if (tasks.length > 0) await Promise.all(tasks);

    return {
      callerMessages,
      callerBinding: callerSessionId ? (bindings.get(callerSessionId) ?? null) : null,
    };
  }

  // ——————————————————————————————
  // RPC-методы очереди
  // ——————————————————————————————

  async joinCasual(
    sessionId: string,
    params: { timeControl: TimeControl; limit: number; name: string },
  ): Promise<{
    messages: string[];
    binding: { roomId: string; color: "white" | "black" } | null;
  }> {
    this.kind = "casual";
    this.matchmaker.join(sessionId, { mode: "casual", ...params });
    const { callerMessages, callerBinding } = await this.resolvePendingRooms(sessionId);
    await this.persistAndSchedule();
    return { messages: callerMessages, binding: callerBinding };
  }

  async joinRated(
    sessionId: string,
    params: RatedQueueParams,
  ): Promise<{
    messages: string[];
    binding: { roomId: string; color: "white" | "black" } | null;
  }> {
    this.kind = "rated";
    const result = this.ratedQueue.join(sessionId, params);
    const { callerMessages, callerBinding } = await this.resolvePendingRooms(sessionId);
    if (result.status === "blocked") {
      callerMessages.push(
        JSON.stringify({
          type: "queue_update",
          status: "blocked",
          blockedUntil: result.until,
          message: result.message,
        }),
      );
    }
    await this.persistAndSchedule();
    return { messages: callerMessages, binding: callerBinding };
  }

  async cancel(sessionId: string, kind: QueueKind, notify: boolean): Promise<string[]> {
    this.kind = kind;
    if (kind === "casual") {
      this.matchmaker.removeEntry(sessionId, notify);
    } else {
      this.ratedQueue.remove(sessionId, notify);
    }
    const { callerMessages } = await this.resolvePendingRooms(sessionId);
    await this.persistAndSchedule();
    return callerMessages;
  }

  async applyPenalty(playerId: string, durationMs?: number): Promise<number> {
    this.kind = "rated";
    const until = this.ratedQueue.applyPenalty(playerId, durationMs);
    await this.persistAndSchedule();
    return until;
  }

  override async alarm(): Promise<void> {
    if (this.kind === "casual") {
      this.matchmaker.tick();
    } else {
      this.ratedQueue.tick();
    }
    await this.resolvePendingRooms();
    await this.persistAndSchedule();
  }
}
