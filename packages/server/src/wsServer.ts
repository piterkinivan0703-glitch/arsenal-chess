import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import type { IncomingMessage } from "node:http";
import { WebSocketServer } from "ws";
import type { WebSocket } from "ws";
import { BOT_LEVELS } from "@arsenal/bot";
import type { BotLevel } from "@arsenal/bot";
import type { Color } from "@arsenal/rules-engine";
import {
  clampWeightLimit,
  defaultConfig,
  normalizeTimeControl,
  type ServerConfig,
} from "./config";
import { createPersistence, type Persistence } from "./persistence";
import { parseClientMessageJson } from "./protocol";
import type { ClientMessage, ServerMessage } from "./protocol";
import { RoomManager } from "./roomManager";
import { roomReadyMsg } from "./room";
import { defaultArmy } from "./defaultArmies";
import type { Room, RoomSlot, RoomTransport } from "./room";
import { Matchmaker, fallbackBotLevel } from "./matchmaking";
import type { QueuedPlayer } from "./matchmaking";
import { handleAdminRequest } from "./admin";
import { anonPlayerId } from "./playerId";
import {
  RATED_BOT_LEVEL,
  RATED_MATCH_TIMEOUT_MS,
  RATED_TIME_CONTROL,
  RATED_WEIGHT_LIMIT,
  RatedQueue,
} from "./ratingQueue";
import type { RatedQueueEntry } from "./ratingQueue";
import { RatingService, scoreForColor } from "./ratingService";
import { CosmeticsService } from "./cosmeticsService";

/**
 * WebSocket-сервер «Арсенала»: один процесс, один сервер, комнаты в памяти.
 *
 * - PUT /ws — единственная точка подключения (vite проксирует /ws из dev-сервера).
 * - GET /healthz — healthcheck для деплоя.
 * - Клиент шлёт только намерения; валидация — через @arsenal/rules-engine.
 */

const WS_PATH = "/ws";

interface Conn {
  id: string;
  ws: WebSocket;
  /** Момент последней активности (любое сообщение / pong). */
  alive: number;
  roomCode: string | null;
  color: Color | null;
  dead: boolean;
  /** Этап 5: стабильный рейтинговый id соединения. */
  playerId: string | null;
}

export interface StartedServer {
  url: string;
  port: number;
  manager: RoomManager;
  matchmaker: Matchmaker;
  /** Этап 5: рейтинги, сезоны, история (в памяти + write-behind). */
  ratings: RatingService;
  /** Этап 6: золото, покупки и экипировка (в памяти + write-behind). */
  cosmetics: CosmeticsService;
  ratedQueue: RatedQueue;
  persistence: Persistence;
  close(): Promise<void>;
}

export interface StartOptions {
  /** Переопределения конфигурации (тесты: port 0, короткие таймеры). */
  config?: Partial<ServerConfig>;
  logger?: (line: string) => void;
}

function originAllowed(allowed: string[] | null, origin: string | undefined): boolean {
  if (!allowed) return true;
  if (!origin) return true; // не-браузерные клиенты (тесты, мобильные) без Origin
  return allowed.includes(origin);
}

function defaultName(color: Color): string {
  return color === "white" ? "Янтарь" : "Циан";
}

export async function startServer(opts: StartOptions = {}): Promise<StartedServer> {
  const config: ServerConfig = { ...defaultConfig(), ...opts.config };
  const log = opts.logger ?? (() => {});
  const conns = new Map<string, Conn>();
  const persistence = createPersistence(config, log);

  const isOpen = (ws: WebSocket): boolean => ws.readyState === 1; // WebSocket.OPEN

  const send = (conn: Conn | undefined, msg: ServerMessage): void => {
    if (!conn || conn.dead || !isOpen(conn.ws)) return;
    try {
      conn.ws.send(JSON.stringify(msg));
    } catch {
      // Сокет умер между проверками — игнорируем.
    }
  };

  const sendError = (conn: Conn | undefined, code: string, message: string): void => {
    send(conn, { type: "error", code, message });
  };

  // —————————————————————————————————----------------
  // Транспорт комнат → соединения
  // —————————————————————————————————----------------
  let manager!: RoomManager;

  const transport: RoomTransport = {
    sendToSlot(roomId, color, msg) {
      const room = manager.getRoom(roomId);
      const slot = room?.slots[color];
      const conn = slot?.socketId ? conns.get(slot.socketId) : undefined;
      send(conn, msg);
    },
    broadcastRoom(roomId, msg) {
      transport.sendToSlot(roomId, "white", msg);
      transport.sendToSlot(roomId, "black", msg);
    },
    onRoomClosed(roomId) {
      manager.removeRoom(roomId);
    },
    onGameOver(info) {
      // Fire-and-forget: БД никогда не блокирует игровой цикл.
      persistence.recordGame(info);
    },
    closeSocket(socketId) {
      const conn = conns.get(socketId);
      if (!conn) return;
      conn.dead = true;
      try {
        conn.ws.close();
      } catch {
        // уже закрыт
      }
    },
  };

  // —————————————————————————————————----------------
  // Этап 5: рейтинги (Glicko-2), сезоны, отдельная очередь rated
  // —————————————————————————————————----------------

  const ratings = new RatingService({ now: () => Date.now() });
  const cosmetics = new CosmeticsService();
  cosmetics.onSave = (account) => persistence.saveCosmetics(account);
  ratings.onSeasonChanged = (season) => persistence.saveSeason(season);
  // После сезонного сброса сохраняем рейтинги/награды всех игроков.
  ratings.onSeasonReset = (players, rewards) => {
    const rewardById = new Map(rewards.map((r) => [r.playerId, r]));
    for (const profile of players) {
      const reward = rewardById.get(profile.playerId);
      persistence.savePlayerRating({
        playerId: profile.playerId,
        nickname: profile.nickname,
        rating: profile.rating,
        ratingDeviation: profile.ratingDeviation,
        volatility: profile.volatility,
        ratedGamesCount: profile.ratedGamesCount,
        currentLeague: profile.league,
        seasonId: ratings.currentSeason().id,
        lastRatingPeriod: profile.lastRatingPeriod,
        ...(reward
          ? {
              seasonReward: {
                seasonId: reward.seasonId,
                league: reward.league,
                title: reward.title,
                banner: reward.banner,
                rating: reward.rating,
              },
            }
          : {}),
      });
    }
  };

  manager = new RoomManager(config, transport);
  manager.setRatingLookup((playerId) => {
    const profile = ratings.profile(playerId);
    return {
      rating: profile.rating,
      ratingDeviation: profile.ratingDeviation,
      league: profile.league,
      ratedGamesCount: profile.ratedGamesCount,
    };
  });

  /**
   * Очередь rated (отдельная от casual). Комнаты создаются так же, как в
   * casual, но с mode=rated, едиными часами 5+3 и лимитом веса 36.
   */
  const ratedQueue = new RatedQueue({
    now: () => Date.now(),
    notify(connId, msg) {
      send(conns.get(connId), msg);
    },
    createRatedRoom(a: RatedQueueEntry, b: RatedQueueEntry): string | null {
      const created = manager.createRoom(
        {
          timeControl: { ...RATED_TIME_CONTROL },
          limit: RATED_WEIGHT_LIMIT,
          side: "white",
          mode: "rated",
        },
        { name: a.name, socketId: a.connId, playerId: a.playerId },
      );
      if (!created.ok) {
        sendError(conns.get(b.connId), created.code, created.message);
        return null;
      }
      const { room, slot: whiteSlot } = created.value;
      const joined = manager.joinByCode(room.id, {
        socketId: b.connId,
        name: b.name,
        playerId: b.playerId,
      });
      if (!joined.ok) {
        room.closeRoom();
        sendError(conns.get(b.connId), joined.code, joined.message);
        return null;
      }
      // Рейтинговые комнаты стартуют сразу: армии — пресет, без 60-секундного
      // выбора (единая честная среда; конструктор доступен в casual).
      const white = room.slots.white;
      const black = room.slots.black;
      if (white) white.army = defaultArmy("white");
      if (black) black.army = defaultArmy("black");
      bindConn(conns.get(a.connId), room.id, "white");
      bindConn(conns.get(b.connId), room.id, "black");
      send(conns.get(a.connId), roomReadyMsg(room, whiteSlot, config.armyPhaseMs));
      send(conns.get(b.connId), roomReadyMsg(room, joined.value.slot, config.armyPhaseMs));
      room.startArmyPhase(Date.now());
      room.beginRatedGame(Date.now());
      return room.id;
    },
    createRatedBotRoom(entry: RatedQueueEntry): { code: string; botLevel: BotLevel } | null {
      const created = manager.createRoom(
        {
          timeControl: { ...RATED_TIME_CONTROL },
          limit: RATED_WEIGHT_LIMIT,
          side: "white",
          mode: "rated",
        },
        { name: entry.name, socketId: entry.connId, playerId: entry.playerId },
      );
      if (!created.ok) return null;
      const { room, slot } = created.value;
      room.addBot("black", `Бот · ${BOT_LEVELS[RATED_BOT_LEVEL].name} (калибровка)`, RATED_BOT_LEVEL);
      const white = room.slots.white;
      if (white) white.army = defaultArmy("white");
      bindConn(conns.get(entry.connId), room.id, "white");
      send(conns.get(entry.connId), roomReadyMsg(room, slot, config.armyPhaseMs));
      room.startArmyPhase(Date.now());
      room.beginRatedGame(Date.now());
      return { code: room.id, botLevel: RATED_BOT_LEVEL };
    },
  });

  // Завершённая рейтинговая партия: Glicko-2 → User/RatedGame (write-behind).
  // Вызывается Room.finish() в rated-комнате ДО рассылки game_over.
  transport.onRatedGame = (input) => {
    const outcome = ratings.applyRatedGame(input);
    for (const [color, playerId, nickname] of [
      ["white", input.whiteId, input.names.white],
      ["black", input.blackId, input.names.black],
    ] as const) {
      const profile = ratings.profile(playerId, nickname);
      persistence.savePlayerRating({
        playerId,
        nickname: profile.nickname,
        rating: profile.rating,
        ratingDeviation: profile.ratingDeviation,
        volatility: profile.volatility,
        ratedGamesCount: profile.ratedGamesCount,
        currentLeague: profile.league,
        seasonId: outcome.seasonId,
        lastRatingPeriod: profile.lastRatingPeriod,
      });
      // Штраф поиска за выход из партии сдачей/дисконнектом (2 минуты).
      if (input.reason === "resignation" || input.reason === "disconnect") {
        if (outcome[color].update.delta < 0) ratedQueue.applyPenalty(playerId);
      }
    }
    return outcome;
  };

  // —————————————————————————————————----------------
  // Матчмейкинг: создание спаренных комнат и комнат с ботом
  // —————————————————————————————————----------------

  const bindConn = (conn: Conn | undefined, roomCode: string, color: Color): void => {
    if (!conn) return;
    conn.roomCode = roomCode;
    conn.color = color;
  };

  const matchmaker = new Matchmaker(config, {
    now: () => Date.now(),
    notify(connId, msg) {
      send(conns.get(connId), msg);
    },
    createMatchedRoom(a: QueuedPlayer, b: QueuedPlayer): string | null {
      // Первый в очереди — белыми; второй входит в комнату (запуск фазы армий).
      const created = manager.createRoom(
        { timeControl: a.timeControl, limit: a.limit, side: "white" },
        { name: a.name, socketId: a.connId },
      );
      if (!created.ok) {
        sendError(conns.get(b.connId), created.code, created.message);
        return null;
      }
      const { room, slot: whiteSlot } = created.value;
      const joined = manager.joinByCode(room.id, { socketId: b.connId, name: b.name });
      if (!joined.ok) {
        room.closeRoom();
        sendError(conns.get(b.connId), joined.code, joined.message);
        return null;
      }
      bindConn(conns.get(a.connId), room.id, "white");
      bindConn(conns.get(b.connId), room.id, "black");
      send(conns.get(a.connId), roomReadyMsg(room, whiteSlot, config.armyPhaseMs));
      send(conns.get(b.connId), roomReadyMsg(room, joined.value.slot, config.armyPhaseMs));
      return room.id;
    },
    createBotRoom(entry: QueuedPlayer): { code: string; botLevel: BotLevel } | null {
      const created = manager.createRoom(
        { timeControl: entry.timeControl, limit: entry.limit, side: "white" },
        { name: entry.name, socketId: entry.connId },
      );
      if (!created.ok) return null;
      const { room, slot } = created.value;
      const botLevel = fallbackBotLevel(entry.timeControl);
      room.addBot("black", `Бот · ${BOT_LEVELS[botLevel].name}`, botLevel);
      room.startArmyPhase(Date.now());
      bindConn(conns.get(entry.connId), room.id, "white");
      send(conns.get(entry.connId), roomReadyMsg(room, slot, config.armyPhaseMs));
      return { code: room.id, botLevel };
    },
  });

  // —————————————————————————————————----------------
  // HTTP + WebSocket upgrade
  // —————————————————————————————————----------------

  const http = createServer((req, res) => {
    if (req.url === "/healthz" || req.url === "/") {
      res.writeHead(200, { "content-type": "text/plain; charset=utf-8" });
      res.end("arsenal-server ok");
      return;
    }
    if ((req.url ?? "").startsWith("/admin")) {
      void handleAdminRequest(req, res, {
        adminKey: config.adminKey,
        ratings,
        allowedOrigins: config.allowedOrigins,
        logger: log,
      }).catch((e: unknown) => {
        log(`[admin] ошибка: ${e instanceof Error ? e.message : String(e)}`);
        try {
          res.writeHead(500, { "content-type": "application/json; charset=utf-8" });
          res.end(JSON.stringify({ ok: false, error: "Внутренняя ошибка админки." }));
        } catch {
          // заголовки уже отправлены
        }
      });
      return;
    }
    res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
    res.end("not found");
  });

  const wss = new WebSocketServer({ noServer: true });

  http.on("upgrade", (req: IncomingMessage, socket, head) => {
    if (!originAllowed(config.allowedOrigins, req.headers.origin)) {
      socket.write("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return;
    }
    let pathname = WS_PATH;
    try {
      pathname = new URL(req.url ?? "/", "http://localhost").pathname;
    } catch {
      // повреждённый URL — ниже отклоним
    }
    if (pathname !== WS_PATH) {
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit("connection", ws, req);
    });
  });

  wss.on("connection", (ws: WebSocket) => {
    const conn: Conn = {
      id: randomUUID(),
      ws,
      alive: Date.now(),
      roomCode: null,
      color: null,
      dead: false,
      playerId: null,
    };
    conns.set(conn.id, conn);
    // Плашка сезона в меню: сразу рассказываем клиенту про текущий сезон.
    send(conn, seasonStateMsg());
    ws.on("message", (data: Buffer) => {
      conn.alive = Date.now();
      handleMessage(conn, data.toString("utf8"));
    });
    ws.on("pong", () => {
      conn.alive = Date.now();
    });
    ws.on("close", () => handleClose(conn));
    ws.on("error", () => {
      // ошибки сокета обрабатывает close
    });
  });

  // —————————————————————————————————----------------
  // Маршрутизация сообщений
  // —————————————————————————————————----------------

  function handleMessage(conn: Conn, raw: string): void {
    const parsed = parseClientMessageJson(raw);
    if (!parsed.ok) {
      sendError(conn, parsed.code, parsed.message);
      return;
    }
    const msg = parsed.msg;
    switch (msg.type) {
      case "ping":
        send(conn, { type: "pong", t: Date.now() });
        return;
      case "reconnect":
        handleReconnect(conn, msg);
        return;
      case "room_create":
        handleRoomCreate(conn, msg);
        return;
      case "room_join":
        handleRoomJoin(conn, msg);
        return;
      case "queue_join":
        handleQueueJoin(conn, msg);
        return;
      case "rated_queue_join":
        handleRatedQueueJoin(conn, msg);
        return;
      case "queue_cancel":
        matchmaker.removeEntry(conn.id, true);
        ratedQueue.remove(conn.id, true);
        return;
      case "profile_request":
      case "rating_history_request":
        send(conn, profileMsg(msg.playerId));
        return;
      case "leaderboard_request":
        send(conn, leaderboardMsg(msg.seasonId, conn.playerId ?? null));
        return;
      case "cosmetics_sync": {
        // Офлайн-прогресс + серверная копия: max золота, union покупок.
        const account = cosmetics.sync(msg.playerId, msg);
        send(conn, { type: "cosmetics", ...account });
        return;
      }
      case "account_delete": {
        // Apple/Google: удаляем User и ВСЕ связанные данные.
        cosmetics.remove(msg.playerId);
        ratings.removePlayer(msg.playerId);
        matchmaker.removeEntry(conn.id, false);
        ratedQueue.remove(conn.id, false);
        persistence.deletePlayerData(msg.playerId);
        if (conn.playerId === msg.playerId) conn.playerId = null;
        send(conn, { type: "account_deleted", playerId: msg.playerId });
        return;
      }
      default:
        handleGameMessage(conn, msg);
    }
  }

  function handleRoomCreate(conn: Conn, msg: Extract<ClientMessage, { type: "room_create" }>): void {
    if (conn.roomCode) {
      sendError(conn, "ALREADY_IN_ROOM", "Вы уже находитесь в комнате.");
      return;
    }
    matchmaker.removeEntry(conn.id, false);
    ratedQueue.remove(conn.id, false);
    const timeControl = normalizeTimeControl(msg.timeControl);
    const limit = clampWeightLimit(msg.limit, config.defaultWeightLimit);
    const side = msg.side;
    const created = manager.createRoom(
      { side, timeControl, limit },
      { name: msg.nickname ?? defaultName(side ?? "white"), socketId: conn.id },
    );
    if (!created.ok) {
      sendError(conn, created.code, created.message);
      return;
    }
    const { room, slot } = created.value;
    bindConn(conn, room.id, slot.color);
    send(conn, roomReadyMsg(room, slot, config.armyPhaseMs));
    if (msg.army) {
      const res = room.submitArmy(slot, msg.army, msg.limit, Date.now());
      if (!res.ok) sendError(conn, res.code, res.message);
    }
  }

  function handleRoomJoin(conn: Conn, msg: Extract<ClientMessage, { type: "room_join" }>): void {
    if (conn.roomCode) {
      sendError(conn, "ALREADY_IN_ROOM", "Вы уже находитесь в комнате.");
      return;
    }
    matchmaker.removeEntry(conn.id, false);
    ratedQueue.remove(conn.id, false);
    const joined = manager.joinByCode(msg.code, {
      socketId: conn.id,
      name: msg.nickname ?? "Игрок",
      side: msg.side,
    });
    if (!joined.ok) {
      sendError(conn, joined.code, joined.message);
      return;
    }
    const { room, slot } = joined.value;
    if (!msg.nickname) slot.name = defaultName(slot.color);
    bindConn(conn, room.id, slot.color);
    send(conn, roomReadyMsg(room, slot, config.armyPhaseMs));
    if (msg.army) {
      const res = room.submitArmy(slot, msg.army, msg.limit, Date.now());
      if (!res.ok) sendError(conn, res.code, res.message);
    }
  }

  function handleQueueJoin(conn: Conn, msg: Extract<ClientMessage, { type: "queue_join" }>): void {
    if (conn.roomCode) {
      sendError(conn, "ALREADY_IN_ROOM", "Вы уже находитесь в комнате.");
      return;
    }
    const timeControl = normalizeTimeControl(msg.timeControl);
    const limit = clampWeightLimit(msg.limit, config.defaultWeightLimit);
    matchmaker.join(conn.id, {
      mode: "casual",
      timeControl,
      limit,
      name: msg.nickname ?? defaultName("white"),
    });
  }

  /** Рейтинговая очередь: только сервер задаёт часы/лимит, клиент — идентичность. */
  function handleRatedQueueJoin(
    conn: Conn,
    msg: Extract<ClientMessage, { type: "rated_queue_join" }>,
  ): void {
    if (conn.roomCode) {
      sendError(conn, "ALREADY_IN_ROOM", "Вы уже находитесь в комнате.");
      return;
    }
    const nickname = msg.nickname ?? defaultName("white");
    // ВАЖНО: каждый способ подключения даёт свою («анонимную») идентичность,
    // если клиент не прислал persistent playerId. Иначе все клиенты «без id»
    // оказались бы одним игроком и никогда не спарились бы между собой.
    const playerId = msg.playerId ?? anonPlayerId(nickname);
    conn.playerId = playerId;
    const profile = ratings.profile(playerId, nickname);
    matchmaker.removeEntry(conn.id, false);
    const result = ratedQueue.join(conn.id, {
      playerId,
      name: nickname,
      rating: profile.rating,
      ratingDeviation: profile.ratingDeviation,
      seasonId: ratings.currentSeason().id,
    });
    if (result.status === "blocked") {
      send(conn, {
        type: "queue_update",
        status: "blocked",
        blockedUntil: result.until,
        message: result.message,
      });
    }
  }

  /** Профиль игрока (Profile.tsx): карточка, график, история. */
  function profileMsg(playerId: string): ServerMessage {
    const profile = ratings.profile(playerId);
    const history = ratings.history(playerId, 20);
    const all = ratings.history(playerId, 500);
    const wins = all.filter((h) => h.outcome === "win").length;
    const winrate = all.length > 0 ? wins / all.length : 0;
    // График рейтинга: по точкам «до первой партии» + «после каждой».
    const ratingHistory: Array<[number, number]> = [];
    for (const row of [...all].reverse()) {
      ratingHistory.push([new Date(row.createdAt).getTime(), row.ratingAfter]);
    }
    if (ratingHistory.length === 0) {
      ratingHistory.push([Date.now(), profile.rating]);
    }
    const season = ratings.currentSeason();
    return {
      type: "profile",
      playerId,
      nickname: profile.nickname,
      rating: profile.rating,
      ratingDeviation: profile.ratingDeviation,
      volatility: profile.volatility,
      ratedGamesCount: profile.ratedGamesCount,
      league: profile.league,
      calibrationProgress: Math.min(1, profile.ratedGamesCount / 10),
      winrate,
      games: all.length,
      ratingHistory,
      history: history.map((h) => ({
        id: h.id,
        createdAt: h.createdAt,
        outcome: h.outcome,
        reason: h.reason,
        opponent: h.opponent,
        ratingBefore: h.ratingBefore,
        ratingAfter: h.ratingAfter,
        ratingDelta: h.ratingDelta,
        replay: h.replay,
      })),
      season: { id: season.id, name: season.name, endDate: season.endDate },
      lastSeasonReward: profile.lastSeasonReward ?? null,
    };
  }

  /** Лидерборд сезона + друзья (заглушка) + строка «вы». */
  function leaderboardMsg(seasonId: string | undefined, playerId: string | null): ServerMessage {
    const top = ratings.leaderboard(seasonId, 100);
    const me = playerId
      ? (() => {
          const rank = ratings.leaderboardRank(playerId);
          if (rank === null) return null;
          const row = ratings.leaderboard(undefined, Number.MAX_SAFE_INTEGER)[rank - 1];
          return row ?? null;
        })()
      : null;
    const season = ratings.currentSeason();
    return {
      type: "leaderboard",
      season: { id: season.id, name: season.name, endDate: season.endDate },
      top,
      friends: playerId ? ratings.friendsFromRecentGames(playerId) : [],
      me,
      meRank: me?.rank ?? null,
    };
  }

  function seasonStateMsg(): ServerMessage {
    const season = ratings.currentSeason();
    return {
      type: "season_state",
      season: { ...season },
      reward: null,
    };
  }

  function requireSlot(conn: Conn): { room: Room; slot: RoomSlot } | null {
    if (!conn.roomCode || !conn.color) {
      sendError(conn, "NO_ROOM", "Сначала создайте комнату или войдите по коду.");
      return null;
    }
    const room = manager.getRoom(conn.roomCode);
    if (!room || room.closed) {
      conn.roomCode = null;
      conn.color = null;
      sendError(conn, "ROOM_NOT_FOUND", "Комната закрыта.");
      return null;
    }
    const slot = room.slots[conn.color];
    if (!slot || slot.bot || slot.socketId !== conn.id) {
      sendError(conn, "NOT_AUTHORIZED", "Соединение не привязано к игроку.");
      return null;
    }
    return { room, slot };
  }

  function handleGameMessage(conn: Conn, msg: ClientMessage): void {
    const ctx = requireSlot(conn);
    if (!ctx) return;
    const { room, slot } = ctx;
    switch (msg.type) {
      case "army_submit": {
        const res = room.submitArmy(slot, msg.army, msg.limit, Date.now());
        if (!res.ok) sendError(conn, res.code, res.message);
        return;
      }
      case "move": {
        const res = room.move(slot, msg);
        // duplicate (двойной тап) — молча игнорируем (сценарий 7).
        if (!res.ok) sendError(conn, res.code, res.message);
        return;
      }
      case "ability": {
        const res = room.ability(slot, msg);
        if (!res.ok) sendError(conn, res.code, res.message);
        return;
      }
      case "ability_cancel": {
        const res = room.cancelAbility(slot, msg.index);
        if (!res.ok) sendError(conn, res.code, res.message);
        return;
      }
      case "resign": {
        const res = room.resign(slot);
        if (!res.ok) sendError(conn, res.code, res.message);
        return;
      }
      case "draw_offer": {
        const res = room.drawOffer(slot);
        if (!res.ok) sendError(conn, res.code, res.message);
        return;
      }
      case "draw_accept": {
        const res = room.drawAccept(slot);
        if (!res.ok) sendError(conn, res.code, res.message);
        return;
      }
      case "draw_decline": {
        const res = room.drawDecline(slot);
        if (!res.ok) sendError(conn, res.code, res.message);
        return;
      }
      case "rematch_request": {
        const res = room.rematchRequest(slot);
        if (!res.ok) sendError(conn, res.code, res.message);
        return;
      }
      default:
        sendError(conn, "UNSUPPORTED_IN_ROOM", `Сообщение «${msg.type}» здесь не поддерживается.`);
    }
  }

  function handleReconnect(conn: Conn, msg: Extract<ClientMessage, { type: "reconnect" }>): void {
    if (conn.roomCode) {
      sendError(conn, "ALREADY_IN_ROOM", "Соединение уже привязано к комнате.");
      return;
    }
    const room = manager.getRoom(msg.roomId);
    if (!room || room.closed) {
      sendError(conn, "ROOM_NOT_FOUND", "Комната не найдена или уже закрыта.");
      return;
    }
    const res = room.reconnect(conn.id, msg.token, Date.now());
    if (!res.ok) {
      sendError(conn, res.code, res.message);
      return;
    }
    bindConn(conn, room.id, res.color);
    send(conn, res.msg);
  }

  function handleClose(conn: Conn): void {
    if (conn.dead && !conns.has(conn.id)) return;
    conn.dead = true;
    conns.delete(conn.id);
    matchmaker.removeEntry(conn.id, false);
    ratedQueue.remove(conn.id, false);
    if (conn.roomCode && conn.color) {
      const room = manager.getRoom(conn.roomCode);
      const slot = room?.slots[conn.color];
      if (room && slot && slot.socketId === conn.id) {
        room.disconnect(slot, Date.now());
      }
    }
  }

  // —————————————————————————————————----------------
  // Таймеры сервера: тик комнат, матчмейкинг, heartbeat
  // —————————————————————————————————----------------

  let lastSeasonCheck = 0;
  /** Раз в 2 месяца: сезон стартует/закрывается автоматически (или вручную). */
  const checkSeasonRollover = (now: number): void => {
    if (!config.seasonAutoRollover) return;
    if (now - lastSeasonCheck < 60_000) return;
    lastSeasonCheck = now;
    const season = ratings.currentSeason();
    if (new Date(season.endDate).getTime() > now) return;
    try {
      const rolled = ratings.endSeason(season.id, { durationDays: 60 });
      log(`[season] «${rolled.season.name}» завершён, открыт «${rolled.next.name}» (наград: ${rolled.rewards.length})`);
    } catch (e) {
      log(`[season] ошибка автоматического перехода: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const timer = setInterval(() => {
    const now = Date.now();
    try {
      manager.tickAll(now);
      matchmaker.tick();
      ratedQueue.tick();
      checkSeasonRollover(now);
      for (const conn of conns.values()) {
        if (now - conn.alive > config.heartbeatTimeoutMs) {
          conn.dead = true;
          try {
            conn.ws.terminate();
          } catch {
            // уже мёртв
          }
        }
      }
    } catch (e) {
      log(`[tick] ошибка: ${e instanceof Error ? e.message : String(e)}`);
    }
  }, config.tickMs);

  // —————————————————————————————————----------------
  // Запуск и остановка
  // —————————————————————————————————----------------

  await new Promise<void>((resolve, reject) => {
    http.once("error", reject);
    http.listen(config.port, config.host, () => {
      http.removeListener("error", reject);
      resolve();
    });
  });

  const address = http.address();
  const port = typeof address === "object" && address !== null ? address.port : config.port;
  const hostForUrl = config.host === "0.0.0.0" || config.host === "" ? "localhost" : config.host;
  const url = `ws://${hostForUrl}:${port}${WS_PATH}`;
  log(`[arsenal-server] ws://${hostForUrl}:${port}${WS_PATH} (комнаты в памяти, БД: ${persistence.enabled ? "включена" : "выключена"})`);

  let closing = false;
  const close = async (): Promise<void> => {
    if (closing) return;
    closing = true;
    clearInterval(timer);
    for (const conn of conns.values()) {
      try {
        conn.ws.terminate();
      } catch {
        // уже мёртв
      }
    }
    conns.clear();
    manager.destroyAll();
    await new Promise<void>((resolve) => {
      wss.close(() => resolve());
    });
    await new Promise<void>((resolve) => {
      http.close(() => resolve());
    });
    await persistence.close();
    log("[arsenal-server] остановлен");
  };

  return { url, port, manager, matchmaker, ratings, cosmetics, ratedQueue, persistence, close };
}