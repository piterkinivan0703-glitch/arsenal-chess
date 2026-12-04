/**
 * @arsenal/rating — Glicko-2, лиги, сезонные сбросы.
 *
 * Чистый TypeScript, ноль зависимостей. Используется сервером (расчёт
 * рейтинга после партии, сезонные команды) и приложением (подписи лиг,
 * прогресс-бар). Вся математика детерминирована — покрыта тестами.
 */

export type {
  Glicko2Config,
  Glicko2PlayerData,
  League,
  LeagueInfo,
  RatedEndReason,
  RatedOutcome,
  RatingUpdate,
} from "./types";
export { CALIBRATION_GAMES, Glicko2RatingError } from "./types";

export {
  CALIBRATION_MAX_RD_FACTOR,
  CALIBRATION_MIN_RD,
  DEFAULT_GLICKO2_CONFIG,
  isRatingDeviationStable,
  newPlayer,
  outcomesForScores,
  ratingDeviationDecreased,
  updatePlayer,
  updateRatings,
  updateRatingsPair,
} from "./glicko2";
export type { Outcome, UpdateResult } from "./glicko2";

export {
  LEAGUES,
  LEAGUE_ORDER,
  SEASON_REWARDS,
  calibrationGamesLeft,
  isCalibrating,
  leagueInfo,
  leagueLabel,
  leagueProgress,
  playerLeague,
  ratingToLeague,
  seasonRewardFor,
} from "./leagues";
export type { LeagueProgress } from "./leagues";

export {
  SEASON_LENGTH_DAYS,
  SOFT_RESET_VOLATILITY,
  defaultSeasonName,
  softResetAll,
  softResetRating,
  startRatingPeriod,
} from "./seasons";
export type { RatingPeriodResult } from "./seasons";

export { Glicko2Player } from "./player";
export type { Glicko2PlayerInit } from "./player";
