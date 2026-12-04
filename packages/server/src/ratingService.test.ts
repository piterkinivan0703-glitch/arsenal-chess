import { describe, expect, it } from "vitest";
import { CALIBRATION_GAMES } from "@arsenal/rating";
import { RatingService, resultToScore, scoreForColor } from "./ratingService";
import type { RatedGameInput } from "./ratingService";

/**
 * Рейтинговый сервис: Glicko-2 после партий, история с «+12/−8», лидерборд,
 * сезоны (награды + мягкий сброс), write-behind снимки.
 */

function makeService(nowMs = Date.UTC(2026, 0, 15, 12)) {
  const service = new RatingService({ now: () => nowMs });
  const rated: unknown[] = [];
  const seasons: unknown[] = [];
  service.onRatedGame = (snapshot) => rated.push(snapshot);
  service.onSeasonChanged = (season) => seasons.push(season);
  return { service, rated, seasons, nowMs };
}

function game(
  roomId: string,
  whiteId: string,
  blackId: string,
  result: "white" | "black" | "draw",
  reason = result === "draw" ? "draw_agreement" : "checkmate",
): RatedGameInput {
  return {
    roomId,
    whiteId,
    blackId,
    names: { white: `Игрок ${whiteId}`, black: `Игрок ${blackId}` },
    result,
    reason,
    catalogVersion: "2.0-mvp",
    replay: [{ casts: [], move: { pieceId: "w1", to: "e3" } }],
    finalStateJson: "{}",
  };
}

describe("RatingService: рейтинговые партии", () => {
  it("новый игрок: 1500/350/0.06, калибровка, лига null", () => {
    const { service } = makeService();
    const profile = service.profile("alice", "Алиса");
    expect(profile.rating).toBe(1500);
    expect(profile.ratingDeviation).toBe(350);
    expect(profile.volatility).toBe(0.06);
    expect(profile.league).toBeNull();
    expect(profile.ratedGamesCount).toBe(0);
  });

  it("партия обновляет рейтинги обеих сторон и пишет RatedGame-снимок", () => {
    const { service, rated } = makeService();
    const outcome = service.applyRatedGame(game("r1", "alice", "bob", "white"));
    expect(outcome.white.after).toBeGreaterThan(1500);
    expect(outcome.black.after).toBeLessThan(1500);
    expect(outcome.white.update.delta).toBeGreaterThan(0);
    expect(outcome.black.update.delta).toBeLessThan(0);
    expect(rated).toHaveLength(1);
    const snapshot = rated[0] as Record<string, unknown>;
    expect(snapshot).toMatchObject({
      roomId: "r1",
      whiteId: "alice",
      blackId: "bob",
      result: "white",
      catalogVersion: "2.0-mvp",
      seasonId: outcome.seasonId,
    });
    expect(snapshot.replay).toMatchObject({ turns: expect.any(Array) });
  });

  it("история: с точки зрения игрока, дельта рейтинга «до/после», новый сверху", () => {
    const { service } = makeService();
    service.applyRatedGame(game("r1", "alice", "bob", "white"));
    service.applyRatedGame(game("r2", "alice", "bob", "black"));
    const history = service.history("alice");
    expect(history).toHaveLength(2);
    expect(history[0]!.id).toBe("rated_r2_2");
    expect(history[0]!.outcome).toBe("loss");
    expect(history[0]!.ratingDelta).toBeLessThan(0);
    expect(history[1]!.outcome).toBe("win");
    expect(history[1]!.ratingDelta).toBeGreaterThan(0);
    expect(history[0]!.opponent.nickname).toBe("Игрок bob");
    // Симметрия: у Боба те же партии с обратным исходом.
    const bobHistory = service.history("bob");
    expect(bobHistory[0]!.outcome).toBe("win");
  });

  it("история ограничена 20 последними партиями", () => {
    const { service } = makeService();
    for (let i = 0; i < 25; i++) {
      service.applyRatedGame(game(`r${i}`, "alice", "bob", i % 2 === 0 ? "white" : "black"));
    }
    expect(service.history("alice")).toHaveLength(20);
    expect(service.history("alice", 5)).toHaveLength(5);
  });

  it("ничья: рейтинги сближаются", () => {
    const { service } = makeService();
    const outcome = service.applyRatedGame(game("r1", "alice", "bob", "draw", "draw_agreement"));
    expect(outcome.white.update.delta).toBeCloseTo(0, 6);
    expect(outcome.black.update.delta).toBeCloseTo(0, 6);
    expect(service.history("alice")[0]!.outcome).toBe("draw");
  });

  it("после 10 партий появляется лига", () => {
    const { service } = makeService();
    for (let i = 0; i < CALIBRATION_GAMES; i++) {
      service.applyRatedGame(game(`r${i}`, "alice", "bob", "white"));
    }
    const alice = service.profile("alice");
    expect(alice.ratedGamesCount).toBe(CALIBRATION_GAMES);
    expect(alice.league).not.toBeNull();
    expect(service.history("alice")[0]!.ratingAfter).toBeGreaterThan(1500);
  });
});

describe("RatingService: лидерборд и друзья", () => {
  it("лидерборд упорядочен по рейтингу, калибрующиеся не в топе", () => {
    const { service } = makeService();
    for (let i = 0; i < 3; i++) service.applyRatedGame(game(`a${i}`, "alice", "bob", "white"));
    service.applyRatedGame(game("c1", "carol", "dave", "white"));
    const board = service.leaderboard();
    expect(board[0]!.playerId).toBe("alice");
    expect(board.every((row) => row.ratedGamesCount > 0)).toBe(true);
    expect(board.map((r) => r.rank)).toEqual(board.map((_, i) => i + 1));
  });

  it("leaderboardRank находит позицию вне топ-100", () => {
    const { service } = makeService();
    // Каждая партия добавляет двух новых игроков — всего 260.
    for (let i = 0; i < 130; i++) {
      const winner = `w${i}`;
      const loser = `l${i}`;
      service.applyRatedGame(game(`g${i}`, winner, loser, "white"));
    }
    const board = service.leaderboard(undefined, 100);
    expect(board).toHaveLength(100);
    // Проигравшие гарантированно вне топ-100.
    const outside = service.leaderboard(undefined, Number.MAX_SAFE_INTEGER).filter((r) => r.rank > 100);
    expect(outside.length).toBe(160);
    const target = outside[0]!;
    expect(service.leaderboardRank(target.playerId)).toBe(target.rank);
  });

  it("строка «вы»: ранк выше 100 при 130 игроках", () => {
    const { service } = makeService();
    for (let i = 0; i < 130; i++) {
      service.applyRatedGame(game(`g${i}`, `w${i}`, `l${i}`, "white"));
    }
    const all = service.leaderboard(undefined, Number.MAX_SAFE_INTEGER);
    expect(all).toHaveLength(260);
    const me = all[all.length - 1]!;
    expect(me.rank).toBe(260);
    expect(me.rank).toBeGreaterThan(100);
    expect(service.leaderboardRank(me.playerId)).toBe(260);
  });

  it("друзья — соперники из последних партий без дублей", () => {
    const { service } = makeService();
    service.applyRatedGame(game("r1", "alice", "bob", "white"));
    service.applyRatedGame(game("r2", "alice", "bob", "black"));
    service.applyRatedGame(game("r3", "alice", "carol", "draw", "draw_agreement"));
    const friends = service.friendsFromRecentGames("alice");
    expect(friends.map((f) => f.playerId)).toEqual(["carol", "bob"]);
    expect(friends[0]!.nickname).toContain("carol");
  });
});

describe("RatingService: сезоны", () => {
  it("по умолчанию активный сезон с названием и границами", () => {
    const { service } = makeService();
    const season = service.currentSeason();
    expect(season.active).toBe(true);
    expect(season.name).toContain("Сезон 1");
    expect(new Date(season.endDate).getTime()).toBeGreaterThan(new Date(season.startDate).getTime());
  });

  it("создание сезона закрывает предыдущий", () => {
    const { service, seasons } = makeService();
    const first = service.currentSeason();
    const second = service.createSeason({ name: "Сезон 2: Весна 2026", durationDays: 60 });
    expect(second.active).toBe(true);
    expect(second.name).toBe("Сезон 2: Весна 2026");
    expect(service.currentSeason().id).toBe(second.id);
    const closed = service.listSeasons().find((s) => s.id === first.id);
    expect(closed?.active).toBe(false);
    expect(seasons.length).toBeGreaterThan(0);
  });

  it("завершение сезона: награды за лигу + мягкий сброс", () => {
    const { service } = makeService();
    for (let i = 0; i < CALIBRATION_GAMES; i++) {
      service.applyRatedGame(game(`r${i}`, "alice", "bob", "white"));
    }
    const before = service.profile("alice");
    expect(before.league).not.toBeNull();
    const seasonId = service.currentSeason().id;
    const result = service.endSeason(seasonId, { durationDays: 60, name: "Сезон 2" });
    expect(result.rewards.length).toBeGreaterThanOrEqual(1);
    const reward = result.rewards.find((r) => r.playerId === "alice")!;
    expect(reward.league).toBe(before.league);
    expect(reward.title.length).toBeGreaterThan(0);
    const after = service.profile("alice");
    // Мягкий сброс: rating*0.7 + 1500*0.3, RD >= 100.
    expect(after.rating).toBeCloseTo(before.rating * 0.7 + 1500 * 0.3, 2);
    expect(after.ratingDeviation).toBeGreaterThanOrEqual(100);
    expect(after.ratedGamesCount).toBe(CALIBRATION_GAMES); // калибровка сохраняется
    expect(result.next.active).toBe(true);
  });

  it("завершение несуществующего сезона — ошибка", () => {
    const { service } = makeService();
    expect(() => service.endSeason("нет такого")).toThrow();
  });

  it("advanceRatingPeriod поднимает RD у неактивных", () => {
    const { service } = makeService();
    service.applyRatedGame(game("r1", "alice", "bob", "white"));
    const before = service.profile("alice");
    const result = service.advanceRatingPeriod();
    expect(result.period).toBeGreaterThan(before.lastRatingPeriod);
    const after = service.profile("alice");
    expect(after.ratingDeviation).toBeGreaterThanOrEqual(before.ratingDeviation);
  });
});

describe("Счёт результата", () => {
  it("resultToScore/scoreForColor", () => {
    expect(resultToScore("white")).toBe(1);
    expect(resultToScore("black")).toBe(0);
    expect(resultToScore("draw")).toBe(0.5);
    expect(scoreForColor("white", "white")).toBe(1);
    expect(scoreForColor("white", "black")).toBe(0);
    expect(scoreForColor("draw", "black")).toBe(0.5);
  });
});
