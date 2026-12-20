/**
 * Типы определений каталога. Фигуры и способности — ДАННЫЕ:
 * движок интерпретирует эти записи, а не хардкодит фигуры.
 */

export type MovementKind =
  | "king" // 1 клетка в любую сторону
  | "pawn" // ход пешки (вперёд 1/2, взятие по диагонали, без взятия на проходе)
  | "knight" // прыжок конём
  | "diagonalStep" // 1 клетка по диагонали
  | "orthogonalSlide" // скольжение по вертикали и горизонтали
  | "diagonalSlide" // скольжение по диагонали до maxDistance
  | "forwardOrSide" // 1 вперёд или 1 вбок (не назад, не по диагонали)
  | "verticalOrSide" // 1 вперёд/назад или 1 вбок (вертикаль и горизонталь, не по диагонали)
  | "queenSlide" // скольжение как ферзь до maxDistance
  | "none"; // не двигается

export interface MovementDef {
  kind: MovementKind;
  /** Дальность скольжения (для diagonalSlide / queenSlide). */
  maxDistance?: number;
  /**
   * Запрет взятия обычным ходом: фигура ходит только на пустые клетки.
   * Убивать может лишь способностью (например, «Выстрел» стрелка).
   */
  cannotCapture?: boolean;
}

export type AbilityTargetKind =
  | "enemyOrthogonalExact" // враг ровно на distance по ортогонали, линия свободна
  | "enemyLine" // враг на дистанции 1..distance по ортогонали/диагонали, линия свободна
  | "allyRadius" // союзник (включая себя) в радиусе Чебышёва radius
  | "enemyRadius" // враг в радиусе Чебышёва radius
  | "breath" // 4 ортогональных направления, зона 3 клетки (дыхание дракона)
  | "self"; // цель не выбирается: способность действует на саму фигуру (фазы)

export type AbilityEffect = "destroy" | "shield" | "freeze" | "advancePhase";

export interface AbilityDef {
  id: string;
  name: string;
  /** Стоимость в мане (0 — только КД). */
  cost: number;
  /** Кулдаун в ходах владельца. */
  cooldown: number;
  /** Создаёт ли способность угрозу (учитывается в шахе). */
  threat: boolean;
  target: AbilityTargetKind;
  /** Дистанция для enemyOrthogonalExact / enemyLine. */
  distance?: number;
  /** Радиус Чебышёва для allyRadius / enemyRadius. */
  radius?: number;
  effect: AbilityEffect;
  /** Длительность заморозки в ходах цели (для freeze). */
  freezeTurns?: number;
}

/**
 * Одна фаза многофазной фигуры (например, «Яйцо дракона»).
 *
 * Фаза 1 задаёт базу фигуры (движение/способности из самой PieceDef).
 * Фазы 2+ могут переопределять movement/abilities либо наследовать другую
 * фигуру каталога (`inherits`) — так фаза 3 яйца становится обычным драконом.
 */
export interface PhaseDef {
  /** Номер фазы, начиная с 2 (1 — сама PieceDef). */
  phase: number;
  /** Имя фазы (человекочитаемое, необязательное). */
  name?: string;
  /** Движение в этой фазе; если не задано — наследуется от `inherits` или базы. */
  movement?: MovementDef;
  /** Способности этой фазы; если не заданы — от `inherits` или базы. */
  abilities?: AbilityDef[];
  /**
   * Тип фигуры каталога, чьи movement/abilities берутся за основу фазы.
   * При переходе в фазу с `inherits` фигура меняет тип на этот.
   */
  inherits?: string;
  /** Заменяет ли фигуру на тип `inherits` при входе в фазу. */
  replaceWithInherited?: boolean;
}

export interface PieceDef {
  type: string;
  name: string;
  weight: number;
  rarity?: "common";
  movement: MovementDef;
  abilities: AbilityDef[];
  /** Имя пассивки (информационно, движок знает семантику по типу). */
  passive?: string;
  /** Многофазная фигура: фазы 2+ с альтернативными правилами и способностями. */
  phases?: PhaseDef[];
}

export interface Catalog {
  version: string;
  pieces: PieceDef[];
}
