import type {
  ArmyUnit,
  Cast,
  Color,
  Direction,
  GameEvent,
  GameState,
} from "@arsenal/rules-engine";
import type { BotLevel } from "@arsenal/bot";
import type { CosmeticAccount, Equipped } from "@arsenal/cosmetics";
import { trackEvent } from "./analytics";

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

/** Лига — зеркало @arsenal/rating (строковый литерал на проводе). */
export type League = "bronze" | "silver" | "gold" | "platinum" | "diamond" | "master";

/** Дельта рейтинга в финальном оверлее (этап 5). */
export interface RatingDeltaView {
  before: number;
  after: number;
  delta: number;
  newLeague: League | null;
}

export interface RatedHistoryEntry {
  id: string;
  createdAt: string;
  outcome: "win" | "loss" | "draw";
  reason: string;
  opponent: { id: string; nickname: string; rating: number };
  ratingBefore: number;
  ratingAfter: number;
  ratingDelta: number;
  replay: unknown;
}

export interface LeaderboardEntryView {
  rank: number;
  playerId: string;
  nickname: string;
  rating: number;
  ratingDeviation: number;
  league: League | null;
  ratedGamesCount: number;
}

export interface PlayerView {
  name: string;
  ready?: boolean;
  botLevel?: import("@arsenal/bot").BotLevel;
  color: Color;
  connected: boolean;
  bot: boolean;
  lastSeq: number;
  /** Этап 5: рейтинг/лига (только в rated-партии). */
  rating?: number;
  league?: League | null;
  ratingDeviation?: number;
  ratedGamesCount?: number;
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
      /** casual | rated (этап 5). */
      mode?: "casual" | "rated";
    }
  | { type: "room_update"; phase: RoomPhase; players: PlayersView }
  | { type: "return_wait"; deadline: number }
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
      /** Аддитивно: счётчики за партию (взятия/касты/полуходы). */
      stats?: GameStats;
    }
  | { type: "action_update"; action: "useAbility" | "cancelAbility"; color: Color; state: GameState; previous: GameState; events: GameEvent[] }
  | { type: "clock_sync"; white: number; black: number }
  | {
      type: "game_over";
      reason: string;
      winner: Color | null;
      /** Аддитивно: итоговые счётчики за партию. */
      stats?: GameStats;
      ratingDelta?: number;
      rating?: RatingDeltaView;
      ratings?: Partial<Record<Color, RatingDeltaView>>;
      searchPenaltyMs?: number;
    }
  | { type: "error"; code: string; message: string }
  | {
      type: "queue_update";
      status: "queued" | "matched" | "bot_game" | "cancelled" | "blocked";
      position?: number;
      waitedMs?: number;
      botLevel?: BotLevel;
      code?: string;
      window?: number;
      blockedUntil?: number;
      message?: string;
    }
  | {
      type: "reconnected";
      roomId: string;
      code: string;
      color: Color;
      phase: RoomPhase;
      mode?: "casual" | "rated";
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
  /** Соперник окончательно вышел из лобби до начала партии. */
  | { type: "player_left"; color: Color; reason: "exit" }
  /** Отсчёт до техпоражения соперника: 60 → 0 секунд. */
  | { type: "disconnect_timer_tick"; color: Color; secondsLeft: number }
  | { type: "draw_offer"; color: Color }
  | { type: "draw_declined"; color: Color }
  | { type: "rematch_offer"; color: Color }
  | {
      type: "profile";
      playerId: string;
      nickname: string;
      rating: number;
      ratingDeviation: number;
      volatility: number;
      ratedGamesCount: number;
      league: League | null;
      calibrationProgress: number;
      winrate: number;
      games: number;
      ratingHistory: Array<[number, number]>;
      history: RatedHistoryEntry[];
      season: { id: string; name: string; endDate: string };
      lastSeasonReward?: {
        seasonId: string;
        league: string;
        title: string;
        banner: string;
        rating: number;
      } | null;
    }
  | {
      type: "leaderboard";
      season: { id: string; name: string; endDate: string };
      top: LeaderboardEntryView[];
      friends: LeaderboardEntryView[];
      me: LeaderboardEntryView | null;
      meRank: number | null;
    }
  | {
      type: "season_state";
      season: { id: string; name: string; startDate: string; endDate: string; active: boolean };
      reward: { seasonId: string; league: League; title: string; banner: string } | null;
    }
  | {
      /** Этап 6: слияние аккаунта косметики (ответ на cosmetics_sync). */
      type: "cosmetics";
      playerId: string;
      gold: number;
      owned: string[];
      equipped: Equipped;
      lastDailyBonus: string | null;
      pendingPurchases?: CosmeticAccount["pendingPurchases"];
      pendingBonuses?: CosmeticAccount["pendingBonuses"];
      processedBonusIds?: CosmeticAccount["processedBonusIds"];
      cosmeticsRequestId?: string;
    }
  | { type: "account_deleted"; playerId: string };

/**
 * Счётчики за партию от сервера (аддитивное поле snapshot/game_over).
 *
 * `halfmoves` — всего полуходов на двоих, `captures`/`casts` — за партию.
 * В офлайне клиент продолжает считать их локально.
 */
export interface GameStats {
  halfmoves: number;
  captures: number;
  casts: number;
}

export type ConnStatus = "idle" | "connecting" | "open" | "reconnecting" | "closed";

/**
 * Почему соединение не установилось. Браузер не отдаёт детали handshake,
 * поэтому различаем только то, что реально наблюдаемо:
 * - `offline`      — нет сети у устройства (navigator.onLine === false);
 * - `rejected`     — сервер отверг handshake (403 CORS/ALLOWED_ORIGINS, 5xx,
 *                     либо воркер не ответил 101). В консоли это выглядит как
 *                     «WebSocket connection failed»;
 * - `unreachable`  — URL не резолвится / TLS / DNS / воркер не задеплоен.
 */
export type ConnFailure = "offline" | "rejected" | "unreachable";

/** Коды ошибок, означающие, что сохранённая сессия больше не действительна. */
/**
 * Коды ошибок «комнаты больше нет»: закрыта, истёк TTL или токен протух.
 * При возврате в партию из меню они означают: возвращаться некуда.
 */
export const ROOM_GONE_CODES: ReadonlySet<string> = new Set([
  "ROOM_NOT_FOUND",
  "BAD_TOKEN",
  "INVALID_TOKEN",
  "ROOM_CLOSED",
]);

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
 * По умолчанию — VITE_WS_URL (для Cloudflare Pages → wss://<worker>.workers.dev/ws)
 * или тот же хост, путь /ws (vite проксирует его на wrangler dev в разработке).
 * Переопределение: localStorage.serverUrl или ?server=wss://host:port/ws.
 */
export function defaultServerUrl(): string {
  const envUrl = import.meta.env?.VITE_WS_URL;
  if (typeof window === "undefined") return envUrl || "ws://localhost:8787/ws";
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
  if (envUrl) return envUrl;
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
  private reconnectSuppressed = false;
  // ——— автопереподключение (экспоненциальная задержка) ———
  private retryAttempt = 0;
  private retryTimer = 0;
  // ——— heartbeat: пинг каждые 15 с, тишина 30 с = разрыв ———
  /**
   * Хук «сессия протухла»: UI очищает localStorage и сбрасывает экран лобби.
   * Вызывается при ROOM_NOT_FOUND / BAD_TOKEN / INVALID_TOKEN от сервера.
   */
  onSessionInvalid: ((code: string) => void) | null = null;

  private heartbeatTimer = 0;
  private watchdogTimer = 0;
  /** Задержка последней успешной отправки (сырой pong). */
  private lastSeen = 0;
  /** Причина последнего неудачного подключения (диагностика для UI). */
  private failure: ConnFailure | null = null;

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

  /** Причина последнего неудачного подключения (null — не падало). */
  getFailure(): ConnFailure | null {
    return this.failure;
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
    // Устройство офлайн: браузеру нечего открывать — фиксируем причину.
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      this.failure = "offline";
      this.setStatus("closed");
      return;
    }
    this.failure = null;
    this.setStatus(this.session ? "reconnecting" : "connecting");
    let ws: WebSocket;
    try {
      ws = new WebSocket(this.url);
    } catch {
      this.failure = "unreachable";
      this.setStatus("closed");
      return;
    }
    this.ws = ws;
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
        trackEvent("reconnect", { phase: "success" });
        // Токен клиент уже знает (им и реконнектился); обновляем привязку.
        this.session = {
          roomId: msg.roomId,
          code: msg.code,
          token: this.session?.token ?? "",
          color: msg.color,
        };
      } else if (msg.type === "error" && ROOM_GONE_CODES.has(msg.code)) {
        /*
         * Комната исчезла (закрыта/истёк TTL) или токен недействителен.
         * Хранить такую сессию нельзя: со старым `binding` в SessionDO любая
         * попытка создать новую комнату упиралась в ALREADY_IN_ROOM.
         * Чистим сессию сразу, до того как UI покажет ошибку.
         */
        this.session = null;
        this.onSessionInvalid?.(msg.code);
      }
      for (const handler of this.handlers) handler(msg);
    };
    /** Сокет успел открыться — обрыв после этого считаем сетевым. */
    let opened = false;
    ws.onopen = () => {
      opened = true;
      this.setStatus("open");
      this.retryAttempt = 0;
      this.lastSeen = Date.now();
      /*
       * Немедленный ping.
       *
       * Раньше первый ping уходил только через 15 с (первый тик heartbeat).
       * Если сервер убивает сокет через ~250 мс, клиент не успевал отправить
       * НИ ОДНОГО кадра — отсюда «0.0 kB / Finished» в DevTools и полное
       * отсутствие `message` в логах воркера. Теперь первый кадр уходит сразу
       * после open: видно и на клиенте, и в tail.
       */
      this.ping();
      this.startHeartbeat();
      if (this.session) {
        trackEvent("reconnect", { phase: "attempt" });
        this.rawSend({ type: "reconnect", roomId: this.session.roomId, token: this.session.token });
      }
      while (this.outbox.length > 0) {
        const queued = this.outbox.shift();
        if (queued !== undefined) ws.send(queued);
      }
    };
    ws.onclose = (event) => {
      /*
       * Код закрытия — главный след для диагностики: 1000 = штатно,
       * 1006 = аварийный обрыв без close-кадра (изолят упал / сеть),
       * 1011 = ошибка воркера. Дублируем в консоль, чтобы причина была
       * видна и в DevTools, и в логах wrangler tail (с серверной стороны).
       */
      console.log(
        `[ws] closed code=${event.code} reason="${event.reason}" wasClean=${event.wasClean} opened=${opened}`,
      );
      if (this.ws === ws) this.ws = null;
      this.stopHeartbeat();
      if (this.closedIntentionally || this.reconnectSuppressed) {
        this.setStatus("closed");
        return;
      }
      /*
       * Handshake не состоялся, и это не первый звонок: значит сервер
       * стабильно отвергает соединение (403 из-за ALLOWED_ORIGINS, 5xx в
       * воркере, либо неверный URL). Бесконечно долбиться смысла нет —
       * сообщаем `rejected` и отдаём решение экрану (кнопка «Повторить»).
       */
      if (!opened && this.retryAttempt >= 2) {
        this.failure = "rejected";
        this.setStatus("closed");
        return;
      }
      this.setStatus("reconnecting");
      this.scheduleRetry();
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

  /**
   * Отключиться, сохранив право вернуться в партию.
   *
   * В отличие от `close()` НЕ обнуляет `session` и НЕ удаляет сохранённую
   * сессию из хранилища: сервер ставит 60-секундный грейс, и игрок может
   * вернуться в ту же партию из главного меню (или после перезагрузки).
   *
   * Это и есть «Выйти» из онлайн-партии: закрыть вкладку/уйти в меню — не
   * то же самое, что сдаться.
   */
  detach(): void {
    this.closedIntentionally = true;
    // session НЕ трогаем — по ней потом поднимем партию обратно.
    window.clearTimeout(this.retryTimer);
    this.stopHeartbeat();
    const ws = this.ws;
    this.ws = null;
    // «idle», а не «closed»: соединения нет по нашей воле, но сессия жива —
    // UI не должен рисовать «Не удалось подключиться».
    this.setStatus("idle");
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
    this.heartbeatTimer = window.setInterval(() => this.ping(), 15_000);
    /*
     * Раньше watchdog создавался ВНУТРИ пинга — каждые 15 с появлялся ещё
     * один бессмертный интервал (утечка таймеров на каждом реконнекте).
     * Теперь он один и живёт столько же, сколько пинг.
     */
    this.watchdogTimer = window.setInterval(() => {
      if (Date.now() - this.lastSeen > 30_000) {
        // Сервер молчит дольше 30 с — считаем связь потерянной.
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

  suppressReconnect(value: boolean): void {
    this.reconnectSuppressed = value;
    if(value) window.clearTimeout(this.retryTimer);
  }

  unreadyArmy(): void { this.rawSend({ type: "army_unready" }); }

  exitGame(): void { this.rawSend({ type: "game_exit" }); }

  returnGame(): void { this.rawSend({ type: "game_return" }); }

  submitArmy(army: ArmyUnit[], limit?: number): void {
    this.rawSend({ type: "army_submit", army, ...(limit !== undefined ? { limit } : {}) });
  }

  sendMove(from: string, to: string, promotionPiece?: "bishop"|"knight"|"rook"|"queen"): number {
    this.moveSeq += 1;
    const seq = this.moveSeq;
    this.rawSend({ type: "move", from, to, seq, ...(promotionPiece ? {promotionPiece} : {}) });
    return seq;
  }

  commitSelfCasts(): number {
    const seq = ++this.moveSeq;
    this.rawSend({ type: "turn_commit", seq });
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

  /**
   * Запрашивает текущее состояние партии.
   *
   * Нужен экрану партии при монтировании: стартовый `state_snapshot` уходит
   * в момент начала игры, а экран открывается позже (анимация раскрытия
   * армий ~1.8 с), поэтому без запроса первый снимок теряется и игрок видит
   * «Синхронизация с сервером…» до первого хода.
   */
  requestState(): void {
    this.rawSend({ type: "state_request" });
  }

  queueJoin(timeControl: TimeControlView, limit?: number, nickname?: string): void {
    this.rawSend({ type: "queue_join", timeControl, ...(limit !== undefined ? { limit } : {}), ...(nickname ? { nickname } : {}) });
  }

  queueCancel(): void {
    this.rawSend({ type: "queue_cancel" });
  }

  // ——— этап 5: рейтинг ———

  ratedQueueJoin(playerId: string, nickname?: string): void {
    this.rawSend({
      type: "rated_queue_join",
      playerId,
      ...(nickname ? { nickname } : {}),
    });
  }

  requestProfile(playerId: string): void {
    this.rawSend({ type: "profile_request", playerId });
  }

  requestLeaderboard(seasonId?: string): void {
    this.rawSend({ type: "leaderboard_request", ...(seasonId ? { seasonId } : {}) });
  }

  requestRatingHistory(playerId: string): void {
    this.rawSend({ type: "rating_history_request", playerId });
  }

  // ——— этап 6: косметика ———

  /** Слить локальный earn-only прогресс с серверной копией. */
  syncCosmetics(account: CosmeticAccount, cosmeticsRequestId?: string): void {
    // Текущий протокол пока не принимает типы тем. Не отправляем их,
    // чтобы выбранная тема не блокировала синхронизацию остальных слотов.
    // Локальная экипировка тем при этом не меняется.
    const { board_skin, figure_skin, capture_effect } = account.equipped;
    this.rawSend({
      type: "cosmetics_sync",
      playerId: account.playerId,
      gold: account.gold,
      owned: account.owned,
      equipped: Object.fromEntries(Object.entries({ board_skin, figure_skin, capture_effect }).filter(([, id]) => id !== undefined)),
      lastDailyBonus: account.lastDailyBonus,
      pendingPurchases: account.pendingPurchases ?? [],
      pendingBonuses: account.pendingBonuses ?? [],
      ...(cosmeticsRequestId ? {cosmeticsRequestId} : {}),
    });
  }

  /** Удалить аккаунт и все связанные данные (требование Apple/Google). */
  deleteAccount(playerId: string): void {
    this.rawSend({ type: "account_delete", playerId });
  }

  ping(): void {
    this.rawSend({ type: "ping" });
  }
}