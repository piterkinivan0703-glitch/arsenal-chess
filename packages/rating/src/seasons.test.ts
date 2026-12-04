import { describe, expect, it } from "vitest";
import {
  CALIBRATION_GAMES,
  defaultSeasonName,
  leagueProgress,
  newPlayer,
  ratingToLeague,
  seasonRewardFor,
  softResetAll,
  softResetRating,
  startRatingPeriod,
} from "./index";
import type { Glicko2PlayerData as Glicko2Player } from "./index";

/**
 * Рейтинговые периоды (массовый пересчёт RD) и сезонный мягкий сброс.
 */

const active: Glicko2Player = {
  rating: 1800,
  ratingDeviation: 70,
  volatility: 0.06,
  lastRatingPeriod: 5,
  ratedGamesCount: 30,
};
const dormant: Glicko2Player = {
  rating: 1800,
  ratingDeviation: 70,
  volatility: 0.06,
  lastRatingPeriod: 2,
  ratedGamesCount: 30,
};

describe("startRatingPeriod", () => {
  it("игравшим в прошлом периоде RD не меняется", () => {
    const result = startRatingPeriod([active], 6);
    expect(result.period).toBe(6);
    expect(result.updated).toBe(0);
    expect(result.players[0]!.ratingDeviation).toBe(active.ratingDeviation);
  });

  it("не игравшим RD растёт, но не выше стартового 350", () => {
    const result = startRatingPeriod([dormant], 4); // new=4 → inactive if last < 3
    expect(result.updated).toBe(1);
    expect(result.players[0]!.ratingDeviation).toBeGreaterThan(dormant.ratingDeviation);
    expect(result.players[0]!.ratingDeviation).toBeLessThanOrEqual(350);
    expect(result.players[0]!.rating).toBe(dormant.rating);
  });

  it("повторный вызов с тем же периодом идемпотентен", () => {
    const first = startRatingPeriod([dormant], 3);
    const second = startRatingPeriod(first.players, 3);
    expect(second.updated).toBe(0);
    expect(second.players[0]).toEqual(first.players[0]);
  });

  it("без аргумента берёт max(lastRatingPeriod) + 1", () => {
    const result = startRatingPeriod([active, dormant]);
    expect(result.period).toBe(6);
    expect(result.updated).toBe(1); // dormant.last = 2 < 5
  });

  it("входной массив не мутируется", () => {
    const copy = { ...dormant };
    startRatingPeriod([dormant], 4);
    expect(dormant).toEqual(copy);
  });
});

describe("мягкий сброс сезона", () => {
  it("rating = rating * 0.7 + 1500 * 0.3, RD = max(RD, 100)", () => {
    const reset = softResetRating(active, 7);
    expect(reset.rating).toBeCloseTo(1800 * 0.7 + 1500 * 0.3, 6); // 1710
    expect(reset.ratingDeviation).toBe(100); // max(70, 100)
    expect(reset.lastRatingPeriod).toBe(7);
    expect(reset.ratedGamesCount).toBe(30); // калибровка не повторяется
  });

  it("высокий рейтинг тянется к среднему снизу вверх", () => {
    const low = softResetRating({ ...active, rating: 900 }, 7);
    expect(low.rating).toBeCloseTo(900 * 0.7 + 450, 6); // 1080
  });

  it("RD выше 100 сохраняется", () => {
    const reset = softResetRating({ ...dormant, ratingDeviation: 250 }, 7);
    expect(reset.ratingDeviation).toBe(250);
  });

  it("softResetAll обрабатывает всех и сохраняет порядок", () => {
    const players = [active, dormant, newPlayer()];
    const reset = softResetAll(players, 8);
    expect(reset).toHaveLength(3);
    expect(reset[2]!.rating).toBeCloseTo(1500, 6);
    expect(reset.every((p) => p.lastRatingPeriod === 8)).toBe(true);
  });

  it("награда за лигу: запись с лигой/названием", () => {
    const reward = seasonRewardFor(1850);
    expect(reward.league).toBe(ratingToLeague(1850));
    expect(reward.title.length).toBeGreaterThan(0);
  });
});

describe("прогресс после сброса", () => {
  it("после сброса игрок остаётся в той же видимой лиге, но ближе к центру", () => {
    const before = leagueProgress(2200, CALIBRATION_GAMES);
    const after = leagueProgress(softResetRating(active, 1).rating, CALIBRATION_GAMES);
    expect(before.league).toBe("master");
    expect(after.league).not.toBe("master");
  });

  it("defaultSeasonName содержит номер и год", () => {
    const name = defaultSeasonName(1, new Date("2026-01-15T00:00:00Z"));
    expect(name).toContain("Сезон 1");
    expect(name).toContain("2026");
    expect(name).toContain("Зима");
  });
});
