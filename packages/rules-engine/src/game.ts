import { defaultCatalog } from "@arsenal/catalog";
import type { Catalog } from "@arsenal/catalog";
import { breathZone, isValidSquare, parseSquare } from "./board";
import { applyCast, listCastsForState } from "./casts";
import { getPieceDef, pseudoMoves } from "./moves";
import { effectiveAbilities, startingPhaseOf } from "./phases";
import { hashState } from "./serialize";
import { isFrozenThisTurn, isInCheck } from "./threats";
import { cloneState, DEFAULT_MAX_HALFMOVES, opponent } from "./types";
import type {
  ApplyTurnResult,
  Cast,
  Color,
  EngineOptions,
  GameEvent,
  GameState,
  Move,
  Piece,
  Turn,
  TurnError,
} from "./types";

export class ArmyValidationError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "ArmyValidationError";
    this.code = code;
  }
}

export interface ArmyUnit {
  type: string;
  square: string;
}

export interface Armies {
  white: ArmyUnit[];
  black: ArmyUnit[];
}

export interface CreateGameOptions {
  weightLimit: number;
  catalog?: Catalog;
  /** Жёсткий лимит партии в полуходах (пишется в состояние, по умолчанию 180, D22). */
  maxHalfmoves?: number;
}

function colorName(color: Color): string {
  return color === "white" ? "белых" : "чёрных";
}

/** Валидация армии для createGame. Пустой список = армия валидна. */
export function validateArmy(
  units: ArmyUnit[],
  color: Color,
  weightLimit: number,
  catalog: Catalog,
): { code: string; message: string }[] {
  const errors: { code: string; message: string }[] = [];
  const who = colorName(color);
  if (units.length < 8) {
    errors.push({
      code: "TOO_FEW_UNITS",
      message: `Армия ${who}: минимум 8 юнитов, получено ${units.length}.`,
    });
  }
  if (units.length > 16) {
    errors.push({
      code: "TOO_MANY_UNITS",
      message: `Армия ${who}: максимум 16 юнитов, получено ${units.length}.`,
    });
  }
  const commanders = units.filter((u) => u.type === "commander").length;
  if (commanders === 0) {
    errors.push({ code: "MISSING_COMMANDER", message: `Армия ${who}: отсутствует командир.` });
  }
  if (commanders > 1) {
    errors.push({
      code: "MULTIPLE_COMMANDERS",
      message: `Армия ${who}: должен быть ровно один командир.`,
    });
  }
  let weight = 0;
  let crystals = 0;
  let heavy = 0;
  const seen = new Set<string>();
  for (const u of units) {
    const def = getPieceDef(catalog, u.type);
    if (!def) {
      errors.push({
        code: "UNKNOWN_PIECE",
        message: `Армия ${who}: неизвестный тип фигуры «${u.type}».`,
      });
      continue;
    }
    weight += def.weight;
    if (u.type === "manaCrystal") crystals += 1;
    if (def.weight >= 8) heavy += 1;
    if (!isValidSquare(u.square)) {
      errors.push({
        code: "INVALID_SQUARE",
        message: `Армия ${who}: некорректная клетка «${u.square}».`,
      });
      continue;
    }
    if (seen.has(u.square)) {
      errors.push({
        code: "OVERLAPPING_SQUARES",
        message: `Армия ${who}: клетка ${u.square} занята дважды.`,
      });
    }
    seen.add(u.square);
    const pos = parseSquare(u.square)!;
    const inZone = color === "white" ? pos.rank <= 1 : pos.rank >= 6;
    if (!inZone) {
      errors.push({
        code: "OUTSIDE_START_ZONE",
        message: `Армия ${who}: фигура на ${u.square} вне стартовой зоны.`,
      });
    }
  }
  if (weight > weightLimit) {
    errors.push({
      code: "WEIGHT_EXCEEDED",
      message: `Армия ${who}: суммарный вес ${weight} превышает лимит ${weightLimit}.`,
    });
  }
  if (crystals > 1) {
    errors.push({
      code: "TOO_MANY_CRYSTALS",
      message: `Армия ${who}: не более одного кристалла маны.`,
    });
  }
  if (heavy > 1) {
    errors.push({
      code: "TOO_MANY_HEAVY",
      message: `Армия ${who}: не более одной фигуры с весом ≥ 8.`,
    });
  }
  return errors;
}

/** Начало хода: доход маны → тик КД → декремент заморозок. Мутирует клон. */
function startOfTurn(state: GameState): GameEvent[] {
  const color = state.turn;
  const events: GameEvent[] = [];
  state.frozenThisTurn = [];
  const crystals = state.pieces.filter(
    (p) => p.color === color && p.type === "manaCrystal",
  ).length;
  const before = state.mana[color];
  // Базовый доход — 1 мана за ход (было 2), кристаллы добавляют по +1.
  state.mana[color] = Math.min(10, before + 1 + crystals);
  events.push({ type: "manaGain", color, amount: state.mana[color] - before });
  for (const p of state.pieces) {
    if (p.color !== color) continue;
    for (const k of Object.keys(p.cooldowns)) {
      p.cooldowns[k] = Math.max(0, (p.cooldowns[k] ?? 0) - 1);
    }
    if (p.frozen > 0) {
      p.frozen -= 1;
      state.frozenThisTurn.push(p.id);
    }
  }
  state.turnNumber[color] += 1;
  return events;
}

export function createGame(armies: Armies, options: CreateGameOptions): GameState {
  const catalog = options.catalog ?? defaultCatalog;
  const errors = [
    ...validateArmy(armies.white, "white", options.weightLimit, catalog),
    ...validateArmy(armies.black, "black", options.weightLimit, catalog),
  ];
  if (errors.length > 0) {
    const first = errors[0]!;
    throw new ArmyValidationError(first.code, first.message);
  }
  const pieces: Piece[] = [];
  const addArmy = (units: ArmyUnit[], color: Color): void => {
    units.forEach((u, i) => {
      const phase = startingPhaseOf(catalog, u.type);
      pieces.push({
        id: `${color === "white" ? "w" : "b"}${i + 1}`,
        type: u.type,
        color,
        square: u.square,
        shield: u.type === "shieldbearer",
        frozen: 0,
        cooldowns: {},
        ...(phase !== undefined ? { phase } : {}),
      });
    });
  };
  addArmy(armies.white, "white");
  addArmy(armies.black, "black");
  const state: GameState = {
    pieces,
    capturedPieces: {white: [], black: []},
    turn: "white",
    mana: { white: 0, black: 0 },
    halfmoveClock: 0,
    totalHalfmoves: 0,
    maxHalfmoves: options.maxHalfmoves ?? DEFAULT_MAX_HALFMOVES,
    turnNumber: { white: 0, black: 0 },
    frozenThisTurn: [],
    history: [],
    status: "ongoing",
    winner: null,
    catalogVersion: catalog.version,
  };
  startOfTurn(state);
  state.history = [hashState(state)];
  return state;
}

export interface TestPieceSpec {
  id?: string;
  type: string;
  color: Color;
  square: string;
  shield?: boolean;
  frozen?: number;
  cooldowns?: Record<string, number>;
  /** Явная фаза многофазной фигуры (по умолчанию — стартовая фаза каталога). */
  phase?: number;
}

export interface TestStateOptions {
  turn?: Color;
  mana?: Partial<Record<Color, number>>;
  halfmoveClock?: number;
  totalHalfmoves?: number;
  maxHalfmoves?: number;
  turnNumber?: Partial<Record<Color, number>>;
  frozenThisTurn?: string[];
  catalog?: Catalog;
}

/** Произвольная позиция для тестов/sandbox. Эффекты начала хода НЕ применяются. */
export function createTestState(specs: TestPieceSpec[], options: TestStateOptions = {}): GameState {
  const catalog = options.catalog ?? defaultCatalog;
  const pieces: Piece[] = specs.map((s, i) => {
    const phase = s.phase ?? startingPhaseOf(catalog, s.type);
    return {
      id: s.id ?? `${s.color}-${s.type}-${s.square}-${i}`,
      type: s.type,
      color: s.color,
      square: s.square,
      shield: s.shield ?? false,
      frozen: s.frozen ?? 0,
      cooldowns: { ...(s.cooldowns ?? {}) },
      ...(phase !== undefined ? { phase } : {}),
    };
  });
  const state: GameState = {
    pieces,
    capturedPieces: {white: [], black: []},
    turn: options.turn ?? "white",
    mana: { white: options.mana?.white ?? 0, black: options.mana?.black ?? 0 },
    halfmoveClock: options.halfmoveClock ?? 0,
    totalHalfmoves: options.totalHalfmoves ?? 0,
    maxHalfmoves: options.maxHalfmoves ?? DEFAULT_MAX_HALFMOVES,
    turnNumber: { white: options.turnNumber?.white ?? 1, black: options.turnNumber?.black ?? 1 },
    frozenThisTurn: [...(options.frozenThisTurn ?? [])],
    history: [],
    status: "ongoing",
    winner: null,
    catalogVersion: catalog.version,
  };
  state.history = [hashState(state)];
  if (!legalTurnExists(state, { catalog })) {
    if (isInCheck(state, state.turn, catalog)) {
      state.status = "checkmate";
      state.winner = opponent(state.turn);
    } else {
      state.status = "stalemate";
    }
  }
  return state;
}

function applyMoveToState(
  state: GameState,
  move: Move,
): { state: GameState; events: GameEvent[]; captured: boolean } {
  const next = cloneState(state);
  const piece = next.pieces.find((p) => p.id === move.pieceId)!;
  const from = piece.square;
  const target = next.pieces.find((p) => p.square === move.to);
  const events: GameEvent[] = [{ type: "move", pieceId: piece.id, from, to: move.to }];
  let captured = false;
  if (target) {
    captured = true;
    if (target.shield) {
      // Щит поглощает взятие: цель остаётся на месте, атакующий не перемещается
      // (его ход израсходован атакой, см. DECISIONS D21).
      target.shield = false;
      events.push({ type: "shieldBreak", pieceId: target.id });
      events[0] = { type: "move", pieceId: piece.id, from, to: from };
      return { state: next, events, captured };
    }
    next.capturedPieces![piece.color].push({type:target.type,color:target.color});
    next.pieces = next.pieces.filter((p) => p.id !== target.id);
    events.push({ type: "capture", pieceId: target.id, byPieceId: piece.id, shielded: false });
  }
  piece.square = move.to;
  if (piece.type === "pawn") {
    const pos = parseSquare(move.to);
    const lastRank = piece.color === "white" ? 7 : 0;
    if (pos && pos.rank === lastRank) {
      piece.type = move.promotionPiece ?? "queen";
      events.push({ type: "promotion", pieceId: piece.id, from: "pawn", to: piece.type });
    }
  }
  return { state: next, events, captured };
}

function turnError(code: TurnError["code"], message: string): ApplyTurnResult {
  return { ok: false, error: { code, message } };
}

/**
 * Ядро хода: касты → перемещение → проверка командира → начало хода следующего.
 * Без финального статуса (мат/ничьи) — используется при переборе.
 */
function applyTurnCore(state: GameState, turn: Turn, catalog: Catalog): ApplyTurnResult {
  if (turn.casts.length + (state.instantCasts?.length ?? 0) > 2) {
    return turnError("TOO_MANY_CASTS", "За один ход можно активировать не более двух способностей.");
  }
  let working = state;
  const events: GameEvent[] = [];
  if (!turn.move && turn.casts.length === 0) return turnError("INVALID_MOVE", "Пустой ход запрещён.");
  for (const cast of turn.casts) {
    if (!turn.move) {
      const actor = working.pieces.find(p => p.id === cast.pieceId);
      const ability = actor && effectiveAbilities(catalog, actor).find(a => a.id === cast.abilityId);
      if (ability?.target !== "self") return turnError("INVALID_MOVE", "Без перемещения разрешены только способности на себя.");
    }
    const r = applyCast(working, cast, catalog);
    if (!r.ok) return r;
    working = r.state;
    events.push(...r.events);
  }
  let captured = false;
  if (turn.move) {
    const move = turn.move;
    if (move.promotionPiece !== undefined && !["bishop", "knight", "rook", "queen"].includes(move.promotionPiece)) return turnError("INVALID_MOVE", "Некорректное превращение пешки.");
    const piece = working.pieces.find((p) => p.id === move.pieceId);
    if (!piece) return turnError("UNKNOWN_PIECE", `Фигура ${move.pieceId} не найдена.`);
    if (piece.color !== working.turn) {
      return turnError("WRONG_COLOR", "Ходить может только игрок, чей ход.");
    }
    if (isFrozenThisTurn(working, piece)) {
      return turnError("FROZEN_PIECE", "Фигура заморожена и не может ходить.");
    }
    const legal = pseudoMoves(working, piece, catalog);
    if (!legal.some((m) => m.to === move.to)) {
      return turnError("INVALID_MOVE", "Недопустимый ход фигуры.");
    }
    const moved = applyMoveToState(working, move);
    working = moved.state;
    events.push(...moved.events);
    captured = moved.captured;
  }
  if (isInCheck(working, working.turn, catalog)) {
    return turnError("COMMANDER_IN_CHECK", "Ход оставляет командира под боем.");
  }
  working.halfmoveClock = turn.casts.length > 0 || (state.instantCasts?.length ?? 0) > 0 || captured ? 0 : working.halfmoveClock + 1;
  delete working.instantCasts;
  working.totalHalfmoves += 1;
  working.turn = opponent(working.turn);
  events.push(...startOfTurn(working));
  working.history = [...working.history, hashState(working)];
  return { ok: true, state: working, events };
}

/** Старые записи могут содержать ход только из каста яйца; новые намерения — нет. */
function containsEggInstant(state: GameState, casts: Cast[]): boolean {
  return casts.some(c => state.pieces.some(p => p.id === c.pieceId && p.type === "egg") && (c.abilityId === "awakening" || c.abilityId === "transformation"));
}

/** Непустой и легальный ход из self-способностей без перемещения. */
export function canFinishWithSelfCasts(state: GameState, casts: Cast[], options: EngineOptions = {}): boolean {
  return state.status === "ongoing" && casts.length > 0 && !containsEggInstant(state, casts) && applyTurnCore(state, { casts, move: null }, options.catalog ?? defaultCatalog).ok;
}

export function applyTurn(state: GameState, turn: Turn, options: EngineOptions = {}): ApplyTurnResult {
  const catalog = options.catalog ?? defaultCatalog;
  if (state.status !== "ongoing") {
    return turnError("GAME_OVER", "Партия уже завершена.");
  }
  const core = applyTurnCore(state, turn, catalog);
  if (!core.ok) return core;
  const next = core.state;
  const events = [...core.events];
  const mover = opponent(next.turn);
  if (!legalTurnExists(next, { catalog })) {
    if (isInCheck(next, next.turn, catalog)) {
      next.status = "checkmate";
      next.winner = mover;
    } else {
      next.status = "stalemate";
    }
    events.push({ type: "gameEnd", status: next.status, winner: next.winner });
    return { ok: true, state: next, events };
  }
  const h = hashState(next);
  if (next.history.filter((x) => x === h).length >= 3) {
    next.status = "draw_repetition";
    events.push({ type: "gameEnd", status: next.status, winner: null });
    return { ok: true, state: next, events };
  }
  if (next.halfmoveClock >= 60) {
    next.status = "draw_sixty";
    events.push({ type: "gameEnd", status: next.status, winner: null });
    return { ok: true, state: next, events };
  }
  // Лимит читается из состояния (реплей детерминирован без внешних
  // параметров); per-call опция — только явное переопределение для тестов.
  if (next.totalHalfmoves >= (options.maxHalfmoves ?? next.maxHalfmoves)) {
    next.status = "draw_limit";
    events.push({ type: "gameEnd", status: next.status, winner: null });
    return { ok: true, state: next, events };
  }
  if (isInCheck(next, next.turn, catalog)) {
    events.push({ type: "check", color: next.turn });
  }
  return { ok: true, state: next, events };
}

/** Необратимое действие яйца: не передаёт ход и не изменяет исходный объект. */
export function applyInstantEggCast(state: GameState, cast: Cast, options: EngineOptions = {}): ApplyTurnResult {
  if (state.status !== "ongoing") return turnError("GAME_OVER", "Партия уже завершена.");
  if ((state.instantCasts?.length ?? 0) >= 2) return turnError("TOO_MANY_CASTS", "За один ход можно активировать не более двух способностей.");
  const piece = state.pieces.find(p => p.id === cast.pieceId);
  if (piece?.type !== "egg" || !["awakening", "transformation"].includes(cast.abilityId) || cast.target !== undefined || cast.direction !== undefined) {
    return turnError("UNKNOWN_ABILITY", "Мгновенно применяются только способности яйца.");
  }
  const result = applyCast(state, cast, options.catalog ?? defaultCatalog);
  if (!result.ok) return result;
  result.state.instantCasts = [...(state.instantCasts ?? []), { ...cast }];
  return result;
}

/** Предварительно применяет касты, не завершая ход и не изменяя исходное состояние. */
export function previewCasts(
  state: GameState,
  pendingCasts: Cast[],
  options: EngineOptions = {},
): { state: GameState; events: GameEvent[] } | { error: string } {
  if (pendingCasts.length + (state.instantCasts?.length ?? 0) > 2) {
    return { error: "За один ход можно активировать не более двух способностей." };
  }
  let working = cloneState(state);
  const events: GameEvent[] = [];
  for (const cast of pendingCasts) {
    const result = applyCast(working, cast, options.catalog ?? defaultCatalog);
    if (!result.ok) return { error: result.error.message };
    working = result.state;
    events.push(...result.events);
  }
  return { state: working, events };
}

export function listCasts(
  state: GameState,
  pendingCasts: Cast[] = [],
  options: EngineOptions = {},
): Cast[] {
  const catalog = options.catalog ?? defaultCatalog;
  if (state.status !== "ongoing") return [];
  return listCastsForState(state, pendingCasts, catalog);
}

/** Cells selectable for a legal ability, respecting mana, cooldown and pending casts. */
export function getAbilityTargets(state: GameState, pieceId: string, abilityId: string, pendingCasts: Cast[] = [], options: EngineOptions = {}): string[] {
  const preview = previewCasts(state, pendingCasts, options);
  if (!("state" in preview)) return [];
  const piece = preview.state.pieces.find(p => p.id === pieceId);
  if (!piece) return [];
  return [...new Set(listCasts(state, pendingCasts, options).filter(c => c.pieceId === pieceId && c.abilityId === abilityId).flatMap(c => c.target ? [c.target] : c.direction ? breathZone(piece.square, c.direction) : []))];
}

export function listMoves(
  state: GameState,
  pendingCasts: Cast[] = [],
  options: EngineOptions = {},
): Move[] {
  const catalog = options.catalog ?? defaultCatalog;
  if (state.status !== "ongoing" || pendingCasts.length + (state.instantCasts?.length ?? 0) > 2) return [];
  let working = state;
  for (const cast of pendingCasts) {
    const r = applyCast(working, cast, catalog);
    if (!r.ok) return [];
    working = r.state;
  }
  const out: Move[] = [];
  for (const piece of working.pieces) {
    if (piece.color !== working.turn) continue;
    if (isFrozenThisTurn(working, piece)) continue;
    for (const move of pseudoMoves(working, piece, catalog)) {
      const after = applyMoveToState(working, move).state;
      if (!isInCheck(after, working.turn, catalog)) out.push(move);
    }
  }
  return out;
}

export function legalTurnExists(state: GameState, options: EngineOptions = {}): boolean {
  const catalog = options.catalog ?? defaultCatalog;
  if (state.status !== "ongoing") return false;
  for (const piece of state.pieces) {
    if (piece.color !== state.turn || isFrozenThisTurn(state, piece)) continue;
    for (const move of pseudoMoves(state, piece, catalog)) {
      const after = applyMoveToState(state, move).state;
      if (!isInCheck(after, state.turn, catalog)) return true;
    }
  }
  const casts = listCastsForState(state, [], catalog);
  for (const cast of casts) {
    const r1 = applyCast(state, cast, catalog);
    if (!r1.ok) continue;
    if (!containsEggInstant(state, [cast]) && applyTurnCore(state, { casts: [cast], move: null }, catalog).ok) return true;
    if (listMoves(r1.state, [], { catalog }).length > 0) return true;
  }
  if ((state.instantCasts?.length ?? 0) > 0) return false;
  for (const c1 of casts) {
    const r1 = applyCast(state, c1, catalog);
    if (!r1.ok) continue;
    for (const c2 of listCastsForState(r1.state, [], catalog)) {
      const r2 = applyCast(r1.state, c2, catalog);
      if (!r2.ok) continue;
      if (!containsEggInstant(state, [c1, c2]) && applyTurnCore(state, { casts: [c1, c2], move: null }, catalog).ok) return true;
      if (listMoves(r2.state, [], { catalog }).length > 0) return true;
    }
  }
  return false;
}

export function enumerateLegalTurns(
  state: GameState,
  cap = 1000,
  options: EngineOptions = {},
): Turn[] {
  const catalog = options.catalog ?? defaultCatalog;
  const results: Turn[] = [];
  if (state.status !== "ongoing") return results;
  const pushIfLegal = (turn: Turn): void => {
    if (results.length >= cap) return;
    if (applyTurnCore(state, turn, catalog).ok) results.push(turn);
  };
  for (const move of listMoves(state, [], { catalog })) {
    pushIfLegal({ casts: [], move });
    if (results.length >= cap) return results;
  }
  const casts = listCastsForState(state, [], catalog);
  for (const cast of casts) {
    if (!containsEggInstant(state, [cast])) pushIfLegal({ casts: [cast], move: null });
    for (const move of listMoves(state, [cast], { catalog })) {
      pushIfLegal({ casts: [cast], move });
      if (results.length >= cap) return results;
    }
  }
  for (const c1 of casts) {
    for (const c2 of listCastsForState(state, [c1], catalog)) {
      if (!containsEggInstant(state, [c1, c2])) pushIfLegal({ casts: [c1, c2], move: null });
      for (const move of listMoves(state, [c1, c2], { catalog })) {
        pushIfLegal({ casts: [c1, c2], move });
        if (results.length >= cap) return results;
      }
    }
  }
  return results;
}

export function getStatus(state: GameState): { status: GameState["status"]; winner: Color | null } {
  return { status: state.status, winner: state.winner };
}

export function resign(state: GameState, color: Color): GameState {
  if (state.status !== "ongoing") return cloneState(state);
  const next = cloneState(state);
  next.status = "resignation";
  next.winner = opponent(color);
  return next;
}

export function agreeDraw(state: GameState): GameState {
  if (state.status !== "ongoing") return cloneState(state);
  const next = cloneState(state);
  next.status = "draw_agreement";
  next.winner = null;
  return next;
}
