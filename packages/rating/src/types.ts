/**
 * Типы рейтинговой системы «Арсенала» (этап 5).
 *
 * Пакет чистый: без зависимостей, без I/O. Сервер хранит поля игрока в Prisma
 * (User.glickoRating/glickoRD/glickoVolatility/ratedGamesCount/lastRatingPeriod),
 * UI получает их в сообщениях протокола.
 */

/** Число рейтинговых партий калибровки: пока их меньше, лига не показывается. */
export const CALIBRATION_GAMES = 10;

/**
 * Игрок Glicko-2.
 *
 * - rating — видимый рейтинг (μ в шкале 1500), обычно 500…3000;
 * - ratingDeviation (RD) — насколько мы уверены в рейтинге (350 — «не знаем»);
 * - volatility — волатильность Glicko-2 (0.06 по умолчанию);
 * - lastRatingPeriod — номер рейтингового периода, в котором игрок последний
 *   раз играл (для массового пересчёта RD у «молчунов»);
 * - ratedGamesCount — сколько рейтинговых партий сыграно (калибровка).
 */
export interface Glicko2PlayerData {
  rating: number;
  ratingDeviation: number;
  volatility: number;
  lastRatingPeriod: number;
  ratedGamesCount: number;
}

/** Константы алгоритма — вынесены, чтобы тесты могли менять τ/ε осознанно. */
export interface Glicko2Config {
  initialRating: number;
  initialRatingDeviation: number;
  initialVolatility: number;
  /** τ — сила волатильности. */
  tau: number;
  /** ε — точность итерации волатильности. */
  convergenceTolerance: number;
}

/** Лига — косметический дивизион по рейтингу. */
export type League =
  | "bronze"
  | "silver"
  | "gold"
  | "platinum"
  | "diamond"
  | "master";

/** Описание лиги для UI (иконка, цвет, подпись). */
export interface LeagueInfo {
  id: League;
  /** Название на русском. */
  name: string;
  /** Юникод-иконка (без внешних ассетов). */
  icon: string;
  /** Основной цвет (CSS). */
  color: string;
  /** Нижняя граница рейтинга включительно. */
  minRating: number;
  /** Верхняя граница (не включая); у мастера — null (открытая). */
  maxRating: number | null;
}

/** Результат одной рейтинговой партии для UI оверлея. */
export interface RatingUpdate {
  before: number;
  after: number;
  delta: number;
  /** Новая лига после партии или null, если идёт калибровка. */
  newLeague: League | null;
}

/** Исход рейтинговой партии с точки зрения белых: 0 | 0.5 | 1. */
export type RatedOutcome = 0 | 0.5 | 1;

/** Причина завершения рейтинговой партии (протокол/БД). */
export type RatedEndReason =
  | "checkmate"
  | "stalemate"
  | "draw_repetition"
  | "draw_sixty"
  | "draw_limit"
  | "draw_agreement"
  | "resignation"
  | "timeout"
  | "disconnect";

/** Ошибка валидации входных данных Glicko-2. */
export class Glicko2RatingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "Glicko2RatingError";
  }
}
