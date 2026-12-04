/**
 * Класс Glicko2Player — удобная обёртка над иммутабельными операциями.
 *
 * По спецификации этапа нужен именно класс с полями rating, ratingDeviation,
 * volatility, lastRatingPeriod. Внутри он хранит обычный объект-снимок
 * (структурная совместимость с интерфейсом Glicko2Player), поэтому его можно
 * передавать в updateRatings/startRatingPeriod без конвертации.
 */

import {
  newPlayer,
  updateRatingsPair,
  type UpdateResult,
} from "./glicko2";
import type { Outcome } from "./glicko2";
import type { Glicko2Config, Glicko2Player } from "./types";
import { CALIBRATION_GAMES, Glicko2RatingError } from "./types";
import type { League } from "./types";
import { playerLeague } from "./leagues";

export interface Glicko2PlayerInit {
  rating?: number;
  ratingDeviation?: number;
  volatility?: number;
  lastRatingPeriod?: number;
  ratedGamesCount?: number;
}

export class Glicko2PlayerClass implements Glicko2Player {
  readonly rating: number;
  readonly ratingDeviation: number;
  readonly volatility: number;
  readonly lastRatingPeriod: number;
  readonly ratedGamesCount: number;

  constructor(init: Glicko2PlayerInit = {}) {
    const base = newPlayer();
    const rating = init.rating ?? base.rating;
    const ratingDeviation = init.ratingDeviation ?? base.ratingDeviation;
    const volatility = init.volatility ?? base.volatility;
    if (![rating, ratingDeviation, volatility].every((v) => Number.isFinite(v))) {
      throw new Glicko2RatingError("Поля Glicko2Player должны быть числами.");
    }
    if (ratingDeviation <= 0 || volatility <= 0) {
      throw new Glicko2RatingError("RD и волатильность должны быть положительными.");
    }
    this.rating = rating;
    this.ratingDeviation = ratingDeviation;
    this.volatility = volatility;
    this.lastRatingPeriod = init.lastRatingPeriod ?? base.lastRatingPeriod;
    this.ratedGamesCount = init.ratedGamesCount ?? base.ratedGamesCount;
  }

  /** Стартовый игрок: 1500 / 350 / 0.06 (калибровка). */
  static create(init: Glicko2PlayerInit = {}): Glicko2PlayerClass {
    return new Glicko2PlayerClass(init);
  }

  /** Проецируется ли игрок в обычный объект (для БД/JSON). */
  toJSON(): Glicko2Player {
    return {
      rating: this.rating,
      ratingDeviation: this.ratingDeviation,
      volatility: this.volatility,
      lastRatingPeriod: this.lastRatingPeriod,
      ratedGamesCount: this.ratedGamesCount,
    };
  }

  /** Новая копия с изменёнными полями. */
  with(init: Glicko2PlayerInit): Glicko2PlayerClass {
    return new Glicko2PlayerClass({ ...this.toJSON(), ...init });
  }

  /** Идёт ли калибровка (< 10 рейтинговых партий). */
  get calibrating(): boolean {
    return this.ratedGamesCount < CALIBRATION_GAMES;
  }

  /** Лига для UI (null — калибровка). */
  get league(): League | null {
    return playerLeague(this);
  }

  /** Сыграть партию против соперника; исход — с точки зрения ЭТОГО игрока. */
  playOne(opponent: Glicko2PlayerClass, outcome: Outcome, config?: Glicko2Config): Glicko2PlayerClass {
    const result = this.playPair(opponent, outcome, config);
    return result.self;
  }

  /** Парная функция: возвращает новые экземпляры обоих игроков. */
  playPair(
    opponent: Glicko2PlayerClass,
    outcome: Outcome,
    config?: Glicko2Config,
  ): UpdateResult & { self: Glicko2PlayerClass; other: Glicko2PlayerClass } {
    const result = updateRatingsPair(
      [this.toJSON(), opponent.toJSON()],
      outcome,
      config,
    );
    return {
      ...result,
      self: new Glicko2PlayerClass(result.white),
      other: new Glicko2PlayerClass(result.black),
    };
  }
}
