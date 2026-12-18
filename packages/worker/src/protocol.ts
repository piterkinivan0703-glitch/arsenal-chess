import type {
  Armies,
  ArmyUnit,
  Cast,
  Color,
  Direction,
  GameEvent,
  GameState,
} from "@arsenal/rules-engine";
import type { BotLevel } from "@arsenal/bot";
import type { League } from "@arsenal/rating";
import type { CosmeticType, Equipped } from "@arsenal/cosmetics";
import type { TimeControl } from "./config";

/**
 * Протокол «Арсенал» (онлайн). JSON-сообщения поверх WebSocket.
 * Полностью совместим с packages/app/src/network.ts (изменения протокола запрещены).
 */

export type RoomPhase = "waiting" | "army" | "reveal" | "playing" | "over";

export interface PlayerView {
  name: string;
  ready?: boolean;
  botLevel?: BotLevel;
  color: Color;
  connected: boolean;
  bot: boolean;
  lastSeq: number;
  rating?: number;
  league?: League | null;
  ratingDeviation?: number;
  ratedGamesCount?: number;
}

export type PlayersView = Record<Color, PlayerView | null>;

// ————————————————————————————————————————————————
// client → server
// ————————————————————————————————————————————————

export interface RoomCreateMsg {
  type: "room_create";
  army?: ArmyUnit[];
  side?: Color;
  mode?: "casual";
  timeControl?: Partial<TimeControl>;
  limit?: number;
  nickname?: string;
}

export interface RoomJoinMsg {
  type: "room_join";
  code: string;
  army?: ArmyUnit[];
  side?: Color;
  limit?: number;
  nickname?: string;
}

export interface ArmySubmitMsg {
  type: "army_submit";
  army: ArmyUnit[];
  limit?: number;
}

export interface MoveMsg {
  type: "move";
  from: string;
  to: string;
  promotion?: "queen";
  promotionPiece?: "bishop" | "knight" | "rook" | "queen";
  seq: number;
}

export interface AbilityMsg {
  type: "ability";
  figureId: string;
  target?: string;
  direction?: Direction;
}

export interface AbilityCancelMsg {
  type: "ability_cancel";
  index: number;
}

export interface ReconnectMsg {
  type: "reconnect";
  roomId: string;
  token: string;
}

/**
 * Запрос текущего состояния партии.
 *
 * Нужен клиенту при входе на экран партии: `state_snapshot` рассылается
 * в момент старта игры, но экран онлайн-партии монтируется позже (после
 * анимации раскрытия армий, ~1.8 с). Без запроса первый снимок терялся и
 * игрок навсегда оставался на экране «Синхронизация с сервером…».
 */
export interface StateRequestMsg {
  type: "state_request";
}

export interface QueueJoinMsg {
  type: "queue_join";
  mode?: "casual";
  timeControl?: Partial<TimeControl>;
  limit?: number;
  nickname?: string;
}

export interface RatedQueueJoinMsg {
  type: "rated_queue_join";
  playerId?: string;
  nickname?: string;
}

export interface CosmeticsSyncMsg {
  type: "cosmetics_sync";
  playerId: string;
  gold: number;
  owned: string[];
  equipped?: Equipped;
  lastDailyBonus?: string | null;
}

export interface AccountDeleteMsg {
  type: "account_delete";
  playerId: string;
}

export type ClientMessage =
  | RoomCreateMsg
  | RoomJoinMsg
  | ArmySubmitMsg
  | { type: "army_unready" }
  | { type: "game_exit" }
  | { type: "game_return" }
  | MoveMsg
  | { type: "turn_commit"; seq: number }
  | AbilityMsg
  | AbilityCancelMsg
  | { type: "resign" }
  | { type: "draw_offer" }
  | { type: "draw_accept" }
  | { type: "draw_decline" }
  | ReconnectMsg
  | StateRequestMsg
  | { type: "rematch_request" }
  | QueueJoinMsg
  | RatedQueueJoinMsg
  | { type: "queue_cancel" }
  | { type: "profile_request"; playerId: string }
  | { type: "leaderboard_request"; seasonId?: string }
  | { type: "rating_history_request"; playerId: string }
  | CosmeticsSyncMsg
  | AccountDeleteMsg
  | { type: "ping" };

// ————————————————————————————————————————————————
// server → client
// ————————————————————————————————————————————————

export interface RoomReadyMsg {
  type: "room_ready";
  roomId: string;
  code: string;
  link: string;
  webLink: string;
  token: string;
  color: Color;
  phase: RoomPhase;
  players: PlayersView;
  timeControl: TimeControl;
  limit: number;
  armyPhaseMs: number;
  mode?: "casual" | "rated";
}

export interface RoomUpdateMsg {
  type: "room_update";
  phase: RoomPhase;
  players: PlayersView;
}

export interface ArmyRevealMsg {
  type: "army_reveal";
  armies: Armies;
  catalogVersion: string;
}

/**
 * Счётчики за партию (аддитивное поле снимка и game_over).
 *
 * Клиент раньше показывал в модалке конца игры захардкоженные нули для
 * взятий и кастов, а «полуходов» — без пояснения. Теперь сервер ведёт
 * счётчики сам и отдаёт их готовыми.
 */
export interface GameStats {
  /** Полуходов всего (ход белых + ход чёрных = 2). */
  halfmoves: number;
  /** Взятий за партию (обе стороны). */
  captures: number;
  /** Активированных способностей за партию (обе стороны). */
  casts: number;
}

export interface SnapshotMsg {
  type: "state_snapshot";
  roomId: string;
  seq: number;
  phase: RoomPhase;
  state: GameState;
  events: GameEvent[];
  clock: { white: number; black: number };
  pending: Record<Color, Cast[]>;
  players: PlayersView;
  /** Аддитивно: счётчики за партию. */
  stats?: GameStats;
}

/** A reversible, server-validated ability draft; final move remains authoritative. */
export interface ActionUpdateMsg {
  type: "action_update";
  action: "useAbility" | "cancelAbility";
  color: Color;
  state: GameState;
  previous: GameState;
  events: GameEvent[];
}

export interface ClockSyncMsg {
  type: "clock_sync";
  white: number;
  black: number;
}

export interface RatingDeltaView {
  before: number;
  after: number;
  delta: number;
  newLeague: League | null;
}

export interface GameOverMsg {
  type: "game_over";
  reason: string;
  winner: Color | null;
  ratingDelta?: number;
  rating?: RatingDeltaView;
  ratings?: Partial<Record<Color, RatingDeltaView>>;
  searchPenaltyMs?: number;
  /** Аддитивно: итоговые счётчики за партию. */
  stats?: GameStats;
}

export interface ErrorMsg {
  type: "error";
  code: string;
  message: string;
}

export interface QueueUpdateMsg {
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

export interface ReconnectedMsg {
  type: "reconnected";
  roomId: string;
  code: string;
  color: Color;
  phase: RoomPhase;
  mode?: "casual" | "rated";
  players: PlayersView;
  timeControl: TimeControl;
  limit: number;
  seq: number;
  state: GameState | null;
  events: GameEvent[];
  clock: { white: number; black: number };
  pending: Record<Color, Cast[]>;
  armies: Armies | null;
  gameOver: { reason: string; winner: Color | null } | null;
}

export interface ProfileMsg {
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
  history: Array<{
    id: string;
    createdAt: string;
    outcome: "win" | "loss" | "draw";
    reason: string;
    opponent: { id: string; nickname: string; rating: number };
    ratingBefore: number;
    ratingAfter: number;
    ratingDelta: number;
    replay: unknown;
  }>;
  season: { id: string; name: string; endDate: string };
  lastSeasonReward?: {
    seasonId: string;
    league: string;
    title: string;
    banner: string;
    rating: number;
  } | null;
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

export interface LeaderboardMsg {
  type: "leaderboard";
  season: { id: string; name: string; endDate: string };
  top: LeaderboardEntryView[];
  friends: LeaderboardEntryView[];
  me: LeaderboardEntryView | null;
  meRank: number | null;
}

export interface SeasonStateMsg {
  type: "season_state";
  season: { id: string; name: string; startDate: string; endDate: string; active: boolean };
  reward: { seasonId: string; league: League; title: string; banner: string } | null;
}

export interface CosmeticsMsg {
  type: "cosmetics";
  playerId: string;
  gold: number;
  owned: string[];
  equipped: Equipped;
  lastDailyBonus: string | null;
}

export type ServerMessage =
  | RoomReadyMsg
  | RoomUpdateMsg
  | { type: "return_wait"; deadline: number }
  | ArmyRevealMsg
  | SnapshotMsg
  | ActionUpdateMsg
  | ClockSyncMsg
  | GameOverMsg
  | ErrorMsg
  | QueueUpdateMsg
  | ReconnectedMsg
  | { type: "pong"; t: number }
  | { type: "player_disconnected"; color: Color; graceSec: number }
  | { type: "player_reconnected"; color: Color }
  /**
   * Соперник окончательно покинул лобби ДО начала партии.
   *
   * В отличие от `player_disconnected` (обрыв связи с грейс-периодом),
   * это финальный выход: комната закрывается, возвращаться некуда.
   * `reason: "exit"` — игрок ушёл сам (кнопка «Выйти»/закрыл вкладку).
   */
  | { type: "player_left"; color: Color; reason: "exit" }
  /**
   * Отсчёт до технического поражения отключившегося игрока.
   *
   * Таймер — отображение уже существующей серверной механики грейс-периода
   * (`RECONNECT_GRACE_MS`, по умолчанию 60 с), а не новая логика поражения:
   * истечение срока закрывает партию существующим `finish("disconnect")`.
   *
   * `color` — кто отключился (получатель всегда его соперник),
   * `secondsLeft` — сколько осталось до техпоражения, 0 — истекает.
   */
  | { type: "disconnect_timer_tick"; color: Color; secondsLeft: number }
  | { type: "draw_offer"; color: Color }
  | { type: "draw_declined"; color: Color }
  | { type: "rematch_offer"; color: Color }
  | ProfileMsg
  | LeaderboardMsg
  | SeasonStateMsg
  | CosmeticsMsg
  | { type: "account_deleted"; playerId: string };

// ————————————————————————————————————————————————
// Парсинг и валидация формы входящих сообщений
// ————————————————————————————————————————————————

const SQUARE_RE = /^[a-h][1-8]$/;
const DIRECTIONS: readonly string[] = ["N", "E", "S", "W"];
const CODE_RE = /^\d{6}$/;
const MAX_NICK = 32;
const MAX_ARMY = 16;
const MAX_ID = 64;
const MAX_OWNED = 64;
const MAX_GOLD = 1_000_000;
const COSMETIC_TYPE_SET: ReadonlySet<string> = new Set<CosmeticType>([
  "board_skin",
  "figure_skin",
  "capture_effect",
  "emoji_pack",
]);
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

export type ParseResult =
  | { ok: true; msg: ClientMessage }
  | { ok: false; code: string; message: string };

function fail(code: string, message: string): ParseResult {
  return { ok: false, code, message };
}

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function isSquare(v: unknown): v is string {
  return typeof v === "string" && SQUARE_RE.test(v);
}

function isColor(v: unknown): v is Color {
  return v === "white" || v === "black";
}

function isDirection(v: unknown): v is Direction {
  return typeof v === "string" && DIRECTIONS.includes(v);
}

function isSeq(v: unknown): v is number {
  return typeof v === "number" && Number.isInteger(v) && v > 0 && v <= 2 ** 31 - 1;
}

function parseArmy(v: unknown): ArmyUnit[] | null {
  if (!Array.isArray(v) || v.length < 1 || v.length > MAX_ARMY) return null;
  const out: ArmyUnit[] = [];
  for (const item of v) {
    if (!isObj(item)) return null;
    const type = item.type;
    const square = item.square;
    if (typeof type !== "string" || type.length === 0 || type.length > MAX_ID) return null;
    if (!isSquare(square)) return null;
    out.push({ type, square });
  }
  return out;
}

function parseNickname(v: unknown): string | undefined {
  if (v === undefined) return undefined;
  if (typeof v !== "string") return null as unknown as undefined;
  const trimmed = v.trim().slice(0, MAX_NICK);
  return trimmed.length > 0 ? trimmed : undefined;
}

function parseLimit(v: unknown): number | undefined {
  if (v === undefined) return undefined;
  if (typeof v !== "number" || !Number.isInteger(v) || v < 1 || v > 1000) {
    return null as unknown as undefined;
  }
  return v;
}

function normalizeWirePlayerId(v: unknown): string | null {
  if (v === undefined) return "";
  if (typeof v !== "string") return null;
  const trimmed = v.trim();
  if (trimmed.length === 0) return "";
  if (trimmed.length > MAX_ID || !/^[A-Za-z0-9_.:-]+$/.test(trimmed)) return null;
  return trimmed;
}

export function parseClientMessage(input: unknown): ParseResult {
  if (!isObj(input)) return fail("BAD_REQUEST", "Сообщение должно быть JSON-объектом.");
  const type = input.type;
  if (typeof type !== "string") return fail("BAD_REQUEST", "Поле type обязательно.");

  switch (type) {
    case "room_create": {
      const side = input.side === undefined ? undefined : isColor(input.side) ? input.side : null;
      if (side === null) return fail("BAD_REQUEST", "Некорректный side.");
      const army = input.army === undefined ? undefined : parseArmy(input.army);
      if (input.army !== undefined && army === null) {
        return fail("BAD_ARMY", "Некорректный массив army.");
      }
      const mode = input.mode === undefined ? "casual" : input.mode;
      if (mode !== "casual") return fail("UNSUPPORTED_MODE", "Пока поддерживается только режим casual.");
      const timeControl =
        input.timeControl === undefined
          ? undefined
          : isObj(input.timeControl)
            ? (input.timeControl as Partial<TimeControl>)
            : null;
      if (timeControl === null) return fail("BAD_REQUEST", "Некорректный timeControl.");
      const limit = input.limit === undefined ? undefined : parseLimit(input.limit);
      if (limit === null) return fail("BAD_REQUEST", "Некорректный limit.");
      const nickname = parseNickname(input.nickname);
      if (nickname === undefined && input.nickname !== undefined) {
        return fail("BAD_REQUEST", "Некорректный nickname.");
      }
      return {
        ok: true,
        msg: {
          type: "room_create",
          ...(army ? { army } : {}),
          ...(side ? { side } : {}),
          mode: "casual",
          ...(timeControl ? { timeControl } : {}),
          ...(limit !== undefined ? { limit } : {}),
          ...(nickname ? { nickname } : {}),
        },
      };
    }
    case "room_join": {
      if (typeof input.code !== "string" || !CODE_RE.test(input.code)) {
        return fail("INVALID_CODE", "Код комнаты — ровно 6 цифр.");
      }
      const side = input.side === undefined ? undefined : isColor(input.side) ? input.side : null;
      if (side === null) return fail("BAD_REQUEST", "Некорректный side.");
      const army = input.army === undefined ? undefined : parseArmy(input.army);
      if (input.army !== undefined && army === null) {
        return fail("BAD_ARMY", "Некорректный массив army.");
      }
      const limit = input.limit === undefined ? undefined : parseLimit(input.limit);
      if (limit === null) return fail("BAD_REQUEST", "Некорректный limit.");
      const nickname = parseNickname(input.nickname);
      if (nickname === undefined && input.nickname !== undefined) {
        return fail("BAD_REQUEST", "Некорректный nickname.");
      }
      return {
        ok: true,
        msg: {
          type: "room_join",
          code: input.code,
          ...(army ? { army } : {}),
          ...(side ? { side } : {}),
          ...(limit !== undefined ? { limit } : {}),
          ...(nickname ? { nickname } : {}),
        },
      };
    }
    case "army_submit": {
      const army = parseArmy(input.army);
      if (army === null) return fail("BAD_ARMY", "Некорректный массив army (1..16 фигур).");
      const limit = input.limit === undefined ? undefined : parseLimit(input.limit);
      if (limit === null) return fail("BAD_REQUEST", "Некорректный limit.");
      return { ok: true, msg: { type: "army_submit", army, ...(limit !== undefined ? { limit } : {}) } };
    }
    case "turn_commit": {
      if (!isSeq(input.seq)) return fail("BAD_REQUEST", "Поле seq — целое число > 0.");
      return { ok: true, msg: { type: "turn_commit", seq: input.seq } };
    }
    case "move": {
      if (!isSquare(input.from) || !isSquare(input.to)) {
        return fail("BAD_REQUEST", "Ход задаётся клетками вида «e2».");
      }
      if (!isSeq(input.seq)) return fail("BAD_REQUEST", "Поле seq — целое число > 0.");
      if (input.promotionPiece !== undefined && (typeof input.promotionPiece !== "string" || !["bishop", "knight", "rook", "queen"].includes(input.promotionPiece))) {
        return fail("UNSUPPORTED_PROMOTION", "Некорректное превращение пешки.");
      }
      if (input.promotion !== undefined && input.promotion !== "queen") {
        return fail("UNSUPPORTED_PROMOTION", "Поддерживается только превращение в ферзя.");
      }
      return {
        ok: true,
        msg: {
          type: "move",
          from: input.from,
          to: input.to,
          ...(input.promotion === "queen" ? { promotion: "queen" as const } : {}),
          ...(input.promotionPiece !== undefined ? { promotionPiece: input.promotionPiece as "bishop" | "knight" | "rook" | "queen" } : {}),
          seq: input.seq,
        },
      };
    }
    case "ability": {
      if (typeof input.figureId !== "string" || input.figureId.length === 0 || input.figureId.length > MAX_ID) {
        return fail("BAD_REQUEST", "Некорректный figureId.");
      }
      if (input.target !== undefined && !isSquare(input.target)) {
        return fail("BAD_REQUEST", "Некорректная клетка цели.");
      }
      if (input.direction !== undefined && !isDirection(input.direction)) {
        return fail("BAD_REQUEST", "Некорректное направление.");
      }
      if (input.target === undefined && input.direction === undefined) {
        return fail("BAD_REQUEST", "Нужна цель или направление.");
      }
      return {
        ok: true,
        msg: {
          type: "ability",
          figureId: input.figureId,
          ...(input.target !== undefined ? { target: input.target } : {}),
          ...(input.direction !== undefined ? { direction: input.direction } : {}),
        },
      };
    }
    case "ability_cancel": {
      if (typeof input.index !== "number" || !Number.isInteger(input.index) || input.index < 0 || input.index > 2) {
        return fail("BAD_REQUEST", "Некорректный индекс каста.");
      }
      return { ok: true, msg: { type: "ability_cancel", index: input.index } };
    }
    case "army_unready":
    case "game_exit":
    case "game_return":
    case "resign":
    case "draw_offer":
    case "draw_accept":
    case "draw_decline":
    case "rematch_request":
    case "queue_cancel":
    case "state_request":
    case "ping":
      return { ok: true, msg: { type } };
    case "reconnect": {
      if (typeof input.roomId !== "string" || input.roomId.length === 0 || input.roomId.length > MAX_ID) {
        return fail("BAD_REQUEST", "Некорректный roomId.");
      }
      if (typeof input.token !== "string" || input.token.length === 0 || input.token.length > 512) {
        return fail("BAD_TOKEN", "Некорректный токен реконнекта.");
      }
      return { ok: true, msg: { type: "reconnect", roomId: input.roomId, token: input.token } };
    }
    case "queue_join": {
      const mode = input.mode === undefined ? "casual" : input.mode;
      if (mode !== "casual") return fail("UNSUPPORTED_MODE", "Пока поддерживается только режим casual.");
      const timeControl =
        input.timeControl === undefined
          ? undefined
          : isObj(input.timeControl)
            ? (input.timeControl as Partial<TimeControl>)
            : null;
      if (timeControl === null) return fail("BAD_REQUEST", "Некорректный timeControl.");
      const limit = input.limit === undefined ? undefined : parseLimit(input.limit);
      if (limit === null) return fail("BAD_REQUEST", "Некорректный limit.");
      const nickname = parseNickname(input.nickname);
      if (nickname === undefined && input.nickname !== undefined) {
        return fail("BAD_REQUEST", "Некорректный nickname.");
      }
      return {
        ok: true,
        msg: {
          type: "queue_join",
          mode: "casual",
          ...(timeControl ? { timeControl } : {}),
          ...(limit !== undefined ? { limit } : {}),
          ...(nickname ? { nickname } : {}),
        },
      };
    }
    case "rated_queue_join": {
      const nickname = parseNickname(input.nickname);
      if (nickname === undefined && input.nickname !== undefined) {
        return fail("BAD_REQUEST", "Некорректный nickname.");
      }
      const playerId = normalizeWirePlayerId(input.playerId);
      if (playerId === null) return fail("BAD_REQUEST", "Некорректный playerId.");
      return {
        ok: true,
        msg: {
          type: "rated_queue_join",
          ...(playerId ? { playerId } : {}),
          ...(nickname ? { nickname } : {}),
        },
      };
    }
    case "cosmetics_sync": {
      const playerId = normalizeWirePlayerId(input.playerId);
      if (!playerId) return fail("BAD_REQUEST", "Нужен корректный playerId.");
      if (
        typeof input.gold !== "number" ||
        !Number.isFinite(input.gold) ||
        input.gold < 0 ||
        input.gold > MAX_GOLD
      ) {
        return fail("BAD_REQUEST", "Некорректное gold.");
      }
      if (!Array.isArray(input.owned) || input.owned.length > MAX_OWNED) {
        return fail("BAD_REQUEST", "owned — массив до 64 предметов.");
      }
      const owned: string[] = [];
      for (const value of input.owned) {
        if (typeof value !== "string" || value.length === 0 || value.length > MAX_ID) {
          return fail("BAD_REQUEST", "Некорректный id предмета.");
        }
        if (!owned.includes(value)) owned.push(value);
      }
      const equipped: Equipped = {};
      if (input.equipped !== undefined) {
        if (!isObj(input.equipped)) return fail("BAD_REQUEST", "Некорректный equipped.");
        for (const [type, value] of Object.entries(input.equipped)) {
          if (!COSMETIC_TYPE_SET.has(type)) {
            return fail("BAD_REQUEST", "Неизвестный тип косметики.");
          }
          if (typeof value !== "string" || value.length === 0 || value.length > MAX_ID) {
            return fail("BAD_REQUEST", "Некорректный id экипировки.");
          }
          equipped[type as CosmeticType] = value;
        }
      }
      const lastDailyBonus = input.lastDailyBonus;
      if (
        lastDailyBonus !== undefined &&
        lastDailyBonus !== null &&
        (typeof lastDailyBonus !== "string" || !DAY_RE.test(lastDailyBonus))
      ) {
        return fail("BAD_REQUEST", "lastDailyBonus — дата YYYY-MM-DD или null.");
      }
      return {
        ok: true,
        msg: {
          type: "cosmetics_sync",
          playerId,
          gold: Math.floor(input.gold),
          owned,
          equipped,
          ...(lastDailyBonus !== undefined ? { lastDailyBonus } : {}),
        },
      };
    }
    case "account_delete": {
      const playerId = normalizeWirePlayerId(input.playerId);
      if (!playerId) return fail("BAD_REQUEST", "Нужен корректный playerId.");
      return { ok: true, msg: { type: "account_delete", playerId } };
    }
    case "profile_request":
    case "rating_history_request": {
      const playerId = normalizeWirePlayerId(input.playerId);
      if (!playerId) return fail("BAD_REQUEST", "Нужен playerId.");
      return { ok: true, msg: { type, playerId } };
    }
    case "leaderboard_request": {
      const seasonId = input.seasonId;
      if (seasonId !== undefined && (typeof seasonId !== "string" || seasonId.length === 0 || seasonId.length > MAX_ID)) {
        return fail("BAD_REQUEST", "Некорректный seasonId.");
      }
      return {
        ok: true,
        msg: { type: "leaderboard_request", ...(seasonId ? { seasonId } : {}) },
      };
    }
    default:
      return fail("UNKNOWN_MESSAGE", `Неизвестный тип сообщения: ${type.slice(0, 32)}.`);
  }
}

export function parseClientMessageJson(raw: string): ParseResult {
  let input: unknown;
  try {
    input = JSON.parse(raw);
  } catch {
    return fail("BAD_JSON", "Сообщение не является корректным JSON.");
  }
  return parseClientMessage(input);
}
