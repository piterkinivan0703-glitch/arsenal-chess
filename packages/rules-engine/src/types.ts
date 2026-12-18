import type { Catalog } from "@arsenal/catalog";

export type Color = "white" | "black";
export type Square = string; // "a1".."h8"
export type PieceType = string; // тип каталога или встроенный "queen"
export type Direction = "N" | "E" | "S" | "W";

export interface Piece {
  id: string;
  type: PieceType;
  color: Color;
  square: Square;
  shield: boolean;
  /** Остаток заморозки в ходах владельца (декремент в начале его хода). */
  frozen: number;
  /** Кулдауны по id способностей. */
  cooldowns: Record<string, number>;
  /**
   * Текущая фаза многофазной фигуры («Яйцо дракона»): 1, 2 или 3.
   * undefined — обычная фигура (эквивалентно фазе 1).
   */
  phase?: number;
}

export type GameStatus =
  | "ongoing"
  | "checkmate"
  | "stalemate"
  | "draw_repetition"
  | "draw_sixty"
  | "draw_limit"
  | "draw_agreement"
  | "resignation";

export interface GameState {
  pieces: Piece[];
  /** Фигуры, действительно взятые каждой стороной; отсутствует в старых сохранениях. */
  capturedPieces?: Record<Color, Array<{type: PieceType; color: Color}>>;
  /** Необратимые касты текущего хода, для лимита и воспроизведения. */
  instantCasts?: Cast[];
  turn: Color;
  mana: Record<Color, number>;
  /** Полуходов без взятий и кастов (для правила 60). */
  halfmoveClock: number;
  /** Всего сыграно полуходов (жёсткий лимит партии, DECISIONS D22; в hashState НЕ входит). */
  totalHalfmoves: number;
  /** Жёсткий лимит партии в полуходах: задаётся при создании, хранится в состоянии и сериализуется (D22). */
  maxHalfmoves: number;
  turnNumber: Record<Color, number>;
  /** Id фигур, пропускающих текущий ход из-за заморозки. */
  frozenThisTurn: string[];
  /** Хеши позиций после начала хода каждого игрока (для повторов). */
  history: string[];
  status: GameStatus;
  winner: Color | null;
  catalogVersion: string;
}

export interface Cast {
  pieceId: string;
  abilityId: string;
  target?: Square;
  direction?: Direction;
}

export type PromotionPiece = "bishop" | "knight" | "rook" | "queen";

export interface Move {
  pieceId: string;
  to: Square;
  promotionPiece?: PromotionPiece;
}

export interface Turn {
  casts: Cast[];
  move: Move | null;
}

export type GameEvent =
  | { type: "manaGain"; color: Color; amount: number }
  | { type: "cast"; pieceId: string; abilityId: string; target?: Square; direction?: Direction }
  | { type: "capture"; pieceId: string; byPieceId: string; shielded: boolean }
  | { type: "shieldBreak"; pieceId: string }
  | { type: "shieldGain"; pieceId: string }
  | { type: "freeze"; pieceId: string; turns: number }
  | { type: "promotion"; pieceId: string; from: string; to: string }
  | { type: "move"; pieceId: string; from: string; to: string }
  | { type: "check"; color: Color }
  | { type: "gameEnd"; status: GameStatus; winner: Color | null };

export type TurnErrorCode =
  | "GAME_OVER"
  | "TOO_MANY_CASTS"
  | "UNKNOWN_PIECE"
  | "WRONG_COLOR"
  | "FROZEN_PIECE"
  | "UNKNOWN_ABILITY"
  | "COOLDOWN_ACTIVE"
  | "INSUFFICIENT_MANA"
  | "INVALID_TARGET"
  | "INVALID_MOVE"
  | "COMMANDER_IN_CHECK";

export interface TurnError {
  code: TurnErrorCode;
  message: string;
}

export type ApplyTurnResult =
  | { ok: true; state: GameState; events: GameEvent[] }
  | { ok: false; error: TurnError };

export interface EngineOptions {
  catalog?: Catalog;
  /**
   * Явное переопределение лимита партии для тестов. Обычный путь: лимит
   * хранится в самом состоянии (GameState.maxHalfmoves, DECISIONS D22).
   */
  maxHalfmoves?: number;
}

/** Жёсткий лимит партии в полуходах по умолчанию (DECISIONS D22). */
export const DEFAULT_MAX_HALFMOVES = 180;

export function opponent(color: Color): Color {
  return color === "white" ? "black" : "white";
}

/**
 * Глубокая копия состояния. Объекты фигур, кулдауны, мана, номера ходов и
 * списки копируются; строки истории иммутабельны, поэтому массив копируется
 * поверхностно. Старое состояние никогда не мутируется движком.
 */
export function cloneState(state: GameState): GameState {
  return {
    ...state,
    ...(state.instantCasts ? { instantCasts: state.instantCasts.map(c => ({ ...c })) } : {}),
    pieces: state.pieces.map((p) => ({ ...p, cooldowns: { ...p.cooldowns } })),
    capturedPieces: {white: (state.capturedPieces?.white ?? []).map(p => ({...p})), black: (state.capturedPieces?.black ?? []).map(p => ({...p}))},
    mana: { ...state.mana },
    turnNumber: { ...state.turnNumber },
    frozenThisTurn: [...state.frozenThisTurn],
    history: [...state.history],
  };
}
