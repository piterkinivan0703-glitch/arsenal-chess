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
 *
 * Принципы:
 * - Сервер-авторитет: клиент шлёт только НАМЕРЕНИЯ (move/ability/resign/...),
 *   легальность проверяет движок (@arsenal/rules-engine). Клиент никогда не
 *   решает, легален ли ход.
 * - Каждое принятое действие рассылает обоим state_snapshot с монотонным seq.
 * - Ходы идемпотентны по seq: повтор (двойной тап) игнорируется сервером.
 *
 * Типы сообщений клиента и сервера зеркалятся в packages/app/src/network.ts.
 */

export type RoomPhase = "waiting" | "army" | "reveal" | "playing" | "over";

/** Вид игрока в сообщениях (без токенов и служебных полей). */
export interface PlayerView {
  name: string;
  color: Color;
  connected: boolean;
  bot: boolean;
  /** Последний принятый seq его ходов — для идемпотентности после реконнекта. */
  lastSeq: number;
  /** Этап 5: рейтинг/лига игрока в рейтинговой партии (в casual — нет). */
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
  /** Армия сразу при создании (вслепую); можно дослать army_submit. */
  army?: ArmyUnit[];
  /** Желаемый цвет; если занят — достанется другой. */
  side?: Color;
  mode?: "casual";
  timeControl?: Partial<TimeControl>;
  /** Лимит веса армии (24/36/50). */
  limit?: number;
  nickname?: string;
}

export interface RoomJoinMsg {
  type: "room_join";
  code: string;
  army?: ArmyUnit[];
  side?: Color;
  /** Лимит веса армии joining-игрока (синхронизируется с комнатой). */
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
  /** Пока поддерживается только превращение в ферзя (движок). */
  promotion?: string;
  /** Номер попытки хода от клиента; повтор seq <= lastSeq игнорируется. */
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

export interface QueueJoinMsg {
  type: "queue_join";
  mode?: "casual";
  timeControl?: Partial<TimeControl>;
  limit?: number;
  nickname?: string;
}

/**
 * Рейтинговая очередь (этап 5). Только часы и лимит рейтинга задаёт сервер:
 * вес 36, 5+3. Клиент присылает лишь идентичность.
 */
export interface RatedQueueJoinMsg {
  type: "rated_queue_join";
  /** Стабильный id рейтинга (localStorage клиента); фолбэк — по нику. */
  playerId?: string;
  nickname?: string;
}

/**
 * Косметика (этап 6): клиент присылает свой earn-only прогресс, сервер
 * сливает его со своей копией. Никаких платежей и влияния на геймплей.
 */
export interface CosmeticsSyncMsg {
  type: "cosmetics_sync";
  playerId: string;
  /** Золото (0..1 000 000). */
  gold: number;
  /** Купленные предметы (id каталога). */
  owned: string[];
  /** Экипировка: не больше одного предмета на тип. */
  equipped?: Equipped;
  /** Последний ежедневный бонус, UTC YYYY-MM-DD. */
  lastDailyBonus?: string | null;
}

/** Удаление аккаунта и всех связанных данных (Apple/Google requirement). */
export interface AccountDeleteMsg {
  type: "account_delete";
  playerId: string;
}

export type ClientMessage =
  | RoomCreateMsg
  | RoomJoinMsg
  | ArmySubmitMsg
  | MoveMsg
  | AbilityMsg
  | AbilityCancelMsg
  | { type: "resign" }
  | { type: "draw_offer" }
  | { type: "draw_accept" }
  | { type: "draw_decline" }
  | ReconnectMsg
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
  /** 6-значный код комнаты. */
  code: string;
  /** Deep link-приглашение: arsenal://join?code=XXXXXX. */
  link: string;
  /** Веб-ссылка-приглашение: https://arsenal.app/join/XXXXXX. */
  webLink: string;
  /** Токен реконнекта клиента (хранить вместе с roomId). */
  token: string;
  color: Color;
  phase: RoomPhase;
  players: PlayersView;
  timeControl: TimeControl;
  limit: number;
  /** Сколько мс даётся на army_submit (клиент показывает отсчёт). */
  armyPhaseMs: number;
  /** casual (этап 4) или rated (этап 5). */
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

export interface SnapshotMsg {
  type: "state_snapshot";
  roomId: string;
  /** Монотонный номер состояния в комнате. */
  seq: number;
  phase: RoomPhase;
  state: GameState;
  events: GameEvent[];
  /** Остаток часов в мс (white/black). */
  clock: { white: number; black: number };
  /** Отложенные касты каждой стороны (сборка хода). */
  pending: Record<Color, Cast[]>;
  players: PlayersView;
}

export interface ClockSyncMsg {
  type: "clock_sync";
  white: number;
  black: number;
}

/** Изменение рейтинга игрока в финальном оверлее (этап 5). */
export interface RatingDeltaView {
  before: number;
  after: number;
  delta: number;
  /** Лига после партии; null — калибровка. */
  newLeague: League | null;
}

export interface GameOverMsg {
  type: "game_over";
  reason: string;
  winner: Color | null;
  /** Рейтинг (Glicko-2) — только в rated-партии; дельта с точки зрения получателя. */
  ratingDelta?: number;
  rating?: RatingDeltaView;
  /** Изменения обоих игроков (для оверлея «Соперник: 1540 (+12)»). */
  ratings?: Partial<Record<Color, RatingDeltaView>>;
  /** Штраф поиска после выхода из rated-партии, мс от момента (для UI). */
  searchPenaltyMs?: number;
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
  /** Текущее окно поиска по рейтингу (±200 → ±400 → ±600). */
  window?: number;
  /** Для status=blocked: момент окончания штрафа поиска (epoch ms). */
  blockedUntil?: number;
  message?: string;
}

export interface ReconnectedMsg {
  type: "reconnected";
  roomId: string;
  code: string;
  color: Color;
  phase: RoomPhase;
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

/** Профиль игрока (экран Profile). */
export interface ProfileMsg {
  type: "profile";
  playerId: string;
  nickname: string;
  rating: number;
  ratingDeviation: number;
  volatility: number;
  ratedGamesCount: number;
  /** Лига; null — калибровка. */
  league: League | null;
  /** Прогресс калибровки 0..1 (10 партий). */
  calibrationProgress: number;
  winrate: number;
  games: number;
  /** Точки графика рейтинга: [epoch ms, rating]. */
  ratingHistory: Array<[number, number]>;
  /** Последние 20 партий. */
  history: Array<{
    id: string;
    createdAt: string;
    outcome: "win" | "loss" | "draw";
    reason: string;
    opponent: { id: string; nickname: string; rating: number };
    ratingBefore: number;
    ratingAfter: number;
    ratingDelta: number;
    /** Дамп реплея ({turns, finalState, catalogVersion}) для ReplayViewer. */
    replay: unknown;
  }>;
  season: { id: string; name: string; endDate: string };
  /** Награда за прошлый сезон (если игрок был отмечен). */
  lastSeasonReward?: {
    seasonId: string;
    league: string;
    title: string;
    banner: string;
    rating: number;
  } | null;
}

/** Строка лидерборда. */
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
  /** Друзья — заглушка: соперники из последних партий. */
  friends: LeaderboardEntryView[];
  /** Строка текущего игрока (если передан playerId). */
  me: LeaderboardEntryView | null;
  meRank: number | null;
}

export interface SeasonStateMsg {
  type: "season_state";
  season: { id: string; name: string; startDate: string; endDate: string; active: boolean };
  /** Награда за прошлый сезон (если есть). */
  reward: { seasonId: string; league: League; title: string; banner: string } | null;
}

/** Аккаунт косметики после слияния (этап 6). */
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
  | ArmyRevealMsg
  | SnapshotMsg
  | ClockSyncMsg
  | GameOverMsg
  | ErrorMsg
  | QueueUpdateMsg
  | ReconnectedMsg
  | { type: "pong"; t: number }
  | { type: "player_disconnected"; color: Color; graceSec: number }
  | { type: "player_reconnected"; color: Color }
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

/** playerId: 1..64 символов [A-Za-z0-9_.:-]; null — невалидный, "" — не задан. */
function normalizeWirePlayerId(v: unknown): string | null {
  if (v === undefined) return "";
  if (typeof v !== "string") return null;
  const trimmed = v.trim();
  if (trimmed.length === 0) return "";
  if (trimmed.length > MAX_ID || !/^[A-Za-z0-9_.:-]+$/.test(trimmed)) return null;
  return trimmed;
}

/**
 * Строгий разбор произвольного JSON в типизированное клиентское сообщение.
 * Семантика (легальность ходов, состав армии) проверяется движком позже;
 * здесь — только форма.
 */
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
    case "move": {
      if (!isSquare(input.from) || !isSquare(input.to)) {
        return fail("BAD_REQUEST", "Ход задаётся клетками вида «e2».");
      }
      if (!isSeq(input.seq)) return fail("BAD_REQUEST", "Поле seq — целое число > 0.");
      if (input.promotion !== undefined && input.promotion !== "queen") {
        return fail("UNSUPPORTED_PROMOTION", "Поддерживается только превращение в ферзя.");
      }
      return {
        ok: true,
        msg: {
          type: "move",
          from: input.from,
          to: input.to,
          ...(input.promotion === "queen" ? { promotion: "queen" } : {}),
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
    case "resign":
    case "draw_offer":
    case "draw_accept":
    case "draw_decline":
    case "rematch_request":
    case "queue_cancel":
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

/** Разбор «сырой» строки из сокета. */
export function parseClientMessageJson(raw: string): ParseResult {
  let input: unknown;
  try {
    input = JSON.parse(raw);
  } catch {
    return fail("BAD_JSON", "Сообщение не является корректным JSON.");
  }
  return parseClientMessage(input);
}