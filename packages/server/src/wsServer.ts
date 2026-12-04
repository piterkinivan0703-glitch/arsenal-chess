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
import type { Room, RoomSlot, RoomTransport } from "./room";
import { Matchmaker, fallbackBotLevel } from "./matchmaking";
import type { QueuedPlayer } from "./matchmaking";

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
}

export interface StartedServer {
  url: string;
  port: number;
  manager: RoomManager;
  matchmaker: Matchmaker;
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

  manager = new RoomManager(config, transport);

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
    };
    conns.set(conn.id, conn);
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
      case "queue_cancel":
        matchmaker.removeEntry(conn.id, true);
        return;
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

  const timer = setInterval(() => {
    const now = Date.now();
    try {
      manager.tickAll(now);
      matchmaker.tick();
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

  return { url, port, manager, matchmaker, persistence, close };
}