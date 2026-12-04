import type {
  ArmyUnit,
  Cast,
  Color,
  Direction,
  GameEvent,
  GameState,
} from "@arsenal/rules-engine";
import type { BotLevel } from "@arsenal/bot";

/**
 * WebSocket-клиент «Арсенала» для онлайн-режима.
 *
 * Типы сообщений — зеркало packages/server/src/protocol.ts (сервер не
 * экспортирует их в браузерную сборку намеренно: клиент не тянет ws).
 *
 * Принципы (те же, что на сервере):
 * - клиент НИКОГДА не решает, легален ли ход: он шлёт намерения и живёт
 *   снимками state_snapshot;
 * - ходы идемпотентны: каждый move несёт монотонный seq, сервер игнорирует
 *   повторы (двойной тап);
 * - состояние reconnect-сессии (roomId + token) переживает перезагрузку.
 */

// ————————————————————————————————————————————————
// Зеркало типов протокола
// ————————————————————————————————————————————————

export type RoomPhase = "waiting" | "army" | "reveal" | "playing" | "over";

export interface PlayerView {
  name: string;
  color: Color;
  connected: boolean;
  bot: boolean;
  lastSeq: number;
}

export type PlayersView = Record<Color, PlayerView | null>;

export interface TimeControlView {
  baseSec: number;
  incSec: number;
}

export type ServerMessage =
  | {
      type: "room_ready";
      roomId: string;
      code: string;
      link: string;
      webLink: string;
      token: string;
      color: Color;
      phase: RoomPhase;
      players: PlayersView;
      timeControl: TimeControlView;
      limit: number;
      armyPhaseMs: number;
    }
  | { type: "room_update"; phase: RoomPhase; players: PlayersView }
  | { type: "army_reveal"; armies: { white: ArmyUnit[]; black: ArmyUnit[] }; catalogVersion: string }
  | {
      type: "state_snapshot";
      roomId: string;
      seq: number;
      phase: RoomPhase;
      state: GameState;
      events: GameEvent[];
      clock: { white: number; black: number };
      pending: Record<Color, Cast[]>;
      players: PlayersView;
    }
  | { type: "clock_sync"; white: number; black: number }
  | { type: "game_over"; reason: string; winner: Color | null; ratingDelta?: number }
  | { type: "error"; code: string; message: string }
  | {
      type: "queue_update";
      status: "queued" | "matched" | "bot_game" | "cancelled";
      position?: number;
      waitedMs?: number;
      botLevel?: BotLevel;
      code?: string;
    }
  | {
      type: "reconnected";
      roomId: string;
      code: string;
      color: Color;
      phase: RoomPhase;
      players: PlayersView;
      timeControl: TimeControlView;
      limit: number;
      seq: number;
      state: GameState | null;
      events: GameEvent[];
      clock: { white: number; black: number };
      pending: Record<Color, Cast[]>;
      armies: { white: ArmyUnit[]; black: ArmyUnit[] } | null;
      gameOver: { reason: string; winner: Color | null } | null;
    }
  | { type: "pong"; t: number }
  | { type: "player_disconnected"; color: Color; graceSec: number }
  | { type: "player_reconnected"; color: Color }
  | { type: "draw_offer"; color: Color }
  | { type: "draw_declined"; color: Color }
  | { type: "rematch_offer"; color: Color };

export type ConnStatus = "idle" | "connecting" | "open" | "reconnecting" | "closed";

export interface OnlineSession {
  roomId: string;
  code: string;
  token: string;
  color: Color;
}

export interface RoomCreateOptions {
  army?: ArmyUnit[];
  side?: Color;
  timeControl?: TimeControlView;
  limit?: number;
  nickname?: string;
}

export interface RoomJoinOptions {
  army?: ArmyUnit[];
  side?: Color;
  limit?: number;
  nickname?: string;
}

// ————————————————————————————————————————————————
// URL по умолчанию
// ————————————————————————————————————————————————

/**
 * По умолчанию — тот же хост, путь /ws (vite проксирует его на сервер в
 * разработке; на проде reverse-proxy должен делать то же). Переопределение:
 * localStorage.serverUrl или ?server=wss://host:port/ws.
 */
export function defaultServerUrl(): string {
  if (typeof window === "undefined") return "ws://localhost:8787/ws";
  try {
    const override = window.localStorage.getItem("serverUrl");
    if (override) return override;
  } catch {
    /* приватный режим — идём дальше */
  }
  try {
    const params = new URLSearchParams(window.location.search);
    const q = params.get("server");
    if (q) return q;
  } catch {
    /* нет location — node/тесты */
  }
  const proto = window.location.protocol === "https:" ? "wss" : "ws";
  return `${proto}://${window.location.host}/ws`;
}

// ————————————————————————————————————————————————
// Клиент
// ————————————————————————————————————————————————

type Handler = (msg: ServerMessage) => void;
type StatusHandler = (status: ConnStatus) => void;

export class ArsenalClient {
  private ws: WebSocket | null = null;
  private readonly handlers = new Set<Handler>();
  private statusHandlers = new Set<StatusHandler>();
  private status: ConnStatus = "idle";
  private session: OnlineSession | null = null;
  /** Монотонный счётчик seq ходов (идемпотентность на сервере). */
  private moveSeq = 0;
  /** Буфер отправки до открытия сокета. */
  private readonly outbox: string[] = [];
  private closedIntentionally = false;
  // ——— автопереподключение (экспоненциальная задержка) ———
  private retryAttempt = 0;
  private retryTimer = 0;
  // ——— heartbeat: пинг каждые 15 с, тишина 30 с = разрыв ———
  private heartbeatTimer = 0;
  private watchdogTimer = 0;
  /** Задержка последней успешной отправки (сырой pong). */
  private lastSeen = 0;

  constructor(readonly url: string = defaultServerUrl()) {}

  // ——— подписки ———

  onMessage(handler: Handler): () => void {
    this.handlers.add(handler);
    return () => this.handlers.delete(handler);
  }

  onStatus(handler: StatusHandler): () => void {
    this.statusHandlers.add(handler);
    return () => this.statusHandlers.delete(handler);
  }

  getStatus(): ConnStatus {
    return this.status;
  }

  getSession(): OnlineSession | null {
    return this.session;
  }

  setSession(session: OnlineSession | null): void {
    this.session = session;
    if (session) this.syncMoveSeq(Math.max(this.moveSeq, 0));
  }

  /** Синхронизация счётчика seq (после реконнекта — из players.lastSeq). */
  syncMoveSeq(lastSeq: number): void {
    this.moveSeq = Math.max(this.moveSeq, lastSeq);
  }

  // ——— соединение ———

  connect(): void {
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      return;
    }
    this.closedIntentionally = false;
    window.clearTimeout(this.retryTimer);
    this.setStatus(this.session ? "reconnecting" : "connecting");
    let ws: WebSocket;
    try {
      ws = new WebSocket(this.url);
    } catch {
      this.setStatus("closed");
      return;
    }
    this.ws = ws;
    ws.onopen = () => {
      this.setStatus("open");
      this.retryAttempt = 0;
      this.lastSeen = Date.now();
      this.startHeartbeat();
      if (this.session) {
        this.rawSend({ type: "reconnect", roomId: this.session.roomId, token: this.session.token });
      }
      while (this.outbox.length > 0) {
        const queued = this.outbox.shift();
        if (queued !== undefined) ws.send(queued);
      }
    };
    ws.onmessage = (event: MessageEvent) => {
      this.lastSeen = Date.now();
      let msg: ServerMessage;
      try {
        msg = JSON.parse(String(event.data)) as ServerMessage;
      } catch {
        return;
      }
      if (msg.type === "room_ready") {
        this.session = { roomId: msg.roomId, code: msg.code, token: msg.token, color: msg.color };
      } else if (msg.type === "reconnected") {
        // Токен клиент уже знает (им и реконнектился); обновляем привязку.
        this.session = {
          roomId: msg.roomId,
          code: msg.code,
          token: this.session?.token ?? "",
          color: msg.color,
        };
      }
      for (const handler of this.handlers) handler(msg);
    };
    ws.onclose = () => {
      if (this.ws === ws) this.ws = null;
      this.stopHeartbeat();
      if (!this.closedIntentionally) {
        this.setStatus("reconnecting");
        this.scheduleRetry();
      } else {
        this.setStatus("closed");
      }
    };
    ws.onerror = () => {
      // onclose последует автоматически
    };
  }

  /** Намеренное закрытие (выход в меню): без автопереподключения. */
  close(): void {
    this.closedIntentionally = true;
    this.session = null;
    window.clearTimeout(this.retryTimer);
    this.stopHeartbeat();
    const ws = this.ws;
    this.ws = null;
    this.setStatus("closed");
    try {
      ws?.close();
    } catch {
      /* уже закрыт */
    }
  }

  /** Экспоненциальная задержка: 1с, 2с, 4с, 8с… максимум 30с. */
  private scheduleRetry(): void {
    const delayMs = Math.min(1000 * 2 ** this.retryAttempt, 30_000);
    this.retryAttempt += 1;
    window.clearTimeout(this.retryTimer);
    this.retryTimer = window.setTimeout(() => this.connect(), delayMs);
  }

  private startHeartbeat(): void {
    this.stopHeartbeat();
    this.heartbeatTimer = window.setInterval(() => {
      this.ping();
      this.watchdogTimer = window.setInterval(() => {
        if (Date.now() - this.lastSeen > 30_000) {
          // Сервер молчит 30 с — считаем связь потерянной.
          this.stopHeartbeat();
          const ws = this.ws;
          this.ws = null;
          try {
            ws?.close();
          } catch {
            /* уже мёртв */
          }
        }
      }, 10_000);
    }, 15_000);
  }

  private stopHeartbeat(): void {
    window.clearInterval(this.heartbeatTimer);
    window.clearInterval(this.watchdogTimer);
  }

  private setStatus(status: ConnStatus): void {
    this.status = status;
    for (const handler of this.statusHandlers) handler(status);
  }

  private rawSend(msg: unknown): void {
    const payload = JSON.stringify(msg);
    const ws = this.ws;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(payload);
      return;
    }
    if (ws && ws.readyState === WebSocket.CONNECTING) {
      this.outbox.push(payload);
      return;
    }
    // Соединения нет: проигнорировано молча — UI блокируется оверлеем.
  }

  // ——— действия (намерения; валидирует сервер) ———

  createRoom(opts: RoomCreateOptions): void {
    this.rawSend({ type: "room_create", ...opts });
  }

  joinRoom(code: string, opts: RoomJoinOptions = {}): void {
    this.rawSend({ type: "room_join", code, ...opts });
  }

  submitArmy(army: ArmyUnit[], limit?: number): void {
    this.rawSend({ type: "army_submit", army, ...(limit !== undefined ? { limit } : {}) });
  }

  sendMove(from: string, to: string): number {
    this.moveSeq += 1;
    const seq = this.moveSeq;
    this.rawSend({ type: "move", from, to, seq });
    return seq;
  }

  sendAbility(figureId: string, target?: string, direction?: Direction): void {
    this.rawSend({
      type: "ability",
      figureId,
      ...(target !== undefined ? { target } : {}),
      ...(direction !== undefined ? { direction } : {}),
    });
  }

  cancelAbility(index: number): void {
    this.rawSend({ type: "ability_cancel", index });
  }

  resign(): void {
    this.rawSend({ type: "resign" });
  }

  drawOffer(): void {
    this.rawSend({ type: "draw_offer" });
  }

  drawAccept(): void {
    this.rawSend({ type: "draw_accept" });
  }

  drawDecline(): void {
    this.rawSend({ type: "draw_decline" });
  }

  rematch(): void {
    this.rawSend({ type: "rematch_request" });
  }

  queueJoin(timeControl: TimeControlView, limit?: number): void {
    this.rawSend({ type: "queue_join", timeControl, ...(limit !== undefined ? { limit } : {}) });
  }

  queueCancel(): void {
    this.rawSend({ type: "queue_cancel" });
  }

  ping(): void {
    this.rawSend({ type: "ping" });
  }
}