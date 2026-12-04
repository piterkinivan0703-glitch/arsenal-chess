/**
 * Glicko-2 (Mark Glickman). Реализация «с нуля», без зависимостей.
 *
 * Почему Glicko-2, а не ELO: на старте пул игроков маленький, и рейтинг с
 * отклонением (RD) + волатильностью (volatility) сходится быстрее и честнее:
 * новичок с большим RD двигается к своему уровню за десяток партий, а
 * «стабильный» игрок — на единицы пунктов за партию.
 *
 * Канонические константы (сайт Glickman, «Example of the Glicko-2 system»):
 * - масштаб: внутренний μ = (rating − 1500) / 173.7178;
 * - τ (tau) = 0.5 — «сила» волатильности;
 * - ε (epsilon) = 1e-6 — точность итерации волатильности.
 *
 * Калибровка (этап 5): пока у игрока меньше CALIBRATION_GAMES рейтинговых
 * партий, RD уменьшается «медленно» — за партию не более чем на
 * CALIBRATION_MAX_RD_FACTOR (12%) от текущего, и никогда ниже
 * CALIBRATION_MIN_RD. Так после калибровки RD остаётся в осмысленном
 * диапазоне (сотни), а не схлопывается за 2–3 партии.
 *
 * Чистота: функции НЕ мутируют входные объекты и всегда возвращают новые
 * экземпляры Glicko2Player.
 */

import type { Glicko2PlayerData as Glicko2Player, Glicko2Config, RatingUpdate } from "./types";
import { CALIBRATION_GAMES, Glicko2RatingError } from "./types";

export const DEFAULT_GLICKO2_CONFIG: Glicko2Config = Object.freeze({
  /** Средний рейтинг системы. */
  initialRating: 1500,
  /** Стандартное отклонение: 350 — «ничего не знаем об игроке». */
  initialRatingDeviation: 350,
  /** Стандартная волатильность Glicko-2. */
  initialVolatility: 0.06,
  /** τ: ограничивает изменение волатильности. */
  tau: 0.5,
  /** Точность итераций (ε). */
  convergenceTolerance: 1e-6,
});

/** Масштабный множитель Glicko-2: 400 / ln(10). */
const SCALE = 400 / Math.LN10;
const SCALE_INV = 1 / SCALE;

/** Минимально допустимые значения — защита от взрыва формул. */
const MIN_RD = 30;
const MIN_VOLATILITY = 1e-4;
const MAX_VOLATILITY = 10;

/**
 * Калибровка: за партию RD уменьшается не более чем на 12% и не ниже 100.
 * После 10 партий ограничения снимаются (канонический Glicko-2).
 */
export const CALIBRATION_MAX_RD_FACTOR = 0.88;
export const CALIBRATION_MIN_RD = 100;

/** Тип исхода с точки зрения игрока: 0 — поражение, 0.5 — ничья, 1 — победа. */
export type Outcome = 0 | 0.5 | 1;

function clamp(value: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, value));
}

/** Исход для белых → исходы для [белые, чёрные]. */
export function outcomesForScores(whiteScore: Outcome): [Outcome, Outcome] {
  return [whiteScore, (1 - whiteScore) as Outcome];
}

/**
 * Новый игрок: rating 1500, RD 350, volatility 0.06.
 * ratedGamesCount = 0 — идёт калибровка, лига не показывается.
 */
export function newPlayer(
  config: Glicko2Config = DEFAULT_GLICKO2_CONFIG,
  lastRatingPeriod = 0,
): Glicko2Player {
  return {
    rating: config.initialRating,
    ratingDeviation: config.initialRatingDeviation,
    volatility: config.initialVolatility,
    lastRatingPeriod,
    ratedGamesCount: 0,
  };
}

/** Валидация игрока: NaN/бесконечности ломают итерацию Glicko-2. */
function assertPlayer(p: Glicko2Player): void {
  const finite = [p.rating, p.ratingDeviation, p.volatility, p.lastRatingPeriod, p.ratedGamesCount];
  if (!finite.every((v) => Number.isFinite(v))) {
    throw new Glicko2RatingError("Игрок содержит нечисловые поля рейтинга.");
  }
  if (p.volatility <= 0) {
    throw new Glicko2RatingError("Волатильность должна быть положительной.");
  }
}

function assertOutcome(outcome: number): asserts outcome is Outcome {
  if (outcome !== 0 && outcome !== 0.5 && outcome !== 1) {
    throw new Glicko2RatingError("Исход партии должен быть 0, 0.5 или 1.");
  }
}

/** g(φ): ослабление влияния соперника с большим RD. */
function gFactor(phi: number): number {
  return 1 / Math.sqrt(1 + (3 * phi * phi) / (Math.PI * Math.PI));
}

/** E(μ, μj, φj): ожидаемый счёт игрока против соперника. */
function expectedScore(mu: number, muOpponent: number, phiOpponent: number): number {
  return 1 / (1 + Math.exp(-gFactor(phiOpponent) * (mu - muOpponent)));
}

/**
 * Итеративное решение уравнения волатильности (Glickman, шаг 5).
 * Возвращает новую σ' или null, если итерация не сошлась.
 */
function solveVolatility(
  phi: number,
  sigma: number,
  v: number,
  delta: number,
  tau: number,
  epsilon: number,
): number | null {
  const a = Math.log(sigma * sigma);
  const deltaSq = delta * delta;
  const phiSq = phi * phi;

  const f = (x: number): number => {
    const ex = Math.exp(x);
    const numerator = ex * (deltaSq - phiSq - v - ex);
    const denominator = 2 * (phiSq + v + ex) ** 2;
    return numerator / denominator - (x - a) / (tau * tau);
  };

  // Границы поиска корня.
  let A = a;
  let B: number;
  if (deltaSq > phiSq + v) {
    B = Math.log(deltaSq - phiSq - v);
  } else {
    let k = 1;
    while (k < 100 && f(a - k * tau) < 0) k += 1;
    B = a - k * tau;
  }

  let fA = f(A);
  let fB = f(B);
  let guard = 0;
  while (Math.abs(B - A) > epsilon && guard < 1000) {
    guard += 1;
    const C = A + ((A - B) * fA) / (fB - fA);
    const fC = f(C);
    if (fC * fB <= 0) {
      A = B;
      fA = fB;
    } else {
      fA /= 2;
    }
    B = C;
    fB = fC;
  }
  if (!Number.isFinite(B)) return null;
  return Math.exp(B / 2);
}

/**
 * Обновление одного игрока по результату против одного соперника.
 * Экспортируется для тестов/кастомных сценариев; публичный API — updateRatings.
 */
export function updatePlayer(
  player: Glicko2Player,
  opponent: Glicko2Player,
  outcome: Outcome,
  config: Glicko2Config = DEFAULT_GLICKO2_CONFIG,
  options: { countGame?: boolean; period?: number } = {},
): Glicko2Player {
  assertPlayer(player);
  assertPlayer(opponent);
  assertOutcome(outcome);

  const countGame = options.countGame ?? true;
  // μ, φ — рейтинг и RD во внутренней шкале Glicko-2.
  const mu = (player.rating - config.initialRating) * SCALE_INV;
  const phi = player.ratingDeviation * SCALE_INV;
  const muJ = (opponent.rating - config.initialRating) * SCALE_INV;
  const phiJ = opponent.ratingDeviation * SCALE_INV;

  const g = gFactor(phiJ);
  const E = expectedScore(mu, muJ, phiJ);

  const v = 1 / (g * g * E * (1 - E));
  const delta = v * g * ((outcome as number) - E);

  const sigmaPrimeRaw =
    solveVolatility(phi, player.volatility, v, delta, config.tau, config.convergenceTolerance) ??
    player.volatility;
  const sigmaPrime = clamp(sigmaPrimeRaw, MIN_VOLATILITY, MAX_VOLATILITY);

  const phiStar = Math.sqrt(phi * phi + sigmaPrime * sigmaPrime);
  const phiPrime = 1 / Math.sqrt(1 / (phiStar * phiStar) + 1 / v);
  const muPrime = mu + phiPrime * phiPrime * g * ((outcome as number) - E);

  let ratingDeviationNext = phiPrime * SCALE;
  const gamesBefore = player.ratedGamesCount ?? 0;
  if (gamesBefore < CALIBRATION_GAMES) {
    // Калибровка: RD падает медленно и не ниже CALIBRATION_MIN_RD.
    ratingDeviationNext = Math.max(
      ratingDeviationNext,
      Math.max(CALIBRATION_MIN_RD, player.ratingDeviation * CALIBRATION_MAX_RD_FACTOR),
    );
  }

  return {
    rating: muPrime * SCALE + config.initialRating,
    ratingDeviation: clamp(ratingDeviationNext, MIN_RD, config.initialRatingDeviation * 2),
    volatility: sigmaPrime,
    lastRatingPeriod: options.period ?? player.lastRatingPeriod,
    ratedGamesCount: gamesBefore + (countGame ? 1 : 0),
  };
}

export interface UpdateResult {
  white: Glicko2Player;
  black: Glicko2Player;
  whiteUpdate: RatingUpdate;
  blackUpdate: RatingUpdate;
}

/**
 * Парная функция: сыграли двое, исход 0|0.5|1 — с точки зрения БЕЛЫХ.
 * Возвращает новых игроков (входные не мутируются) и дельты для UI.
 * Конструктор Glicko2Player тоже экспортируется как класс ниже в index.ts.
 */
export function updateRatingsPair(
  players: readonly [Glicko2Player, Glicko2Player],
  outcome: Outcome,
  config: Glicko2Config = DEFAULT_GLICKO2_CONFIG,
  options: { period?: number } = {},
): UpdateResult {
  const [white, black] = players;
  assertOutcome(outcome);
  const nextWhite = updatePlayer(white, black, outcome, config, { period: options.period });
  const nextBlack = updatePlayer(black, white, (1 - outcome) as Outcome, config, {
    period: options.period,
  });
  return {
    white: nextWhite,
    black: nextBlack,
    whiteUpdate: {
      before: white.rating,
      after: nextWhite.rating,
      delta: nextWhite.rating - white.rating,
      newLeague: null,
    },
    blackUpdate: {
      before: black.rating,
      after: nextBlack.rating,
      delta: nextBlack.rating - black.rating,
      newLeague: null,
    },
  };
}

/**
 * updateRatings(players, outcome) — публичный API части 1.
 * Исход задаётся с точки зрения первого игрока (белых), как в спецификации.
 */
export function updateRatings(
  players: [Glicko2Player, Glicko2Player],
  outcome: Outcome,
  config: Glicko2Config = DEFAULT_GLICKO2_CONFIG,
  options: { period?: number } = {},
): [Glicko2Player, Glicko2Player] {
  const result = updateRatingsPair(players, outcome, config, options);
  return [result.white, result.black];
}

/** «Стабилен» ли RD: партия изменила его не более чем на единицу. */
export function isRatingDeviationStable(before: Glicko2Player, after: Glicko2Player): boolean {
  return Math.abs(before.ratingDeviation - after.ratingDeviation) < 1;
}

/** Проверка: RD уменьшился (или остался) после партии. */
export function ratingDeviationDecreased(before: Glicko2Player, after: Glicko2Player): boolean {
  return after.ratingDeviation <= before.ratingDeviation;
}
