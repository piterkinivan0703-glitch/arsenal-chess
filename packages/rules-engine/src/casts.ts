import type { AbilityDef, Catalog } from "@arsenal/catalog";
import {
  alignedDistance,
  breathZone,
  buildBoard,
  chebyshev,
  isLineFree,
  orthogonalDistance,
} from "./board";
import { getPieceDef } from "./moves";
import { advancePiecePhase, effectiveAbilities } from "./phases";
import { isFrozenThisTurn } from "./threats";
import { cloneState } from "./types";
import type { ApplyTurnResult, Cast, GameEvent, GameState, Piece, TurnError } from "./types";

function err(code: TurnError["code"], message: string): ApplyTurnResult {
  return { ok: false, error: { code, message } };
}

/** Все валидные касты одной способности фигуры на текущем состоянии. */
export function castTargets(state: GameState, piece: Piece, ability: AbilityDef): Cast[] {
  const board = buildBoard(state.pieces);
  const out: Cast[] = [];
  const base = { pieceId: piece.id, abilityId: ability.id };
  switch (ability.target) {
    case "enemyOrthogonalExact": {
      const dist = ability.distance ?? 2;
      for (const p of state.pieces) {
        if (p.color === piece.color || p.type === "commander") continue;
        if (
          orthogonalDistance(piece.square, p.square) === dist &&
          isLineFree(board, piece.square, p.square)
        ) {
          out.push({ ...base, target: p.square });
        }
      }
      return out;
    }
    case "enemyLine": {
      const max = ability.distance ?? 3;
      for (const p of state.pieces) {
        if (p.color === piece.color || p.type === "commander") continue;
        const d = alignedDistance(piece.square, p.square);
        if (d !== null && d >= 1 && d <= max && isLineFree(board, piece.square, p.square)) {
          out.push({ ...base, target: p.square });
        }
      }
      return out;
    }
    case "allyRadius": {
      const radius = ability.radius ?? 2;
      for (const p of state.pieces) {
        // Командир не может быть целью щита (DECISIONS D4).
        if (p.color !== piece.color || p.shield || p.type === "commander") continue;
        if (chebyshev(piece.square, p.square) <= radius) {
          out.push({ ...base, target: p.square });
        }
      }
      return out;
    }
    case "enemyRadius": {
      const radius = ability.radius ?? 3;
      for (const p of state.pieces) {
        if (p.color === piece.color) continue;
        if (chebyshev(piece.square, p.square) <= radius) {
          out.push({ ...base, target: p.square });
        }
      }
      return out;
    }
    case "breath": {
      for (const dir of ["N", "E", "S", "W"] as const) {
        out.push({ ...base, direction: dir });
      }
      return out;
    }
    case "self":
      // Цель не выбирается: способность действует на саму фигуру (смена фазы).
      out.push({ ...base });
      return out;
  }
}

/** Доступные касты с учётом уже выбранных (pending) кастов этого хода. */
export function listCastsForState(state: GameState, pendingCasts: Cast[], catalog: Catalog): Cast[] {
  let working = state;
  for (const cast of pendingCasts) {
    const r = applyCast(working, cast, catalog);
    if (!r.ok) return [];
    working = r.state;
  }
  if (pendingCasts.length + (state.instantCasts?.length ?? 0) >= 2) return [];
  const out: Cast[] = [];
  for (const piece of working.pieces) {
    if (piece.color !== working.turn) continue;
    if (isFrozenThisTurn(working, piece)) continue;
    const def = getPieceDef(catalog, piece.type);
    if (!def) continue;
    for (const ability of effectiveAbilities(catalog, piece)) {
      if ((piece.cooldowns[ability.id] ?? 0) > 0) continue;
      if (working.mana[working.turn] < ability.cost) continue;
      out.push(...castTargets(working, piece, ability));
    }
  }
  return out;
}

function isValidCastTarget(
  state: GameState,
  piece: Piece,
  ability: AbilityDef,
  cast: Cast,
): boolean {
  const board = buildBoard(state.pieces);
  switch (ability.target) {
    case "enemyOrthogonalExact": {
      if (!cast.target) return false;
      const t = state.pieces.find((p) => p.square === cast.target);
      if (!t || t.color === piece.color || t.type === "commander") return false;
      return (
        orthogonalDistance(piece.square, t.square) === (ability.distance ?? 2) &&
        isLineFree(board, piece.square, t.square)
      );
    }
    case "enemyLine": {
      if (!cast.target) return false;
      const t = state.pieces.find((p) => p.square === cast.target);
      if (!t || t.color === piece.color || t.type === "commander") return false;
      const d = alignedDistance(piece.square, t.square);
      return d !== null && d >= 1 && d <= (ability.distance ?? 3) && isLineFree(board, piece.square, t.square);
    }
    case "allyRadius": {
      if (!cast.target) return false;
      const t = state.pieces.find((p) => p.square === cast.target);
      if (!t || t.color !== piece.color || t.shield || t.type === "commander") return false;
      return chebyshev(piece.square, t.square) <= (ability.radius ?? 2);
    }
    case "enemyRadius": {
      if (!cast.target) return false;
      const t = state.pieces.find((p) => p.square === cast.target);
      if (!t || t.color === piece.color) return false;
      return chebyshev(piece.square, t.square) <= (ability.radius ?? 3);
    }
    case "breath": {
      return cast.direction !== undefined;
    }
    case "self":
      return true;
  }
}

/** Применяет один каст: валидация, списание маны, КД, эффект. Возвращает новое состояние. */
export function applyCast(state: GameState, cast: Cast, catalog: Catalog): ApplyTurnResult {
  const piece = state.pieces.find((p) => p.id === cast.pieceId);
  if (!piece) return err("UNKNOWN_PIECE", `Фигура ${cast.pieceId} не найдена.`);
  if (piece.color !== state.turn) return err("WRONG_COLOR", "Кастовать может только игрок, чей ход.");
  if (isFrozenThisTurn(state, piece)) {
    return err("FROZEN_PIECE", "Фигура заморожена и не может кастовать.");
  }
  const def = getPieceDef(catalog, piece.type);
  const ability = effectiveAbilities(catalog, piece).find((a) => a.id === cast.abilityId);
  if (!ability) return err("UNKNOWN_ABILITY", `У фигуры нет способности ${cast.abilityId}.`);
  if ((piece.cooldowns[ability.id] ?? 0) > 0) {
    return err("COOLDOWN_ACTIVE", "Способность ещё перезаряжается.");
  }
  if (state.mana[state.turn] < ability.cost) {
    return err("INSUFFICIENT_MANA", "Не хватает маны.");
  }
  if (ability.target === "allyRadius" && cast.target) {
    const t = state.pieces.find((p) => p.square === cast.target);
    if (t && t.color === piece.color && t.type === "commander") {
      return err("INVALID_TARGET", "Командир не нуждается в щите.");
    }
  }
  if (!isValidCastTarget(state, piece, ability, cast)) {
    return err("INVALID_TARGET", "Некорректная цель способности.");
  }

  const next = cloneState(state);
  const np = next.pieces.find((p) => p.id === piece.id)!;
  next.mana[next.turn] -= ability.cost;
  np.cooldowns[ability.id] = ability.cooldown;
  const events: GameEvent[] = [
    {
      type: "cast",
      pieceId: piece.id,
      abilityId: ability.id,
      target: cast.target,
      direction: cast.direction,
    },
  ];
  const destroyAt = (square: string): void => {
    const target = next.pieces.find((p) => p.square === square);
    if (!target || target.color === piece.color || target.type === "commander") return;
    if (target.shield) {
      target.shield = false;
      events.push({ type: "shieldBreak", pieceId: target.id });
    } else {
      next.capturedPieces![piece.color].push({type:target.type,color:target.color});
      next.pieces = next.pieces.filter((p) => p.id !== target.id);
      events.push({ type: "capture", pieceId: target.id, byPieceId: piece.id, shielded: false });
    }
  };
  if (ability.effect === "advancePhase") {
    // Переход в следующую фазу: на последней фазе фигура заменяется на
    // базовый тип (например, яйцо → вылупившийся дракон → дракон).
    advancePiecePhase(catalog, np);
    events.push({ type: "promotion", pieceId: np.id, from: piece.type, to: np.type });
  } else if (ability.target === "breath" && cast.direction) {
    for (const sq of breathZone(piece.square, cast.direction)) destroyAt(sq);
  } else if (ability.effect === "destroy" && cast.target) {
    destroyAt(cast.target);
  } else if (ability.effect === "shield" && cast.target) {
    const target = next.pieces.find((p) => p.square === cast.target);
    if (target) {
      target.shield = true;
      events.push({ type: "shieldGain", pieceId: target.id });
    }
  } else if (ability.effect === "freeze" && cast.target) {
    const target = next.pieces.find((p) => p.square === cast.target);
    if (target) {
      target.frozen = ability.freezeTurns ?? 1;
      events.push({ type: "freeze", pieceId: target.id, turns: target.frozen });
    }
  }
  return { ok: true, state: next, events };
}
