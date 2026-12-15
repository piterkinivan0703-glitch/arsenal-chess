import { DurableObject } from "cloudflare:workers";
import type { Color } from "@arsenal/rules-engine";
import {
  clampWeightLimit,
  normalizeTimeControl,
  parseEnv,
  type WorkerConfig,
} from "../config";
import { D1Store } from "../d1";
import type { Env } from "../env";
import { anonPlayerId } from "../playerId";
import {
  parseClientMessageJson,
  type ClientMessage,
  type LeaderboardMsg,
  type ServerMessage,
} from "../protocol";

interface RoomBinding {
  roomId: string;
  color: Color;
}

interface AttachmentState {
  binding: RoomBinding | null;
  playerId: string | null;
}

function defaultName(color: Color): string {
  return color === "white" ? "Игрок 1" : "Игрок 2";
}

/** Тип сообщения для логов; битый JSON не должен бросать исключение. */
function safeMessageType(raw: string): string {
  try {
    const parsed = JSON.parse(raw) as { type?: unknown };
    return typeof parsed?.type === "string" ? parsed.type.slice(0, 40) : "(no type)";
  } catch {
    return "(bad json)";
  }
}

/**
 * Диагностический лог SessionDO.
 *
 * В ПРОДЕ включён всегда — `wrangler tail` обязан показывать факт
 * подключения, каждое сообщение и код закрытия, иначе баг не поймать.
 *
 * В ТЕСТАХ выключен: в vitest-pool-workers синхронная запись в stdout из
 * воркера ломает транспорт Miniflare — интеграционные тесты с сокетами
 * падают по таймауту (проверено: 4–5 падений из 12 с логами, 12/12 без).
 * Признак тестового окружения — `TEST_MIGRATIONS`, который прокидывает
 * только `vitest.config.ts`.
 *
 * Явные значения: `WS_DEBUG=0` — выключить даже в проде,
 * `WS_DEBUG=1` — включить даже в тестах.
 */
function doDebugEnabled(env: unknown): boolean {
  const raw = (env as { WS_DEBUG?: string; TEST_MIGRATIONS?: unknown } | undefined)?.WS_DEBUG;
  if (raw === "0" || raw === "false") return false;
  if (raw === "1" || raw === "true") return true;
  const isTestEnv = Boolean((env as { TEST_MIGRATIONS?: unknown } | undefined)?.TEST_MIGRATIONS);
  return !isTestEnv;
}

function randomCode(): string {
  const arr = new Uint32Array(1);
  crypto.getRandomValues(arr);
  return String(100_000 + (arr[0]! % 900_000));
}

/**
 * SessionDO: один инстанс на клиентское WebSocket-соединение (/ws).
 *
 * - Терминирует WebSocket через Hibernation API (ctx.acceptWebSocket + webSocketMessage),
 *   чтобы не расходовать GB-s в idle.
 * - Маршрутизирует сообщения клиента в RoomDO, MatchmakingQueueDO (casual/rated) и D1Store.
 * - Получает асинхронные доставки от RoomDO и MatchmakingQueueDO через deliverBatch / attachAndDeliver.
 */
export class SessionDO extends DurableObject<Env> {
  private cfg: WorkerConfig;
  private store: D1Store;
  private binding: RoomBinding | null = null;
  private playerId: string | null = null;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.cfg = parseEnv(env);
    this.store = new D1Store(env.DB);
    void this.ctx.blockConcurrencyWhile(async () => {
      const savedBinding = await this.ctx.storage.get<RoomBinding | null>("binding");
      const savedPlayerId = await this.ctx.storage.get<string | null>("playerId");
      this.binding = savedBinding ?? null;
      this.playerId = savedPlayerId ?? null;
    });
  }

  private sessionId(): string {
    return this.ctx.id.toString();
  }

  private async setBinding(binding: RoomBinding | null): Promise<void> {
    this.binding = binding;
    if (binding) {
      await this.ctx.storage.put("binding", binding);
    } else {
      await this.ctx.storage.delete("binding");
    }
    this.syncAttachments();
  }

  private async setPlayerId(playerId: string | null): Promise<void> {
    this.playerId = playerId;
    if (playerId) {
      await this.ctx.storage.put("playerId", playerId);
    } else {
      await this.ctx.storage.delete("playerId");
    }
    this.syncAttachments();
  }

  private syncAttachments(): void {
    const att: AttachmentState = { binding: this.binding, playerId: this.playerId };
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.serializeAttachment(att);
      } catch {
        // ignore
      }
    }
  }

  private sendRawToSockets(payloads: string[]): void {
    for (const ws of this.ctx.getWebSockets()) {
      for (const p of payloads) {
        try {
          ws.send(p);
        } catch {
          // ignore
        }
      }
    }
  }

  private sendMsg(ws: WebSocket, msg: ServerMessage): void {
    try {
      ws.send(JSON.stringify(msg));
    } catch {
      // ignore
    }
  }

  private sendError(ws: WebSocket, code: string, message: string): void {
    this.sendMsg(ws, { type: "error", code, message });
  }

  // ——————————————————————————————
  // RPC для RoomDO и MatchmakingQueueDO
  // ——————————————————————————————

  async deliverBatch(payloads: string[]): Promise<void> {
    if (payloads.length === 0) return;
    this.sendRawToSockets(payloads);
  }

  async attachAndDeliver(
    roomId: string,
    color: Color,
    payloads: string[],
  ): Promise<void> {
    await this.setBinding({ roomId, color });
    this.sendRawToSockets(payloads);
  }

  async closeConnection(): Promise<void> {
    await this.setBinding(null);
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.close(1000, "closed");
      } catch {
        // ignore
      }
    }
  }

  // ——————————————————————————————
  // WebSocket Upgrade + Hibernation handlers
  // ——————————————————————————————

  override async fetch(request: Request): Promise<Response> {
    if (doDebugEnabled(this.env)) console.log(`[SessionDO] fetch:enter ${this.sessionId()}`);
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
      if (doDebugEnabled(this.env)) console.log(`[SessionDO] fetch:no-upgrade ${this.sessionId()}`);
      return new Response("Expected WebSocket", { status: 426 });
    }

    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];

    if (doDebugEnabled(this.env)) console.log(`[SessionDO] fetch:before-accept ${this.sessionId()}`);
    /*
     * Hibernation API: именно `ctx.acceptWebSocket` переводит сокет под
     * управление DO. После него НЕ ДОЛЖНО быть ни одного await до return —
     * любой await даёт изоляту шанс быть выгруженным/упасть, и браузер
     * увидит 101 с мгновенным закрытием и нулём кадров.
     */
    this.ctx.acceptWebSocket(server);
    if (doDebugEnabled(this.env)) console.log(`[SessionDO] fetch:accepted ${this.sessionId()}`);

    /*
     * `serializeAttachment` синхронный, но тоже между accept и return.
     * Держим его здесь осознанно: без attachment после пробуждения из
     * hibernation сообщения не знали бы binding/playerId.
     */
    server.serializeAttachment({ binding: this.binding, playerId: this.playerId });

    /*
     * Keep-alive: `waitUntil` удерживает изолят живым, пока промис не
     * разрешится, и гарантирует, что ответ 101 «уйдёт» уже после того, как
     * DO зафиксировал сокет. Без этого на проде встречается патология,
     * когда изолят выгружается сразу после 101 (нет активной работы) и
     * сокет закрывается кодом 1006 до первого кадра.
     */
    this.ctx.waitUntil(Promise.resolve());

    if (doDebugEnabled(this.env)) console.log(`[SessionDO] fetch:return-101 ${this.sessionId()}`);
    const response = new Response(null, { status: 101, webSocket: client });

    /*
     * Досыл сезона — ПОСЛЕ формирования Response и после return-лога.
     * Через `ctx.waitUntil`, а не `blockConcurrencyWhile`: исключение из
     * `blockConcurrencyWhile` на проде считается фатальной ошибкой изолята.
     * Ошибку D1 только логируем — соединение живёт независимо.
     */
    this.ctx.waitUntil(
      this.store
        .ensureSeason(this.cfg.seasonAutoRollover)
        .then((season) => {
          if (doDebugEnabled(this.env)) console.log(`[SessionDO] season_state:send ${this.sessionId()}`);
          this.sendMsg(server, {
            type: "season_state",
            season: { ...season },
            reward: null,
          });
        })
        .catch((error: unknown) => {
          if (doDebugEnabled(this.env)) {
            console.error(
              `[SessionDO] season_state:failed ${this.sessionId()}: ${error instanceof Error ? (error.message ?? String(error)) : String(error)}`,
            );
          }
        }),
    );

    return response;
  }

  override async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    const raw = typeof message === "string" ? message : new TextDecoder().decode(message);
    const type = safeMessageType(raw);
    /*
     * Логируем КАЖДОЕ сообщение, включая ping: строка `message ... type=ping`
     * в tail — доказательство, что кадры от клиента доходят до DO.
     * В тестах выключено (см. doDebugEnabled: логи ломают Miniflare).
     */
    if (doDebugEnabled(this.env)) console.log(`[SessionDO] message ${this.sessionId()} type=${type}`);
    /*
     * Ни одно сообщение клиента не должно ронять сокет. Исключение из
     * webSocketMessage закрывает соединение (1006/1011), поэтому все
     * ошибки (D1, DO, парсинг) логируем и отвечаем клиенту `error`.
     */
    try {
      await this.dispatchMessage(ws, raw, type);
    } catch (error) {
      console.error(
        `[SessionDO] message failed type=${type}: ${error instanceof Error ? error.stack ?? error.message : String(error)}`,
      );
      this.sendError(ws, "INTERNAL", "Внутренняя ошибка сервера.");
    }
  }

  private async dispatchMessage(ws: WebSocket, raw: string, type: string): Promise<void> {
    const att = ws.deserializeAttachment() as AttachmentState | null;
    if (!this.binding && att?.binding) this.binding = att.binding;
    if (!this.playerId && att?.playerId) this.playerId = att.playerId;

    const parsed = parseClientMessageJson(raw);
    if (!parsed.ok) {
      this.sendError(ws, parsed.code, parsed.message);
      return;
    }

    const msg = parsed.msg;
    switch (msg.type) {
      case "ping":
        this.sendMsg(ws, { type: "pong", t: Date.now() });
        return;

      case "reconnect":
        await this.handleReconnect(ws, msg);
        return;

      case "room_create":
        await this.handleRoomCreate(ws, msg);
        return;

      case "room_join":
        await this.handleRoomJoin(ws, msg);
        return;

      case "queue_join":
        await this.handleQueueJoin(ws, msg);
        return;

      case "rated_queue_join":
        await this.handleRatedQueueJoin(ws, msg);
        return;

      case "queue_cancel":
        await this.handleQueueCancel(ws);
        return;

      case "profile_request":
      case "rating_history_request": {
        const profile = await this.store.getProfileMsg(
          msg.playerId,
          this.cfg.seasonAutoRollover,
        );
        this.sendMsg(ws, profile);
        return;
      }

      case "leaderboard_request": {
        const lb = await this.buildLeaderboardMsg(msg.seasonId, this.playerId);
        this.sendMsg(ws, lb);
        return;
      }

      case "cosmetics_sync": {
        // The wire parser intentionally strips unknown fields. Validate the optional
        // extensions in normalizeAccount while leaving protocol.ts unchanged.
        const extensions = JSON.parse(raw) as Record<string, unknown>;
        const account = await this.store.syncCosmetics(msg.playerId, {
          ...msg,
          pendingPurchases: Array.isArray(extensions.pendingPurchases) ? extensions.pendingPurchases.slice(0, 64) : undefined,
          pendingBonuses: Array.isArray(extensions.pendingBonuses) ? extensions.pendingBonuses.slice(0, 64) : undefined,
        });
        const requestId = typeof extensions.cosmeticsRequestId === "string" && /^[A-Za-z0-9_-]{1,80}$/.test(extensions.cosmeticsRequestId) ? extensions.cosmeticsRequestId : undefined;
        this.sendMsg(ws, { type: "cosmetics", ...account, ...(requestId ? {cosmeticsRequestId: requestId} : {}) });
        return;
      }

      case "account_delete": {
        await Promise.all([
          this.store.deletePlayerData(msg.playerId),
          this.cancelBothQueues(false),
        ]);
        if (this.playerId === msg.playerId) await this.setPlayerId(null);
        this.sendMsg(ws, { type: "account_deleted", playerId: msg.playerId });
        return;
      }

      default:
        await this.handleGameMessage(ws, msg);
    }
  }

  override async webSocketClose(
    ws: WebSocket,
    code: number,
    reason: string,
    wasClean: boolean,
  ): Promise<void> {
    /*
     * Ключевая диагностика с прода: именно здесь видно ФАКТИЧЕСКИЙ код
     * закрытия (1000 штатно, 1006 аварийно, 1011 ошибка воркера).
     * `wrangler tail` покажет эту строку.
     */
    if (doDebugEnabled(this.env)) {
      console.log(
        `[SessionDO] close ${this.sessionId()} code=${code} reason="${reason}" clean=${wasClean}`,
      );
    }
    await this.cancelBothQueues(false);
    if (this.binding) {
      try {
        const roomStub = this.env.ROOM_DO.get(this.env.ROOM_DO.idFromName(this.binding.roomId));
        await roomStub.disconnectPlayer(this.sessionId(), this.binding.color);
      } catch {
        // ignore
      }
      await this.setBinding(null);
    }
  }

  override async webSocketError(ws: WebSocket, error: unknown): Promise<void> {
    if (doDebugEnabled(this.env)) {
      console.error(
        `[SessionDO] socket error ${this.sessionId()}: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`,
      );
    }
    try {
      await this.webSocketClose(ws, 1011, "socket error", false);
    } catch (closeError) {
      console.error(`[SessionDO] cleanup after error failed: ${String(closeError)}`);
    }
  }

  // ——————————————————————————————
  // Обработчики команд
  // ——————————————————————————————

  private async cancelBothQueues(notify: boolean): Promise<string[]> {
    const casualStub = this.env.MATCHMAKING_DO.get(this.env.MATCHMAKING_DO.idFromName("casual"));
    const ratedStub = this.env.MATCHMAKING_DO.get(this.env.MATCHMAKING_DO.idFromName("rated"));
    const [m1, m2] = await Promise.all([
      casualStub.cancel(this.sessionId(), "casual", notify).catch(() => [] as string[]),
      ratedStub.cancel(this.sessionId(), "rated", notify).catch(() => [] as string[]),
    ]);
    return [...m1, ...m2];
  }

  /**
   * Жива ли комната, к которой привязана сессия.
   *
   * Если DO комнаты уже закрыт (игрок вышел, TTL истёк, комната распалась),
   * привязка — мусор. Держать её нельзя: любая попытка создать новую комнату
   * упиралась бы в ALREADY_IN_ROOM, и игрок навсегда застревал.
   */
  private async bindingIsAlive(): Promise<boolean> {
    if (!this.binding) return false;
    try {
      const stub = this.env.ROOM_DO.get(this.env.ROOM_DO.idFromName(this.binding.roomId));
      // Комната доступна для новой игры → прежняя закрыта → привязка мертва.
      return !(await stub.isAvailable());
    } catch {
      // DO комнаты недоступен — считаем привязку мёртвой, чистим.
      return false;
    }
  }

  /** Сбрасывает привязку, если комната больше не существует. */
  private async releaseStaleBinding(): Promise<void> {
    if (!this.binding) return;
    if (await this.bindingIsAlive()) return;
    console.log(`[SessionDO] stale binding released ${this.sessionId()}`);
    await this.setBinding(null);
  }

  private async handleRoomCreate(
    ws: WebSocket,
    msg: Extract<ClientMessage, { type: "room_create" }>,
  ): Promise<void> {
    // Мёртвую привязку отпускаем сами, а не показываем «вы уже в комнате».
    await this.releaseStaleBinding();
    if (this.binding) {
      this.sendError(ws, "ALREADY_IN_ROOM", "Вы уже находитесь в комнате.");
      return;
    }
    await this.cancelBothQueues(false);

    const timeControl = normalizeTimeControl(msg.timeControl);
    const limit = clampWeightLimit(msg.limit, this.cfg.defaultWeightLimit);
    const side = msg.side;
    const name = msg.nickname ?? defaultName(side ?? "white");

    for (let attempt = 0; attempt < 50; attempt++) {
      const code = randomCode();
      const stub = this.env.ROOM_DO.get(this.env.ROOM_DO.idFromName(code));
      const res = await stub.createRoom({
        code,
        mode: "casual",
        side,
        timeControl,
        limit,
        creator: { name, socketId: this.sessionId() },
        army: msg.army,
        armyLimit: msg.limit,
      });
      if (!res.ok) {
        if (res.code === "CODE_TAKEN") continue;
        this.sendError(ws, res.code, res.message);
        return;
      }
      await this.setBinding({ roomId: code, color: res.color });
      this.sendRawToSockets(res.messages);
      return;
    }
    this.sendError(ws, "INTERNAL", "Не удалось выделить код комнаты, попробуйте ещё раз.");
  }

  private async handleRoomJoin(
    ws: WebSocket,
    msg: Extract<ClientMessage, { type: "room_join" }>,
  ): Promise<void> {
    await this.releaseStaleBinding();
    if (this.binding) {
      this.sendError(ws, "ALREADY_IN_ROOM", "Вы уже находитесь в комнате.");
      return;
    }
    await this.cancelBothQueues(false);

    const stub = this.env.ROOM_DO.get(this.env.ROOM_DO.idFromName(msg.code));
    const res = await stub.joinRoom({
      socketId: this.sessionId(),
      name: msg.nickname ?? "Игрок",
      hasNickname: Boolean(msg.nickname),
      side: msg.side,
      army: msg.army,
      armyLimit: msg.limit,
    });
    if (!res.ok) {
      this.sendError(ws, res.code, res.message);
      return;
    }
    await this.setBinding({ roomId: res.roomId, color: res.color });
    this.sendRawToSockets(res.messages);
  }

  private async handleReconnect(
    ws: WebSocket,
    msg: Extract<ClientMessage, { type: "reconnect" }>,
  ): Promise<void> {
    /*
     * Реконнект в ту же комнату, к которой уже привязаны, — штатный сценарий
     * (перезагрузка вкладки). Мешает только привязка к ДРУГОЙ комнате, а
     * мёртвую привязку надо просто отпустить, иначе игрок застревает.
     */
    await this.releaseStaleBinding();
    if (this.binding && this.binding.roomId !== msg.roomId) {
      this.sendError(ws, "ALREADY_IN_ROOM", "Соединение уже привязано к комнате.");
      return;
    }
    const stub = this.env.ROOM_DO.get(this.env.ROOM_DO.idFromName(msg.roomId));
    const res = await stub.reconnectPlayer(this.sessionId(), msg.token);
    if (!res.ok) {
      this.sendError(ws, res.code, res.message);
      return;
    }
    await this.setBinding({ roomId: msg.roomId, color: res.color });
    this.sendRawToSockets(res.messages);
  }

  private async handleQueueJoin(
    ws: WebSocket,
    msg: Extract<ClientMessage, { type: "queue_join" }>,
  ): Promise<void> {
    if (this.binding) {
      this.sendError(ws, "ALREADY_IN_ROOM", "Вы уже находитесь в комнате.");
      return;
    }
    const timeControl = normalizeTimeControl(msg.timeControl);
    const limit = clampWeightLimit(msg.limit, this.cfg.defaultWeightLimit);
    const casualStub = this.env.MATCHMAKING_DO.get(this.env.MATCHMAKING_DO.idFromName("casual"));
    const res = await casualStub.joinCasual(this.sessionId(), {
      timeControl,
      limit,
      name: msg.nickname ?? defaultName("white"),
    });
    if (res.binding) await this.setBinding(res.binding);
    this.sendRawToSockets(res.messages);
  }

  private async handleRatedQueueJoin(
    ws: WebSocket,
    msg: Extract<ClientMessage, { type: "rated_queue_join" }>,
  ): Promise<void> {
    if (this.binding) {
      this.sendError(ws, "ALREADY_IN_ROOM", "Вы уже находитесь в комнате.");
      return;
    }
    const nickname = msg.nickname ?? defaultName("white");
    const playerId = msg.playerId ?? anonPlayerId(nickname);
    await this.setPlayerId(playerId);

    const [profile, season] = await Promise.all([
      this.store.ensureProfile(playerId, nickname),
      this.store.ensureSeason(this.cfg.seasonAutoRollover),
    ]);
    const casualStub = this.env.MATCHMAKING_DO.get(this.env.MATCHMAKING_DO.idFromName("casual"));
    await casualStub.cancel(this.sessionId(), "casual", false).catch(() => {});

    const ratedStub = this.env.MATCHMAKING_DO.get(this.env.MATCHMAKING_DO.idFromName("rated"));
    const res = await ratedStub.joinRated(this.sessionId(), {
      playerId,
      name: nickname,
      rating: profile.rating,
      ratingDeviation: profile.ratingDeviation,
      seasonId: season.id,
    });
    if (res.binding) await this.setBinding(res.binding);
    this.sendRawToSockets(res.messages);
  }

  private async handleQueueCancel(_ws: WebSocket): Promise<void> {
    const msgs = await this.cancelBothQueues(true);
    this.sendRawToSockets(msgs);
  }

  private async handleGameMessage(ws: WebSocket, msg: ClientMessage): Promise<void> {
    if (!this.binding) {
      this.sendError(ws, "NO_ROOM", "Сначала создайте комнату или войдите по коду.");
      return;
    }
    const stub = this.env.ROOM_DO.get(this.env.ROOM_DO.idFromName(this.binding.roomId));
    const res = await stub.handleGameAction(this.sessionId(), this.binding.color, msg);
    if (res.error?.code === "ROOM_NOT_FOUND") {
      await this.setBinding(null);
    }
    this.sendRawToSockets(res.callerMessages);
  }

  private async buildLeaderboardMsg(
    seasonId: string | undefined,
    playerId: string | null,
  ): Promise<LeaderboardMsg> {
    const { season, top } = await this.store.getLeaderboard(
      seasonId,
      100,
      this.cfg.seasonAutoRollover,
    );
    const [me, friends] = playerId
      ? await Promise.all([
          this.store.getLeaderboardRowForPlayer(playerId),
          this.store.getFriendsFromRecentGames(playerId),
        ])
      : [null, []];

    return {
      type: "leaderboard",
      season: { id: season.id, name: season.name, endDate: season.endDate },
      top,
      friends,
      me,
      meRank: me?.rank ?? null,
    };
  }
}
