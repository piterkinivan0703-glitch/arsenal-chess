import { BOT_LEVELS, getBotMove } from "@arsenal/bot";
import type { BotLevel, BotMove } from "@arsenal/bot";
import { defaultCatalog } from "@arsenal/catalog";
import {
  agreeDraw,
  applyTurn,
  applyInstantEggCast,
  createGame,
  listCasts,
  listMoves,
  previewCasts,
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
import type { WorkerConfig, TimeControl } from "./config";
import { GameClock, type SerializedClock } from "./clock";
import { RATED_SEARCH_PENALTY_MS } from "./ratingQueue";
import type { RatedGameInput, RatedGameOutcome } from "./ratingService";
import { defaultArmy } from "./defaultArmies";
import type { FinishedGameInfo } from "./d1";
import type {
  PlayersView,
  ReconnectedMsg,
  RoomPhase,
  RoomReadyMsg,
  ServerMessage,
  SnapshotMsg,
} from "./protocol";
import { verifyToken } from "./tokens";

export interface RatingViewData {
  rating: number;
  ratingDeviation: number;
  league: League | null;
  ratedGamesCount: number;
}

export interface RoomSlot {
  color: Color;
  name: string;
  socketId: string | null;
  connected: boolean;
  bot: boolean;
  botLevel: BotLevel | null;
  token: string;
  army: ArmyUnit[] | null;
  lastSeq: number;
  pendingCasts: Cast[];
  drawOffered: boolean;
  drawRequested: boolean;
  disconnectedAt: number | null;
  graceDeadline: number | null;
  playerId?: string | null;
  ratingView?: RatingViewData | null;
}

export interface RoomTransport {
  sendToSlot(roomId: string, color: Color, msg: ServerMessage): void;
  broadcastRoom(roomId: string, msg: ServerMessage): void;
  onRoomClosed(roomId: string): void;
  onGameOver(info: FinishedGameInfo): void;
  onRatedGame?: (input: RatedGameInput) => Promise<RatedGameOutcome | null> | RatedGameOutcome | null;
  onRatedPenalty?: (playerId: string, durationMs: number) => void;
  closeSocket(socketId: string): void;
}

export type StepResult =
  | { ok: true; duplicate?: boolean }
  | { ok: false; code: string; message: string };

function err(code: string, message: string): { ok: false; code: string; message: string } {
  return { ok: false, code, message };
}

export const BOT_MOVE_DELAY_MS = 400;

export interface AddPlayerOptions {
  name: string;
  socketId: string;
  token: string;
  playerId?: string | null;
  ratingView?: RatingViewData | null;
}

export interface ReconnectResult {
  ok: true;
  color: Color;
  msg: ReconnectedMsg;
  staleSocketId: string | null;
}

export interface SerializedRoom {
  id: string;
  phase: RoomPhase;
  seq: number;
  state: GameState | null;
  initialState: GameState | null;
  armies: Armies | null;
  clock: SerializedClock | null;
  replay: Turn[];
  limit: number;
  timeControl: TimeControl;
  slots: { white: RoomSlot | null; black: RoomSlot | null };
  lastGameOver: { reason: string; winner: Color | null } | null;
  closed: boolean;
  mode: "casual" | "rated";
  lastRatedOutcome: RatedGameOutcome | null;
  searchPenaltyMs: number;
  searchPenaltyColor: Color | null;
  armyDeadline: number | null;
  lastClockSync: number;
  botMoveAt: number | null;
  roomTtlAt: number | null;
  botSeqCounter: number;
  /** Счётчики за партию (аддитивно для старых снапшотов). */
  captures?: number;
  casts?: number;
}

export class Room {
  phase: RoomPhase = "waiting";
  seq = 0;
  state: GameState | null = null;
  armies: Armies | null = null;
  clock: GameClock | null = null;
  replay: Turn[] = [];
  initialState: GameState | null = null;
  limit: number;
  timeControl: TimeControl;
  readonly slots: { white: RoomSlot | null; black: RoomSlot | null };
  lastGameOver: { reason: string; winner: Color | null } | null = null;
  closed = false;
  mode: "casual" | "rated" = "casual";
  lastRatedOutcome: RatedGameOutcome | null = null;
  searchPenaltyMs = 0;
  searchPenaltyColor: Color | null = null;

  armyDeadline: number | null = null;
  /**
   * Последняя отправленная «осталось секунд» по каждому цвету.
   *
   * Таймер отключения живёт на `graceDeadline` слота (персистится, переживает
   * hibernation). Это поле — только дедупликация: тик раз в секунду, чтобы
   * не спамить `disconnect_timer_tick` на каждом alarm.
   */
  disconnectTickSent: { white: number | null; black: number | null } = { white: null, black: null };
  lastClockSync = 0;
  botMoveAt: number | null = null;
  roomTtlAt: number | null = null;
  private botSeqCounter = 0;
  /**
   * Счётчики за партию: взятий и активированных способностей.
   *
   * Полуходов отдельно не держим — это `state.totalHalfmoves` от движка.
   * Раньше клиент брал взятия/касты из локального офлайн-счётчика, и в
   * онлайне в модалке конца игры всегда были нули.
   */
  captures = 0;
  casts = 0;

  ratingLookup: ((playerId: string) => RatingViewData | undefined) | null = null;

  constructor(
    readonly id: string,
    readonly cfg: WorkerConfig,
    readonly transport: RoomTransport,
  ) {
    this.limit = cfg.defaultWeightLimit;
    this.timeControl = { baseSec: 300, incSec: 0 };
    this.slots = { white: null, black: null };
  }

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
      graceDeadline: null,
      playerId: opts.playerId ?? null,
      ratingView: opts.ratingView ?? null,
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
      graceDeadline: null,
    };
    this.slots[color] = slot;
    return slot;
  }

  configure(opts: { timeControl: TimeControl; limit: number }): void {
    this.timeControl = opts.timeControl;
    this.limit = opts.limit;
  }

  private ratingViewFor(s: RoomSlot | null): Partial<RatingViewData> {
    if (!s || this.mode !== "rated") return {};
    if (s.ratingView) return s.ratingView;
    if (this.ratingLookup && s.playerId) {
      const profile = this.ratingLookup(s.playerId);
      if (profile) return profile;
    }
    return {};
  }

  playersView(): PlayersView {
    const view = (s: RoomSlot | null) =>
      s
        ? {
            name: s.name,
            ready: !!s.army,
            ...(s.botLevel ? {botLevel:s.botLevel} : {}),
            color: s.color,
            connected: s.connected,
            bot: s.bot,
            lastSeq: s.lastSeq,
            ...this.ratingViewFor(s),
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
  // Фаза армий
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

  /**
   * Приём армии от игрока.
   *
   * Лимит веса — свойство КОМНАТЫ, а не игрока: он выбран один раз при
   * создании и одинаков для обеих сторон. Раньше здесь стояло
   * `this.limit = ...(limit от клиента)`, поэтому второй игрок мог прислать
   * армию под свой локальный лимит (36 в комнате на 24), перезаписать лимит
   * комнаты и пройти валидацию. Теперь любой присланный клиентом лимит
   * игнорируется, а армия проверяется строго по `this.limit`.
   */
  submitArmy(slot: RoomSlot, army: ArmyUnit[], _clientLimit: number | undefined, now: number): StepResult {
    if (this.phase === "over") return err("GAME_OVER", "Партия уже завершена.");
    if (this.phase === "playing" || this.phase === "reveal") {
      return err("ARMY_PHASE_OVER", "Выбор армий уже пройден.");
    }
    if (slot.bot) return err("NOT_HUMAN", "Бот не отправляет армию.");
    const roomLimit = this.limit;
    const errors = validateArmy(army, slot.color, roomLimit, defaultCatalog);
    if (errors.length > 0) {
      /*
       * Перевес — самая частая причина отказа, и сообщение должно называть
       * лимит КОМНАТЫ: игрок не выбирает его в фазе армии и по тексту сразу
       * понимает, под какой вес пересобирать состав.
       */
      const overWeight = errors.some((e) => e.code === "WEIGHT_EXCEEDED");
      const message = overWeight
        ? `Лимит веса комнаты: ${roomLimit}. Ваша армия тяжелее — уменьшите состав.`
        : errors.map((e) => e.message).join(" ");
      return err(errors[0]?.code ?? "INVALID_ARMY", message);
    }
    slot.army = army;
    if (this.phase === "army") this.broadcastArmyStatus();
    if (this.phase === "army" && this.armiesReady()) {
      this.beginGame(now);
    }
    return { ok: true };
  }

  private broadcastArmyStatus(): void {
    this.transport.broadcastRoom(this.id, {type: "room_update", phase: this.phase, players: this.playersView()});
  }

  unsubmitArmy(slot: RoomSlot): StepResult {
    if (this.phase !== "army" || !slot.connected || slot.bot) return err("ARMY_PHASE_OVER", "Изменить готовность уже нельзя.");
    slot.army = null;
    this.broadcastArmyStatus();
    return {ok: true};
  }

  private armiesReady(): boolean {
    return !!this.slots.white?.army && !!this.slots.black?.army;
  }

  tickArmyPhase(now: number): void {
    if (this.phase !== "army" || this.armyDeadline === null) return;
    if (now < this.armyDeadline) return;
    if (!this.slots.white || !this.slots.black) return;
    for (const color of ["white", "black"] as const) {
      const slot = this.slots[color];
      if (slot && !slot.army) {
        slot.army = defaultArmy(color);
      }
    }
    this.beginGame(now);
  }

  beginRatedGame(now: number): void {
    if (this.mode !== "rated") return;
    if (this.phase === "waiting") this.startArmyPhase(now);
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
    this.roomTtlAt = null;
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
    this.syncClockNow(now);
    this.scheduleBotMove(now);
  }

  // ——————————————————————————————
  // Ходы и касты
  // ——————————————————————————————

  private clocksPaused(): boolean {
    return ([this.slots.white, this.slots.black]).some(slot => slot && !slot.bot && !slot.connected);
  }

  private actingCheck(slot: RoomSlot): StepResult | null {
    if (slot.bot) return err("NOT_HUMAN", "Бот не ходит по команде клиента.");
    if (!slot.connected) return err("DISCONNECTED", "Вы не подключены к комнате.");
    if (this.phase !== "playing" || !this.state) {
      return err("GAME_NOT_STARTED", "Партия ещё не началась.");
    }
    if (this.state.status !== "ongoing") return err("GAME_OVER", "Партия уже завершена.");
    if (this.clocksPaused()) return err("DISCONNECTED", "Ожидаем возвращения соперника.");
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
    if (slot.pendingCasts.length + (state.instantCasts?.length ?? 0) >= 2) {
      return err("TOO_MANY_CASTS", "За один ход можно активировать не более двух способностей.");
    }
    const actor = state.pieces.find(p => p.id === match.pieceId);
    if (actor?.type === "egg" && (match.abilityId === "awakening" || match.abilityId === "transformation")) {
      // Сначала проверяем обе очереди: отменяемые касты не должны стать невалидны.
      const immediate = applyInstantEggCast(state, match);
      if (!immediate.ok) return { ok: false, code: immediate.error.code, message: immediate.error.message };
      const afterDraft = previewCasts(immediate.state, slot.pendingCasts);
      if (!("state" in afterDraft)) return err("CAST_NOT_AVAILABLE", "Мгновенный каст несовместим с текущей сборкой хода.");
      const beforeDraft = previewCasts(state, slot.pendingCasts);
      this.state = immediate.state;
      this.casts += 1;
      this.broadcastSnapshot([]);
      const update = {
        type: "action_update" as const, action: "useAbility" as const, color: slot.color,
        previous: "state" in beforeDraft ? beforeDraft.state : state,
        state: afterDraft.state, events: immediate.events,
      };
      this.transport.sendToSlot(this.id, opponent(slot.color), update);
      this.transport.sendToSlot(this.id, slot.color, update);
      return { ok: true };
    }
    const before = previewCasts(state, slot.pendingCasts);
    slot.pendingCasts.push(match);
    const after = previewCasts(state, slot.pendingCasts);
    this.broadcastSnapshot([]);
    if ("state" in before && "state" in after) this.transport.sendToSlot(this.id, opponent(slot.color), {
      type:"action_update", action:"useAbility", color:slot.color, previous:before.state,
      state:after.state, events:after.events.slice(before.events.length),
    });
    return { ok: true };
  }

  cancelAbility(slot: RoomSlot, index: number): StepResult {
    const bad = this.actingCheck(slot);
    if (bad) return bad;
    if (index < 0 || index >= slot.pendingCasts.length) {
      return err("BAD_INDEX", "Каст с таким номером не найден.");
    }
    const before = previewCasts(this.state!, slot.pendingCasts);
    slot.pendingCasts.splice(index, 1);
    const after = previewCasts(this.state!, slot.pendingCasts);
    this.broadcastSnapshot([]);
    if ("state" in before && "state" in after) this.transport.sendToSlot(this.id, opponent(slot.color), {
      type:"action_update", action:"cancelAbility", color:slot.color,
      previous:before.state, state:after.state, events:[],
    });
    return { ok: true };
  }

  move(
    slot: RoomSlot,
    msg: { from: string; to: string; seq: number; promotionPiece?: "bishop"|"knight"|"rook"|"queen" },
    now = Date.now(),
  ): StepResult {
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
    return this.commit(
      slot,
      { casts: slot.pendingCasts, move: { pieceId: piece.id, to: msg.to, ...(msg.promotionPiece ? {promotionPiece: msg.promotionPiece} : {}) } },
      msg.seq,
      now,
    );
  }

  commitSelfCasts(slot: RoomSlot, seq: number, now = Date.now()): StepResult {
    if (seq <= slot.lastSeq) return { ok: true, duplicate: true };
    const bad = this.actingCheck(slot);
    if (bad) return bad;
    return this.commit(slot, { casts: slot.pendingCasts, move: null }, seq, now);
  }

  private commit(slot: RoomSlot, turn: Turn, seq: number, now = Date.now()): StepResult {
    const state = this.state;
    if (!state) return err("INTERNAL", "Нет состояния партии.");
    // Сначала списываем прошедшее время с текущего ходившего до смены хода.
    if (this.clock) {
      const alive = this.clock.tick(now, state.turn);
      if (!alive) {
        void this.finish("timeout", opponent(state.turn), now);
        return { ok: true };
      }
    }
    const result = applyTurn(state, turn);
    if (!result.ok) {
      return { ok: false, code: result.error.code, message: result.error.message };
    }
    this.state = result.state;
    /*
     * Счётчики за партию: считаем по фактически применённым событиям, а не
     * по намерению клиента. Каст, который не прошёл проверку движка, сюда
     * не попадает.
     */
    this.captures += result.events.filter((e) => e.type === "capture").length;
    this.casts += turn.casts.length;
    slot.pendingCasts = [];
    slot.lastSeq = Math.max(slot.lastSeq, seq);
    this.replay.push({ ...turn, casts: [...(state.instantCasts ?? []), ...turn.casts] });
    this.seq += 1;
    this.clock?.addIncrement(slot.color);
    this.broadcastSnapshot(result.events);
    this.syncClockNow(now);
    if (result.state.status !== "ongoing") {
      void this.finish(result.state.status, result.state.winner, now);
    } else {
      this.scheduleBotMove(now);
    }
    return { ok: true };
  }

  private scheduleBotMove(now: number): void {
    if (this.phase !== "playing" || !this.state || this.state.status !== "ongoing") return;
    const turnColor = this.state.turn;
    const slot = this.slots[turnColor];
    if (!slot?.bot) {
      this.botMoveAt = null;
      return;
    }
    if (this.botMoveAt === null) {
      this.botMoveAt = now + BOT_MOVE_DELAY_MS;
    }
  }

  executeBotMoveIfReady(now: number): void {
    if (this.botMoveAt === null || now < this.botMoveAt) return;
    this.botMoveAt = null;
    if (this.phase !== "playing" || !this.state || this.state.status !== "ongoing") return;
    const turnColor = this.state.turn;
    const slot = this.slots[turnColor];
    if (!slot?.bot) return;
    const level = slot.botLevel ?? "casual";
    let turn: BotMove | null = null;
    try {
      turn = getBotMove(this.state, level, BOT_LEVELS[level].timeLimitMs);
    } catch {
      turn = null;
    }
    if (!turn) {
      const resigned = resign(this.state, slot.color);
      this.state = resigned;
      void this.finish("resignation", resigned.winner, now);
      return;
    }
    this.botSeqCounter += 1;
    const res = this.commit(slot, turn, this.botSeqCounter, now);
    if (!res.ok && this.state) {
      const resigned = resign(this.state, slot.color);
      this.state = resigned;
      void this.finish("resignation", resigned.winner, now);
    }
  }

  // ——————————————————————————————
  // Сдача и ничьи
  // ——————————————————————————————

  resign(slot: RoomSlot, now = Date.now()): StepResult {
    if (slot.bot) return err("NOT_HUMAN", "Бот не сдаётся по команде.");
    if (!slot.connected) return err("DISCONNECTED", "Вы не подключены.");
    if (this.phase !== "playing" || !this.state || this.state.status !== "ongoing") {
      return err("GAME_NOT_ONGOING", "Партия не идёт.");
    }
    const next = resign(this.state, slot.color);
    this.state = next;
    if (this.mode === "rated") {
      this.searchPenaltyMs = RATED_SEARCH_PENALTY_MS;
      this.searchPenaltyColor = slot.color;
    }
    void this.finish("resignation", next.winner, now);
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

  drawAccept(slot: RoomSlot, now = Date.now()): StepResult {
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
    void this.finish("draw_agreement", null, now);
    return { ok: true };
  }

  // ——————————————————————————————
  // Обрыв и реконнект
  // ——————————————————————————————

  disconnect(slot: RoomSlot, now: number): void {
    if (slot.bot) return;
    if (!slot.connected) { slot.socketId = null; return; }
    // Charge the active side only up to the first disconnect, not throughout
    // the grace period. Subsequent disconnects must not charge it twice.
    if (!this.clocksPaused() && this.phase === "playing" && this.state?.status === "ongoing" && this.clock) {
      if (!this.clock.tick(now, this.state.turn)) {
        void this.finish("timeout", opponent(this.state.turn), now);
      }
      this.syncClockNow(now);
    }
    slot.connected = false;
    slot.socketId = null;
    slot.disconnectedAt = now;
    slot.graceDeadline = now + this.cfg.graceMs;
    const other = opponent(slot.color);
    const otherSlot = this.slots[other];
    if (otherSlot && !otherSlot.bot && otherSlot.connected) {
      this.transport.sendToSlot(this.id, other, {
        type: "player_disconnected",
        color: slot.color,
        graceSec: Math.round(this.cfg.graceMs / 1000),
      });
    }
  }

  /**
   * Игрок окончательно вышел из лобби до начала партии.
   *
   * В отличие от `disconnect()` (обрыв с грейс-периодом и возможным
   * реконнектом), это осознанный выход: возвращаться некуда, поэтому
   * оставшемуся сообщаем `player_left`, а комнату закрываем.
   *
   * @returns true, если комната закрыта (обработчик должен сохранить состояние).
   */
  leaveBeforeStart(slot: RoomSlot, now: number): boolean {
    if (this.phase === "playing" || this.phase === "reveal") return false;
    if (this.closed) return false;

    const other = opponent(slot.color);
    const otherSlot = this.slots[other];
    const alone = !otherSlot;

    slot.connected = false;
    slot.graceDeadline = null;
    slot.disconnectedAt = now;

    if (otherSlot && otherSlot.connected && !otherSlot.bot) {
      this.transport.sendToSlot(this.id, other, {
        type: "player_left",
        color: slot.color,
        reason: "exit",
      });
    }

    /*
     * Закрываем комнату и когда игрок остался один, и когда соперник ещё
     * в фазе армий: продолжать партию не с кем, а висеть брошенной комнате
     * незачем (её TTL всё равно истечёт, но игрок уже ушёл).
     */
    this.closeRoom();
    void alone;
    return true;
  }

  /**
   * Отправляет текущее состояние партии одному игроку.
   *
   * Клиент запрашивает его при входе на экран партии: снимок рассылается в
   * момент старта игры, а экран монтируется позже (анимация раскрытия армий),
   * и без дозапроса первое состояние терялось — игрок навсегда оставался на
   * «Синхронизация с сервером…».
   */
  sendStateTo(slot: RoomSlot): void {
    if (!this.state) return;
    const view = this.clock?.view() ?? { white: 0, black: 0 };
    this.transport.sendToSlot(this.id, slot.color, {
      type: "state_snapshot",
      roomId: this.id,
      seq: this.seq,
      phase: this.phase,
      state: this.state,
      events: [],
      clock: view,
      pending: this.pendingView(),
      players: this.playersView(),
      stats: this.stats(),
    });
  }

  async reconnect(
    socketId: string,
    token: string,
    now: number,
  ): Promise<ReconnectResult | { ok: false; code: string; message: string }> {
    const payload = await verifyToken(this.cfg.jwtSecret, token, now);
    if (!payload || payload.roomId !== this.id) {
      return err("BAD_TOKEN", "Токен реконнекта недействителен или истёк.");
    }
    const slot = this.slots[payload.color];
    if (!slot || slot.token !== token) {
      return err("BAD_TOKEN", "Токен не соответствует игроку комнаты.");
    }
    // Alarm execution can be delayed: reconnect must never revive an expired game.
    if (!slot.connected && slot.graceDeadline !== null && now >= slot.graceDeadline) {
      await this.tick(now);
    }
    const wasPaused = this.clocksPaused();
    const staleSocketId =
      slot.connected && slot.socketId && slot.socketId !== socketId ? slot.socketId : null;
    slot.socketId = socketId;
    slot.connected = true;
    slot.disconnectedAt = null;
    slot.graceDeadline = null;
    if (wasPaused && !this.clocksPaused() && this.phase === "playing") {
      this.clock?.resume(now);
      this.syncClockNow(now);
      this.scheduleBotMove(now);
    }
    if (staleSocketId) this.transport.closeSocket(staleSocketId);
    const other = opponent(slot.color);
    const otherSlot = this.slots[other];
    if (otherSlot && !otherSlot.bot && otherSlot.connected) {
      this.transport.sendToSlot(this.id, other, { type: "player_reconnected", color: slot.color });
    }
    const msg: ReconnectedMsg = {
      type: "reconnected",
      mode: this.mode,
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
  // Реванш
  // ——————————————————————————————

  rematchRequest(slot: RoomSlot, now = Date.now()): StepResult {
    if (this.phase !== "over") return err("GAME_NOT_OVER", "Партия ещё не завершена.");
    if (slot.bot) return err("NOT_HUMAN", "Бот не запрашивает реванш.");
    if (slot.drawRequested) return { ok: true };
    slot.drawRequested = true;
    const other = this.slots[opponent(slot.color)];
    if (other?.bot) {
      this.startRematch(now);
      return { ok: true };
    }
    if (other && other.connected) {
      this.transport.sendToSlot(this.id, other.color, { type: "rematch_offer", color: slot.color });
    }
    if (other?.drawRequested) {
      this.startRematch(now);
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
    this.lastRatedOutcome = null;
    this.searchPenaltyMs = 0;
    this.searchPenaltyColor = null;
    this.roomTtlAt = null;
    this.lastGameOver = null;
    // Реванш — новая партия: счётчики начинаются с нуля.
    this.captures = 0;
    this.casts = 0;
    this.beginGame(now);
  }

  // ——————————————————————————————
  // Тик / Будильники DO
  // ——————————————————————————————

  async tick(now: number): Promise<void> {
    if (this.closed) return;
    if (this.roomTtlAt !== null && now >= this.roomTtlAt) {
      this.closeRoom();
      return;
    }

    // Отсчёт таймера отключения: раз в секунду оставшемуся игроку.
    this.tickDisconnectTimers(now);

    for (const color of ["white", "black"] as const) {
      const slot = this.slots[color];
      if (slot && !slot.connected && slot.graceDeadline !== null && now >= slot.graceDeadline) {
        slot.graceDeadline = null;
        if (this.phase === "playing" && this.state?.status === "ongoing") {
          if (this.mode === "rated") {
            this.searchPenaltyMs = RATED_SEARCH_PENALTY_MS;
            this.searchPenaltyColor = slot.color;
          }
          const other = this.slots[opponent(slot.color)];
          await this.finish("disconnect", other && !other.bot && !other.connected ? null : opponent(slot.color), now);
          return;
        } else if (this.phase !== "over") {
          this.closeRoom();
          return;
        }
      }
    }
    if (this.phase === "army") this.tickArmyPhase(now);
    if (this.phase === "playing" && this.state?.status === "ongoing" && !this.clocksPaused()) {
      // Если бот ходит раньше падения флага — сначала ход бота.
      if (this.botMoveAt !== null && now >= this.botMoveAt) {
        this.executeBotMoveIfReady(now);
      }
      if (this.phase === "playing" && this.state?.status === "ongoing" && this.clock) {
        const alive = this.clock.tick(now, this.state.turn);
        if (!alive) {
          const loser = this.state.turn;
          await this.finish("timeout", opponent(loser), now);
          return;
        }
        if (now - this.lastClockSync >= this.cfg.clockSyncMs) this.syncClockNow(now);
      }
    }
  }

  /**
   * Секунды до истечения грейса отключившегося игрока.
   *
   * `null` — никто не отключён (или партия не идёт). Используется и для
   * сообщений, и для `nextAlarmAt`, чтобы alarm просыпался каждую секунду и
   * отсчёт шёл ровно, а не только на финальном дедлайне.
   */
  disconnectTimerView(
    now: number,
  ): { color: Color; playerId: string; secondsLeft: number } | null {
    if (this.phase !== "playing" || this.state?.status !== "ongoing") return null;
    for (const color of ["white", "black"] as const) {
      const slot = this.slots[color];
      if (slot && !slot.bot && !slot.connected && slot.graceDeadline !== null) {
        const secondsLeft = Math.max(0, Math.ceil((slot.graceDeadline - now) / 1000));
        return { color, playerId: slot.playerId ?? color, secondsLeft };
      }
    }
    return null;
  }

  /**
   * Рассылает `disconnect_timer_tick` оставшемуся игроку раз в секунду.
   *
   * Сам дедлайн и техпоражение обрабатывает существующая grace-логика ниже:
   * таймер — это отображение уже существующей механики, а не её дубль.
   */
  private tickDisconnectTimers(now: number): void {
    const view = this.disconnectTimerView(now);
    for (const color of ["white", "black"] as const) {
      if (!view || view.color !== color) {
        this.disconnectTickSent[color] = null;
        continue;
      }
      if (this.disconnectTickSent[color] === view.secondsLeft) continue;
      this.disconnectTickSent[color] = view.secondsLeft;
      const other = opponent(color);
      const otherSlot = this.slots[other];
      if (otherSlot && otherSlot.connected && !otherSlot.bot) {
        this.transport.sendToSlot(this.id, other, {
          type: "disconnect_timer_tick",
          color,
          secondsLeft: view.secondsLeft,
        });
      }
    }
  }

  /** Ближайший момент времени, когда DO должен проснуться (для ctx.storage.setAlarm). */
  nextAlarmAt(now: number): number | null {
    if (this.closed) return null;
    const candidates: number[] = [];
    if (this.roomTtlAt !== null) candidates.push(this.roomTtlAt);
    for (const slot of [this.slots.white, this.slots.black]) {
      if (slot && !slot.connected && slot.graceDeadline !== null) {
        candidates.push(slot.graceDeadline);
        // Тик раз в секунду: иначе оставшийся игрок не увидит отсчёт.
        if (this.phase === "playing" && this.state?.status === "ongoing") {
          candidates.push(now + 1000);
        }
      }
    }
    if (this.phase === "army" && this.armyDeadline !== null) {
      candidates.push(this.armyDeadline);
    }
    if (this.phase === "playing" && this.state?.status === "ongoing" && !this.clocksPaused()) {
      if (this.botMoveAt !== null) candidates.push(this.botMoveAt);
      if (this.clock) {
        const rem = this.clock.projectedRemaining(now, this.state.turn);
        candidates.push(now + Math.max(1, rem));
        candidates.push(this.lastClockSync + this.cfg.clockSyncMs);
      }
    }
    if (candidates.length === 0) return null;
    return Math.min(...candidates);
  }

  private syncClockNow(now: number): void {
    this.lastClockSync = now;
    const view = this.clock?.view() ?? { white: 0, black: 0 };
    this.transport.broadcastRoom(this.id, {
      type: "clock_sync",
      white: view.white,
      black: view.black,
    });
  }

  /** Итоговые счётчики за партию (полуходы — из состояния движка). */
  stats(): { halfmoves: number; captures: number; casts: number } {
    return {
      halfmoves: this.state?.totalHalfmoves ?? 0,
      captures: this.captures,
      casts: this.casts,
    };
  }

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
      stats: this.stats(),
    };
    this.transport.broadcastRoom(this.id, msg);
  }

  private pendingFinish: Promise<void> | null = null;

  async waitForPendingFinish(): Promise<void> {
    if (this.pendingFinish) await this.pendingFinish;
  }

  finish(reason: string, winner: Color | null, now = Date.now()): Promise<void> | void {
    if (this.phase === "over" || this.closed) return;
    this.phase = "over";
    this.lastGameOver = { reason, winner };
    this.botMoveAt = null;
    this.armyDeadline = null;
    for (const slot of [this.slots.white, this.slots.black]) {
      if (slot) slot.graceDeadline = null;
    }

    const finalize = (outcome: RatedGameOutcome | null) => {
      this.lastRatedOutcome = outcome;
      for (const color of ["white", "black"] as const) {
        const message: ServerMessage = outcome
          ? {
              type: "game_over",
              reason,
              winner,
              stats: this.stats(),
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
          : { type: "game_over", reason, winner, stats: this.stats() };
        this.transport.sendToSlot(this.id, color, message);
      }

      if (
        this.mode === "rated" &&
        this.searchPenaltyMs > 0 &&
        this.searchPenaltyColor &&
        outcome &&
        outcome[this.searchPenaltyColor].update.delta < 0
      ) {
        const pid = this.slots[this.searchPenaltyColor]?.playerId;
        if (pid) this.transport.onRatedPenalty?.(pid, this.searchPenaltyMs);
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
      this.roomTtlAt = now + this.cfg.roomTtlMs;
    };

    // Все исходы проходят через finish: casual никогда не запускает Glicko-2.
    // Не трогаем onGameOver/историю и награды за нерейтинговую партию.
    if (this.mode !== "rated") {
      finalize(null);
      return;
    }

    if (this.transport.onRatedGame) {
      const result: "white" | "black" | "draw" = winner === null ? "draw" : winner;
      const maybePromise = this.transport.onRatedGame({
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
      if (maybePromise && typeof (maybePromise as Promise<unknown>).then === "function") {
        const p = (maybePromise as Promise<RatedGameOutcome | null>).then((outcome) => {
          finalize(outcome ?? null);
          this.pendingFinish = null;
        });
        this.pendingFinish = p;
        return p;
      }
      finalize((maybePromise as RatedGameOutcome | null) ?? null);
      return;
    }
    finalize(null);
  }

  closeRoom(): void {
    if (this.closed) return;
    this.closed = true;
    this.clearTimers();
    this.transport.onRoomClosed(this.id);
  }

  destroy(): void {
    this.closed = true;
    this.clearTimers();
  }

  private clearTimers(): void {
    this.armyDeadline = null;
    this.botMoveAt = null;
    this.roomTtlAt = null;
    for (const slot of [this.slots.white, this.slots.black]) {
      if (slot) slot.graceDeadline = null;
    }
  }

  armyPhaseLeft(now: number): number {
    if (this.phase !== "army" || this.armyDeadline === null) return 0;
    return Math.max(0, this.armyDeadline - now);
  }

  serialize(): SerializedRoom {
    return {
      id: this.id,
      phase: this.phase,
      seq: this.seq,
      state: this.state,
      initialState: this.initialState,
      armies: this.armies,
      clock: this.clock ? this.clock.serialize() : null,
      replay: this.replay,
      limit: this.limit,
      timeControl: { ...this.timeControl },
      slots: {
        white: this.slots.white ? { ...this.slots.white } : null,
        black: this.slots.black ? { ...this.slots.black } : null,
      },
      lastGameOver: this.lastGameOver ? { ...this.lastGameOver } : null,
      closed: this.closed,
      mode: this.mode,
      lastRatedOutcome: this.lastRatedOutcome,
      searchPenaltyMs: this.searchPenaltyMs,
      searchPenaltyColor: this.searchPenaltyColor,
      armyDeadline: this.armyDeadline,
      lastClockSync: this.lastClockSync,
      botMoveAt: this.botMoveAt,
      roomTtlAt: this.roomTtlAt,
      botSeqCounter: this.botSeqCounter,
      captures: this.captures,
      casts: this.casts,
    };
  }

  static restore(
    data: SerializedRoom,
    cfg: WorkerConfig,
    transport: RoomTransport,
  ): Room {
    const room = new Room(data.id, cfg, transport);
    room.phase = data.phase;
    room.seq = data.seq;
    room.state = data.state;
    room.initialState = data.initialState;
    room.armies = data.armies;
    room.clock = data.clock ? GameClock.restore(data.clock) : null;
    room.replay = data.replay ?? [];
    room.limit = data.limit;
    room.timeControl = data.timeControl;
    room.slots.white = data.slots.white;
    room.slots.black = data.slots.black;
    room.lastGameOver = data.lastGameOver;
    room.closed = data.closed;
    room.mode = data.mode;
    room.lastRatedOutcome = data.lastRatedOutcome;
    room.searchPenaltyMs = data.searchPenaltyMs;
    room.searchPenaltyColor = data.searchPenaltyColor;
    room.armyDeadline = data.armyDeadline;
    room.lastClockSync = data.lastClockSync;
    room.botMoveAt = data.botMoveAt;
    room.roomTtlAt = data.roomTtlAt;
    room.botSeqCounter = data.botSeqCounter;
    room.captures = data.captures ?? 0;
    room.casts = data.casts ?? 0;
    return room;
  }
}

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
