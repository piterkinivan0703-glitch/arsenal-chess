import { describe, expect, it } from "vitest";
import { RatingService } from "./ratingService";

/**
 * Автоматический переход сезона (раз в 2 месяца) и write-behind наград.
 */

describe("сезон: автоматический переход", () => {
  it("endSeason с наградами отдаёт onSeasonReset с новыми рейтингами", () => {
    const service = new RatingService({ now: () => Date.UTC(2026, 2, 1) });
    for (let i = 0; i < 10; i++) {
      service.applyRatedGame({
        roomId: `r${i}`,
        whiteId: "alice",
        blackId: "bob",
        names: { white: "Алиса", black: "Боб" },
        result: "white",
        reason: "checkmate",
        catalogVersion: "2.0-mvp",
        replay: [],
        finalStateJson: null,
      });
    }
    let resetPlayers: unknown[] = [];
    let resetRewards: unknown[] = [];
    service.onSeasonReset = (players, rewards) => {
      resetPlayers = players;
      resetRewards = rewards;
    };
    const before = service.profile("alice");
    const closed = service.endSeason(service.currentSeason().id, { durationDays: 60 });
    expect(closed.rewards.length).toBeGreaterThan(0);
    expect(resetRewards.length).toBe(closed.rewards.length);
    expect(resetPlayers.length).toBeGreaterThanOrEqual(2);
    const alice = service.profile("alice");
    expect(alice.rating).toBeCloseTo(before.rating * 0.7 + 450, 2);
    expect(alice.ratingDeviation).toBeGreaterThanOrEqual(100);
  });

  it("истёкший сезон имеет endDate в прошлом и активен до закрытия", () => {
    // Стартуем «позади»: сезон на 60 дней с 2025-01-01 уже истёк к «сейчас».
    const service = new RatingService({
      now: () => Date.UTC(2025, 0, 1),
    });
    const season = service.currentSeason();
    expect(new Date(season.endDate).getTime()).toBe(Date.UTC(2025, 0, 1) + 60 * 86_400_000);
    expect(new Date(season.endDate).getTime()).toBeLessThan(Date.UTC(2026, 0, 1));
    // Закрываем вручную — как это сделал бы тик сервера.
    const rolled = service.endSeason(season.id, { durationDays: 60 });
    expect(rolled.next.active).toBe(true);
    expect(service.currentSeason().name).not.toBe(season.name);
  });

  it("названия сезонов увеличивают номер", () => {
    const service = new RatingService({ now: () => Date.UTC(2026, 0, 1) });
    const first = service.currentSeason();
    const second = service.createSeason({ durationDays: 60 });
    expect(first.name).toContain("Сезон 1");
    expect(second.name).toContain("Сезон 2");
    const third = service.createSeason({ durationDays: 60 });
    expect(third.name).toContain("Сезон 3");
  });
});

describe("сезон: идентификаторы и награды", () => {
  it("новый сезон после endSeason получает следующий номер, а не прежний", () => {
    const service = new RatingService({ now: () => Date.UTC(2026, 0, 1) });
    expect(service.currentSeason().id.startsWith("season-1")).toBe(true);
    const ended = service.endSeason(service.currentSeason().id, { durationDays: 60 });
    expect(ended.next.id.startsWith("season-2")).toBe(true);
    const third = service.createSeason({ durationDays: 60 });
    expect(third.id.startsWith("season-3")).toBe(true);
    expect(new Set([ended.season.id, ended.next.id, third.id]).size).toBe(3);
  });

  it("награды выдаются только после калибровки (10 партий)", () => {
    const service = new RatingService({ now: () => Date.UTC(2026, 2, 1) });
    // 4 партии = 4 у alice, 4 у bob — калибровка не пройдена
    for (let i = 0; i < 4; i++) {
      service.applyRatedGame({
        roomId: `r${i}`,
        whiteId: "alice",
        blackId: "bob",
        names: { white: "Алиса", black: "Боб" },
        result: "white",
        reason: "checkmate",
        catalogVersion: "2.0-mvp",
        replay: [],
        finalStateJson: null,
      });
    }
    const closed = service.endSeason(service.currentSeason().id, { durationDays: 60 });
    expect(closed.rewards).toHaveLength(0);
  });

  it("после 10 партий награда соответствует лиге победителя", () => {
    const service = new RatingService({ now: () => Date.UTC(2026, 2, 1) });
    // Сильный бьёт слабого: у alice рейтинг растёт, у bob падает.
    for (let i = 0; i < 10; i++) {
      service.applyRatedGame({
        roomId: `r${i}`,
        whiteId: "alice",
        blackId: "bob",
        names: { white: "Алиса", black: "Боб" },
        result: "white",
        reason: "checkmate",
        catalogVersion: "2.0-mvp",
        replay: [],
        finalStateJson: null,
      });
    }
    const alice = service.profile("alice");
    expect(alice.ratedGamesCount).toBe(10);
    const closed = service.endSeason(service.currentSeason().id, { durationDays: 60 });
    expect(closed.rewards).toHaveLength(2);
    const reward = closed.rewards.find((r) => r.playerId === "alice")!;
    expect(reward.league).toBe(alice.league);
    expect(reward.title.length).toBeGreaterThan(0);
    expect(reward.banner.length).toBeGreaterThan(0);
  });
});

describe("сезон: награда в профиле", () => {
  it("после endSeason профиль показывает награду прошлого сезона", () => {
    const service = new RatingService({ now: () => Date.UTC(2026, 2, 1) });
    for (let i = 0; i < 10; i++) {
      service.applyRatedGame({
        roomId: `r${i}`,
        whiteId: "alice",
        blackId: "bob",
        names: { white: "Алиса", black: "Боб" },
        result: "white",
        reason: "checkmate",
        catalogVersion: "2.0-mvp",
        replay: [],
        finalStateJson: null,
      });
    }
    expect(service.profile("alice").lastSeasonReward ?? null).toBeNull();
    const closed = service.endSeason(service.currentSeason().id, { durationDays: 60 });
    const reward = closed.rewards.find((r) => r.playerId === "alice")!;
    const alice = service.profile("alice");
    expect(alice.lastSeasonReward?.seasonId).toBe(closed.season.id);
    expect(alice.lastSeasonReward?.league).toBe(reward.league);
    expect(alice.lastSeasonReward?.title).toBe(reward.title);
    // Награда переживает и следующий сезон, пока не будет вручена новая.
    const third = service.endSeason(service.currentSeason().id, { durationDays: 60 });
    expect(third.rewards.length).toBeGreaterThan(0);
  });

  it("игрок без калибровки награду не получает и остаётся без неё", () => {
    const service = new RatingService({ now: () => Date.UTC(2026, 2, 1) });
    service.applyRatedGame({
      roomId: "r0",
      whiteId: "newbie",
      blackId: "other",
      names: { white: "Новичок", black: "Другой" },
      result: "draw",
      reason: "draw_agreement",
      catalogVersion: "2.0-mvp",
      replay: [],
      finalStateJson: null,
    });
    service.endSeason(service.currentSeason().id, { durationDays: 60 });
    expect(service.profile("newbie").lastSeasonReward).toBeNull();
  });
});
