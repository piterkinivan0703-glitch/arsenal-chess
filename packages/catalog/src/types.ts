/**
 * Типы определений каталога. Фигуры и способности — ДАННЫЕ:
 * движок интерпретирует эти записи, а не хардкодит фигуры.
 */

export type MovementKind =
  | "king" // 1 клетка в любую сторону
  | "pawn" // ход пешки (вперёд 1/2, взятие по диагонали, без взятия на проходе)
  | "knight" // прыжок конём
  | "diagonalStep" // 1 клетка по диагонали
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
  | "breath"; // 4 ортогональных направления, зона 3 клетки (дыхание дракона)

export type AbilityEffect = "destroy" | "shield" | "freeze";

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

export interface PieceDef {
  type: string;
  name: string;
  weight: number;
  movement: MovementDef;
  abilities: AbilityDef[];
  /** Имя пассивки (информационно, движок знает семантику по типу). */
  passive?: string;
}

export interface Catalog {
  version: string;
  pieces: PieceDef[];
}
