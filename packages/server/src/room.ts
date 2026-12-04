import { BOT_LEVELS, getBotMove } from "@arsenal/bot";
import type { BotLevel, BotMove } from "@arsenal/bot";
import { defaultCatalog } from "@arsenal/catalog";
import {
  agreeDraw,
  applyTurn,
  createGame,
  listCasts,
  listMoves,
  opponent,
  resign,
  validateArmy,
  ArmyValidationError,
} from "@arsenal/rules-engine";
import type {
  Armies,
  ArmyUnit,
  Cast,
  Color,
  Direction,
  GameEvent,
  GameState,
  Turn,
} from "@arsenal/rules-engine";
import type { League } from "@arsenal/rating";
import type { ServerConfig, TimeControl } from "./config";
import { GameClock } from "./clock";
import { RATED_SEARCH_PENALTY_MS } from "./ratingQueue";
import type { RatedGameInput, RatedGameOutcome } from "./ratingService";
import { defaultArmy } from "./defaultArmies";
import type { FinishedGameInfo } from "./persistence";
import type {
  PlayersView,
  RoomPhase,
  RoomReadyMsg,
  ServerMessage,
  SnapshotMsg,
} from "./protocol";
import { verifyToken } from "./tokens";
import type { ReconnectedMsg } from "./protocol";

/**
 * Комната онлайн-партии. Машина состояний:
 *
 *   waiting → army (60 с на вслепую) → reveal → playing → over
 *
 * Сервер-авторитет: все изменения GameState проходят через движок
 * (createGame/applyTurn/resign/agreeDraw); состояние вручную не мутируется,
 * лимит полуходов берётся из состояния (maxHalfmoves НЕ передаётся в applyTurn).
 */

export interface RoomSlot {
  color: Color;
  name: string;
  /** Текущий socketId соединения; null — отключён или бот. */
  socketId: string | null;
  connected: boolean;
  bot: boolean;
  botLevel: BotLevel | null;
  /** Токен реконнекта (у бота пустой). */
  token: string;
  army: ArmyUnit[] | null;
  /** Последний принятый seq хода игрока (идемпотентность, сценарий 7). */
  lastSeq: number;
  /** Отложенные касты в сборке хода. */
  pendingCasts: Cast[];
  drawOffered: boolean;
  drawRequested: boolean;
  disconnectedAt: number | null;
  graceTimer: ReturnType<typeof setTimeout> | null;
  /** Этап 5: идентичность рейтинга (только в rated-комнате). */
  playerId?: string | null;
}

/** Транспорт комнаты: отправка сообщений и события жизненного цикла. */
export interface RoomTransport {
  sendToSlot(roomId: string, color: Color, msg: ServerMessage): void;
  broadcastRoom(roomId: string, msg: ServerMessage): void;
  onRoomClosed(roomId: string): void;
  onGameOver(info: FinishedGameInfo): void;
  /**
   * Этап 5: рейтинговая партия завершена — сервер считает Glicko-2,
   * обновляет User и пишет RatedGame. Без хука rated-партия не ставится.
   */
  onRatedGame?: (input: RatedGameInput) => RatedGameOutcome | null;
  /** Закрыть устаревшее соединение (токен занят новым подключением). */
  closeSocket(socketId: string): void;
}

export type StepResult = { ok: true; duplicate?: boolean } | { ok: false; code: string; message: string };

function err(code: string, message: string): { ok: false; code: string; message: string } {
  return { ok: false, code, message };
}

/** Задержка хода бота, мс (даёт клиенту увидеть снимок перед ответом). */
const BOT_MOVE_DELAY_MS = 400;

export interface AddPlayerOptions {
  name: string;
  socketId: string;
  token: string;
  /** Этап 5: рейтинговая идентичность. */
  playerId?: string | null;
}

export interface ReconnectResult {
  ok: true;
  color: Color;
  msg: ReconnectedMsg;
  staleSocketId: string | null;
}

export class Room {
  phase: RoomPhase = "waiting";
  seq = 0;
  state: GameState | null = null;
  armies: Armies | null = null;
  clock: GameClock | null = null;
  replay: Turn[] = [];
  /**
   * Этап 5: позиция на старте партии. Вместе с finalState даёт ReplayViewer
   * возможность пошагового воспроизведения (движок детерминирован).
   */
  initialState: GameState | null = null;
  limit: number;
  timeControl: TimeControl;
  readonly slots: { white: RoomSlot | null; black: RoomSlot | null };
  lastGameOver: { reason: string; winner: Color | null } | null = null;
  closed = false;
  /** Этап 5: режим комнаты. casual — как в этапе 4, rated — рейтинговая. */
  mode: "casual" | "rated" = "casual";
  /** Завершённая рейтинговая партия: рейтинг до/после для game_over. */
  lastRatedOutcome: RatedGameOutcome | null = null;
  /** Штраф поиска, назначенный при выходе из rated-партии (мс). */
  searchPenaltyMs = 0;
  /** Цвет, которому назначен штраф (проигравший сдачей/дисконнектом). */
  searchPenaltyColor: Color | null = null;

  private armyDeadline: number | null = null;
  private lastClockSync = 0;
  private botTimer: ReturnType<typeof setTimeout> | null = null;
  private ttlTimer: ReturnType<typeof setTimeout> | null = null;
  private botSeqCounter = 0;

  /** Резолвер рейтинга (этап 5): playerId → профиль/лига. */
  ratingLookup: ((playerId: string) => { rating: number; ratingDeviation: number; league: League | null; ratedGamesCount: number } | undefined) | null = null;

  constructor(
    readonly id: string,
    readonly cfg: ServerConfig,
    readonly transport: RoomTransport,
  ) {
    this.limit = cfg.defaultWeightLimit;
    this.timeControl = { baseSec: 300, incSec: 0 };
    this.slots = { white: null, black: null };
  }

  // ——————————————————————————————
  // Создание и вход
  // ——————————————————————————————

  addPlayer(color: Color, opts: AddPlayerOptions): RoomSlot {
    const slot: RoomSlot = {
      color,
      name: opts.name,
      socketId: opts.socketId,
      connected: true,
      bot: false,
      botLevel: null,
      token: opts.token,
      army: null,
      lastSeq: 0,
      pendingCasts: [],
      drawOffered: false,
      drawRequested: false,
      disconnectedAt: null,
      graceTimer: null,
      playerId: opts.playerId ?? null,
    };
    this.slots[color] = slot;
    return slot;
  }

  addBot(color: Color, name: string, botLevel: BotLevel): RoomSlot {
    const slot: RoomSlot = {
      color,
      name,
      socketId: null,
      connected: true,
      bot: true,
      botLevel,
      token: "",
      army: defaultArmy(color),
      lastSeq: 0,
      pendingCasts: [],
      drawOffered: false,
      drawRequested: false,
      disconnectedAt: null,
      graceTimer: null,
    };
    this.slots[color] = slot;
    return slot;
  }

  configure(opts: { timeControl: TimeControl; limit: number }): void {
    this.timeControl = opts.timeControl;
    this.limit = opts.limit;
  }

  /** Рейтинг/лига слота — берётся из резолвера, если комната рейтинговая. */
  private ratingView(s: RoomSlot | null): {
    rating?: number;
    league?: League | null;
    ratingDeviation?: number;
    ratedGamesCount?: number;
  } {
    if (!s || !this.ratingLookup || this.mode !== "rated" || !s.playerId) return {};
    const profile = this.ratingLookup(s.playerId);
    if (!profile) return {};
    return {
      rating: profile.rating,
      league: profile.league,
      ratingDeviation: profile.ratingDeviation,
      ratedGamesCount: profile.ratedGamesCount,
    };
  }

  playersView(): PlayersView {
    const view = (s: RoomSlot | null) =>
      s
        ? {
            name: s.name,
            color: s.color,
            connected: s.connected,
            bot: s.bot,
            lastSeq: s.lastSeq,
            ...this.ratingView(s),
          }
        : null;
    return { white: view(this.slots.white), black: view(this.slots.black) };
  }

  private pendingView(): Record<Color, Cast[]> {
    return {
      white: [...(this.slots.white?.pendingCasts ?? [])],
      black: [...(this.slots.black?.pendingCasts ?? [])],
    };
  }

  // ——————————————————————————————
// Фаза армий (вслепую, 60 секунд)
  // ——————————————————————————————

  startArmyPhase(now: number): void {
    if (this.phase !== "waiting") return;
    this.phase = "army";
    this.armyDeadline = now + this.cfg.armyPhaseMs;
    this.transport.broadcastRoom(this.id, {
      type: "room_update",
      phase: this.phase,
      players: this.playersView(),
    });
  }

  submitArmy(slot: RoomSlot, army: ArmyUnit[], limit: number | undefined, now: number): StepResult {
    if (this.phase === "over") return err("GAME_OVER", "Партия уже завершена.");
    if (this.phase === "playing" || this.phase === "reveal") {
      return err("ARMY_PHASE_OVER", "Выбор армий уже пройден.");
    }
    if (slot.bot) return err("NOT_HUMAN", "Бот не отправляет армию.");
    if (typeof limit === "number") {
      this.limit = Math.min(50, Math.max(16, Math.trunc(limit)));
    }
    const errors = validateArmy(army, slot.color, this.limit, defaultCatalog);
    if (errors.length > 0) {
      return err(
        errors[0]?.code ?? "INVALID_ARMY",
        errors.map((e) => e.message).join(" "),
      );
    }
    slot.army = army;
    if (this.phase === "army" && this.armiesReady()) {
      this.beginGame(now);
    }
    return { ok: true };
  }

  private armiesReady(): boolean {
    return !!this.slots.white?.army && !!this.slots.black?.army;
  }

  /** Серверный свип: время на армии истекло — недостающие берутся пресетом. */
  tickArmyPhase(now: number): void {
    if (this.phase !== "army" || this.armyDeadline === null) return;
    if (now < this.armyDeadline) return;
    if (!this.slots.white || !this.slots.black) return;
    for (const color of ["white", "black"] as const) {
      const slot = this.slots[color];
      if (slot && !slot.army) {
        slot.army = defaultArmy(color);
        // «последний сохранённый пресет» клиент присылает сам (автоотправка);
        // здесь — серверный фолбэк «Классика» (сценарий 2).
      }
    }
    this.beginGame(now);
  }

  /**
   * Этап 5: старт рейтинговой партии сразу (без фазы выбора армий).
   * Армии уже проставлены серверным пресетом; единая честная среда.
   */
  beginRatedGame(now: number): void {
    if (this.mode !== "rated") return;
    const phase: RoomPhase = this.phase;
    if (phase === "waiting") this.startArmyPhase(now);
    if (this.phase !== "army") return;
    const white = this.slots.white;
    const black = this.slots.black;
    if (!white || !black) return;
    if (!white.army) white.army = defaultArmy("white");
    if (!black.army) black.army = defaultArmy("black");
    this.beginGame(now);
  }

  private beginGame(now: number): void {
    if (this.phase === "playing" || this.phase === "reveal") return;
    const white = this.slots.white;
    const black = this.slots.black;
    if (!white || !black) return;
    const armies: Armies = {
      white: white.army ?? defaultArmy("white"),
      black: black.army ?? defaultArmy("black"),
    };
    let state: GameState;
    try {
      state = createGame(armies, { weightLimit: this.limit });
    } catch (e) {
      const message =
        e instanceof ArmyValidationError ? e.message : "Не удалось создать партию.";
      this.phase = "army";
      this.armyDeadline = now + this.cfg.armyPhaseMs;
      this.transport.sendToSlot(this.id, "white", { type: "error", code: "ARMY_INVALID", message });
      this.transport.sendToSlot(this.id, "black", { type: "error", code: "ARMY_INVALID", message });
      return;
    }
    this.armies = armies;
    this.state = state;
    this.initialState = state;
    this.replay = [];
    this.clock = new GameClock(this.timeControl, now);
    this.lastClockSync = now;
    this.armyDeadline = null;
    // Одновременное раскрытие: army_reveal обоим в одном тике (сценарий 3).
    this.phase = "reveal";
    this.transport.broadcastRoom(this.id, {
      type: "army_reveal",
      armies,
      catalogVersion: state.catalogVersion,
    });
    this.phase = "playing";
    for (const slot of [this.slots.white, this.slots.black]) {
      if (!slot) continue;
      slot.pendingCasts = [];
      slot.drawOffered = false;
      slot.drawRequested = false;
    }
    this.broadcastSnapshot([]);
    this.syncClockNow();
    this.scheduleBotMove();
  }

  // ——————————————————————————————
  // Ход: касты и перемещения
  // ——————————————————————————————

  private actingCheck(slot: RoomSlot): StepResult | null {
    if (slot.bot) return err("NOT_HUMAN", "Бот не ходит по команде клиента.");
    if (!slot.connected) return err("DISCONNECTED", "Вы не подключены к комнате.");
    if (this.phase !== "playing" || !this.state) {
      return err("GAME_NOT_STARTED", "Партия ещё не началась.");
    }
    if (this.state.status !== "ongoing") return err("GAME_OVER", "Партия уже завершена.");
    if (this.state.turn !== slot.color) return err("NOT_YOUR_TURN", "Сейчас не ваш ход.");
    return null;
  }

  ability(
    slot: RoomSlot,
    msg: { figureId: string; target?: string; direction?: Direction },
  ): StepResult {
    const bad = this.actingCheck(slot);
    if (bad) return bad;
    const state = this.state!;
    const legal = listCasts(state, slot.pendingCasts);
    const match = legal.find(
      (c) =>
        c.pieceId === msg.figureId &&
        (c.target ?? null) === (msg.target ?? null) &&
        (c.direction ?? null) === (msg.direction ?? null),
    );
    if (!match) {
      return err("CAST_NOT_AVAILABLE", "Способность недоступна: мана, КД, заморозка или цель.");
    }
    if (slot.pendingCasts.length >= 2) {
      return err("TOO_MANY_CASTS", "За один ход можно активировать не более двух способностей.");
    }
    slot.pendingCasts.push(match);
    this.broadcastSnapshot([]);
    return { ok: true };
  }

  cancelAbility(slot: RoomSlot, index: number): StepResult {
    const bad = this.actingCheck(slot);
    if (bad) return bad;
    if (index < 0 || index >= slot.pendingCasts.length) {
      return err("BAD_INDEX", "Каст с таким номером не найден.");
    }
    slot.pendingCasts.splice(index, 1);
    this.broadcastSnapshot([]);
    return { ok: true };
  }

  /**
   * Намерение хода: from/to клетками. Сервер сам находит фигуру и сверяется
   * с listMoves (движок — единственный источник истины). seq обеспечивает
   * идемпотентность: повтор хода (двойной тап) молча игнорируется.
   */
  move(
    slot: RoomSlot,
    msg: { from: string; to: string; seq: number },
  ): StepResult {
    // Идемпотентность (сценарий 7): повторный seq молча игнорируется.
    // Проверка ДО хода/очереди, иначе двойной тап после применения хода
    // получил бы «Not your turn» вместо тихого игнора.
    if (msg.seq <= slot.lastSeq) return { ok: true, duplicate: true };
    const bad = this.actingCheck(slot);
    if (bad) return bad;
    const state = this.state!;
    const piece = state.pieces.find((p) => p.square === msg.from && p.color === slot.color);
    if (!piece) {
      return err("INVALID_MOVE", `На клетке ${msg.from} нет вашей фигуры.`);
    }
    const moves = listMoves(state, slot.pendingCasts);
    const legal = moves.find((m) => m.pieceId === piece.id && m.to === msg.to);
    if (!legal) {
      return err("ILLEGAL_MOVE", "Недопустимый ход с учётом текущих кастов.");
    }
    return this.commit(slot, { casts: slot.pendingCasts, move: { pieceId: piece.id, to: msg.to } }, msg.seq);
  }

  /**
   * Общий коммит хода (человек или бот): applyTurn без внешних опций —
   * лимит партии берётся из состояния (запрет этапа). При успехе — снимок
   * обоим, clock_sync, проверка финала и, при необходимости, ход бота.
   */
  private commit(slot: RoomSlot, turn: Turn, seq: number): StepResult {
    const state = this.state;
    if (!state) return err("INTERNAL", "Нет состояния партии.");
    const result = applyTurn(state, turn);
    if (!result.ok) {
      return { ok: false, code: result.error.code, message: result.error.message };
    }
    this.state = result.state;
    slot.pendingCasts = [];
    slot.lastSeq = Math.max(slot.lastSeq, seq);
    this.replay.push(turn);
    this.seq += 1;
    this.clock?.addIncrement(slot.color);
    this.broadcastSnapshot(result.events);
    this.syncClockNow();
    if (result.state.status !== "ongoing") {
      this.finish(result.state.status, result.state.winner);
    } else {
      this.scheduleBotMove();
    }
    return { ok: true };
  }

  private scheduleBotMove(): void {
    if (this.phase !== "playing" || !this.state || this.state.status !== "ongoing") return;
    const turnColor = this.state.turn;
    const slot = this.slots[turnColor];
    if (!slot?.bot || this.botTimer) return;
    const level = slot.botLevel ?? "casual";
    this.botTimer = setTimeout(() => {
      this.botTimer = null;
      if (
        this.phase !== "playing" ||
        !this.state ||
        this.state.status !== "ongoing" ||
        this.state.turn !== turnColor ||
        this.slots[turnColor] !== slot
      ) {
        return;
      }
      let turn: BotMove | null = null;
      try {
        turn = getBotMove(this.state, level, BOT_LEVELS[level].timeLimitMs);
      } catch {
        turn = null;
      }
      if (!turn) {
        // Бот не нашёл ход — сдаётся (то же поведение, что в приложении).
        const resigned = resign(this.state, slot.color);
        this.state = resigned;
        this.finish("resignation", resigned.winner);
        return;
      }
      this.botSeqCounter += 1;
      const res = this.commit(slot, turn, this.botSeqCounter);
      if (!res.ok && this.state) {
        // Бот сгенерировал невалидный ход (не должно случаться) — сдаётся.
        const resigned = resign(this.state, slot.color);
        this.state = resigned;
        this.finish("resignation", resigned.winner);
      }
    }, BOT_MOVE_DELAY_MS);
  }

  // ——————————————————————————————
  // Сдача и ничьи
  // ——————————————————————————————

  resign(slot: RoomSlot): StepResult {
    if (slot.bot) return err("NOT_HUMAN", "Бот не сдаётся по команде.");
    if (!slot.connected) return err("DISCONNECTED", "Вы не подключены.");
    if (this.phase !== "playing" || !this.state || this.state.status !== "ongoing") {
      return err("GAME_NOT_ONGOING", "Партия не идёт.");
    }
    const next = resign(this.state, slot.color);
    this.state = next;
    // Этап 5: явная сдача в rated = поражение + штраф поиска (2 минуты).
    if (this.mode === "rated") {
      this.searchPenaltyMs = RATED_SEARCH_PENALTY_MS;
      this.searchPenaltyColor = slot.color;
    }
    this.finish("resignation", next.winner);
    return { ok: true };
  }

  drawOffer(slot: RoomSlot): StepResult {
    const bad = this.actingCheck(slot);
    if (bad) return bad;
    slot.drawOffered = true;
    const other = opponent(slot.color);
    this.transport.sendToSlot(this.id, other, { type: "draw_offer", color: slot.color });
    return { ok: true };
  }

  drawDecline(slot: RoomSlot): StepResult {
    if (!slot.connected || slot.bot) return err("NOT_HUMAN", "Бот не отвечает на ничьи.");
    slot.drawOffered = false;
    const other = opponent(slot.color);
    this.transport.sendToSlot(this.id, other, { type: "draw_declined", color: slot.color });
    return { ok: true };
  }

  drawAccept(slot: RoomSlot): StepResult {
    if (slot.bot) return err("NOT_HUMAN", "Бот не принимает ничьи.");
    if (!slot.connected) return err("DISCONNECTED", "Вы не подключены.");
    const otherSlot = this.slots[opponent(slot.color)];
    if (this.phase !== "playing" || !this.state || this.state.status !== "ongoing") {
      return err("GAME_NOT_ONGOING", "Партия не идёт.");
    }
    if (!otherSlot?.drawOffered) {
      return err("NO_DRAW_OFFER", "Нет предложения ничьей.");
    }
    const next = agreeDraw(this.state);
    this.state = next;
    this.finish("draw_agreement", null);
    return { ok: true };
  }

  // ——————————————————————————————
  // Обрыв и реконнект (сценарии 5–6)
  // ——————————————————————————————

  disconnect(slot: RoomSlot, now: number): void {
    if (slot.bot) return;
    slot.connected = false;
    slot.socketId = null;
    slot.disconnectedAt = now;
    const other = opponent(slot.color);
    const otherSlot = this.slots[other];
    if (otherSlot && !otherSlot.bot && otherSlot.connected) {
      this.transport.sendToSlot(this.id, other, {
        type: "player_disconnected",
        color: slot.color,
        graceSec: Math.round(this.cfg.graceMs / 1000),
      });
    }
    this.clearGrace(slot);
    slot.graceTimer = setTimeout(() => {
      slot.graceTimer = null;
      if (slot.connected) return;
      if (this.phase === "playing" && this.state?.status === "ongoing") {
        // Грейс истёк — техническое поражение (сценарий 5).
        // Этап 5: в rated это также поражение + штраф поиска вышедшему.
        if (this.mode === "rated") {
          this.searchPenaltyMs = RATED_SEARCH_PENALTY_MS;
          this.searchPenaltyColor = slot.color;
        }
        this.finish("disconnect", other);
      } else if (this.phase !== "over") {
        this.closeRoom();
      }
    }, this.cfg.graceMs);
  }

  reconnect(socketId: string, token: string, now: number): ReconnectResult | { ok: false; code: string; message: string } {
    const payload = verifyToken(this.cfg.jwtSecret, token, now);
    if (!payload || payload.roomId !== this.id) {
      return err("BAD_TOKEN", "Токен реконнекта недействителен или истёк.");
    }
    const slot = this.slots[payload.color];
    if (!slot || slot.token !== token) {
      return err("BAD_TOKEN", "Токен не соответствует игроку комнаты.");
    }
    const staleSocketId = slot.connected && slot.socketId && slot.socketId !== socketId ? slot.socketId : null;
    slot.socketId = socketId;
    slot.connected = true;
    slot.disconnectedAt = null;
    this.clearGrace(slot);
    if (staleSocketId) this.transport.closeSocket(staleSocketId);
    const other = opponent(slot.color);
    const otherSlot = this.slots[other];
    if (otherSlot && !otherSlot.bot && otherSlot.connected) {
      this.transport.sendToSlot(this.id, other, { type: "player_reconnected", color: slot.color });
    }
    const msg: ReconnectedMsg = {
      type: "reconnected",
      roomId: this.id,
      code: this.id,
      color: slot.color,
      phase: this.phase,
      players: this.playersView(),
      timeControl: this.timeControl,
      limit: this.limit,
      seq: this.seq,
      state: this.state,
      events: [],
      clock: this.clock?.view() ?? { white: 0, black: 0 },
      pending: this.pendingView(),
      armies: this.armies,
      gameOver: this.lastGameOver,
    };
    return { ok: true, color: slot.color, msg, staleSocketId };
  }

  // ——————————————————————————————
  // Реванш (сценарий приёмки: партия до мата → реванш)
  // ——————————————————————————————

  rematchRequest(slot: RoomSlot): StepResult {
    if (this.phase !== "over") return err("GAME_NOT_OVER", "Партия ещё не завершена.");
    if (slot.bot) return err("NOT_HUMAN", "Бот не запрошивает реванш.");
    if (slot.drawRequested) return { ok: true };
    slot.drawRequested = true;
    const other = this.slots[opponent(slot.color)];
    if (other?.bot) {
      // С ботом реванш мгновенный.
      this.startRematch(Date.now());
      return { ok: true };
    }
    if (other && other.connected) {
      this.transport.sendToSlot(this.id, other.color, { type: "rematch_offer", color: slot.color });
    }
    if (other?.drawRequested) {
      this.startRematch(Date.now());
    }
    return { ok: true };
  }

  private startRematch(now: number): void {
    if (!this.armies) return;
    for (const slot of [this.slots.white, this.slots.black]) {
      if (!slot) continue;
      slot.lastSeq = 0;
      slot.pendingCasts = [];
      slot.drawOffered = false;
      slot.drawRequested = false;
    }
    this.state = null;
    this.clock = null;
    this.replay = [];
    // Этап 5: реванш из рейтинговой партии — НОВАЯ рейтинговая партия:
    // прошлый результат сбрасывается (иначе он посчитался бы дважды).
    this.lastRatedOutcome = null;
    this.searchPenaltyMs = 0;
    this.searchPenaltyColor = null;
    if (this.ttlTimer) {
      clearTimeout(this.ttlTimer);
      this.ttlTimer = null;
    }
    this.lastGameOver = null;
    this.beginGame(now);
  }

  // ——————————————————————————————
  // Тик: армия, часы, рассылка clock_sync
  // ——————————————————————————————

  tick(now: number): void {
    if (this.closed) return;
    if (this.phase === "army") this.tickArmyPhase(now);
    if (this.phase === "playing" && this.state?.status === "ongoing" && this.clock) {
      const alive = this.clock.tick(now, this.state.turn);
      if (!alive) {
        const loser = this.state.turn;
        this.finish("timeout", opponent(loser));
        return;
      }
      if (now - this.lastClockSync >= this.cfg.clockSyncMs) this.syncClockNow();
    }
  }

  private syncClockNow(): void {
    this.lastClockSync = Date.now();
    const view = this.clock?.view() ?? { white: 0, black: 0 };
    this.transport.broadcastRoom(this.id, { type: "clock_sync", white: view.white, black: view.black });
  }

  // ——————————————————————————————
  // Завершение и закрытие
  // ——————————————————————————————

  private broadcastSnapshot(events: GameEvent[]): void {
    const view = this.clock?.view() ?? { white: 0, black: 0 };
    const msg: SnapshotMsg = {
      type: "state_snapshot",
      roomId: this.id,
      seq: this.seq,
      phase: this.phase,
      state: this.state!,
      events,
      clock: view,
      pending: this.pendingView(),
      players: this.playersView(),
    };
    this.transport.broadcastRoom(this.id, msg);
  }

  /** Завершить партию: game_over обоим, реплей в персистентность, TTL комнаты. */
  finish(reason: string, winner: Color | null): void {
    if (this.phase === "over" || this.closed) return;
    this.phase = "over";
    this.lastGameOver = { reason, winner };
    this.clearTimers();
    // Рейтинговая партия: сервер уже посчитал новые рейтинги (onRatedGame),
    // каждому игроку — его собственная дельта и дельта соперника.
    if (this.mode === "rated" && this.transport.onRatedGame) {
      const result: "white" | "black" | "draw" =
        winner === null ? "draw" : winner;
      const outcome = this.transport.onRatedGame({
        roomId: this.id,
        whiteId: this.slots.white?.playerId ?? "white",
        blackId: this.slots.black?.playerId ?? "black",
        names: {
          white: this.slots.white?.name ?? "—",
          black: this.slots.black?.name ?? "—",
        },
        result,
        reason,
        catalogVersion: this.state?.catalogVersion ?? null,
        replay: this.replay,
        initialStateJson: this.initialState ? JSON.stringify(this.initialState) : null,
        finalStateJson: this.state ? JSON.stringify(this.state) : null,
      });
      this.lastRatedOutcome = outcome ?? null;
    }
    for (const color of ["white", "black"] as const) {
      const outcome = this.lastRatedOutcome;
      const message: ServerMessage = outcome
        ? {
            type: "game_over",
            reason,
            winner,
            rating: outcome[color].update,
            ratingDelta: outcome[color].update.delta,
            ratings: {
              white: outcome.white.update,
              black: outcome.black.update,
            },
            ...(this.searchPenaltyMs > 0 && this.searchPenaltyColor === color
              ? { searchPenaltyMs: this.searchPenaltyMs }
              : {}),
          }
        : { type: "game_over", reason, winner };
      this.transport.sendToSlot(this.id, color, message);
    }
    this.transport.onGameOver({
      roomId: this.id,
      result: winner === null ? "draw" : winner,
      reason,
      catalogVersion: this.state?.catalogVersion ?? null,
      replay: this.replay,
      initialStateJson: this.initialState ? JSON.stringify(this.initialState) : null,
      finalStateJson: this.state ? JSON.stringify(this.state) : null,
      names: {
        white: this.slots.white?.name ?? "—",
        black: this.slots.black?.name ?? "—",
      },
    });
    this.ttlTimer = setTimeout(() => this.closeRoom(), this.cfg.roomTtlMs);
  }

  closeRoom(): void {
    if (this.closed) return;
    this.closed = true;
    this.clearTimers();
    this.transport.onRoomClosed(this.id);
  }

  /** Полностью остановить таймеры (при уничтожении сервера). Без onRoomClosed. */
  destroy(): void {
    this.closed = true;
    this.clearTimers();
  }

  private clearGrace(slot: RoomSlot): void {
    if (slot.graceTimer) {
      clearTimeout(slot.graceTimer);
      slot.graceTimer = null;
    }
  }

  private clearTimers(): void {
    if (this.armyDeadline !== null && this.phase !== "army") this.armyDeadline = null;
    if (this.botTimer) {
      clearTimeout(this.botTimer);
      this.botTimer = null;
    }
    if (this.ttlTimer) {
      clearTimeout(this.ttlTimer);
      this.ttlTimer = null;
    }
    for (const slot of [this.slots.white, this.slots.black]) {
      if (slot) this.clearGrace(slot);
    }
  }

  /** Осталось мс до конца фазы армий (0 — фаза не идёт). */
  armyPhaseLeft(now: number): number {
    if (this.phase !== "army" || this.armyDeadline === null) return 0;
    return Math.max(0, this.armyDeadline - now);
  }
}

/** Собрать room_ready для слота (комната + токен клиента). */
export function roomReadyMsg(room: Room, slot: RoomSlot, armyPhaseMs: number): RoomReadyMsg {
  return {
    type: "room_ready",
    roomId: room.id,
    code: room.id,
    link: `arsenal://join?code=${room.id}`,
    webLink: `https://arsenal.app/join/${room.id}`,
    token: slot.token,
    color: slot.color,
    phase: room.phase,
    players: room.playersView(),
    timeControl: room.timeControl,
    limit: room.limit,
    armyPhaseMs,
    mode: room.mode,
  };
}