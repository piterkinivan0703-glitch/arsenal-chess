import { describe, expect, it } from "vitest";
import {
  CALIBRATION_GAMES,
  DEFAULT_GLICKO2_CONFIG,
  Glicko2Player,
  Glicko2RatingError,
  LEAGUES,
  isCalibrating,
  isRatingDeviationStable,
  leagueProgress,
  newPlayer,
  playerLeague,
  ratingToLeague,
  updateRatings,
  updateRatingsPair,
} from "./index";
import type { Glicko2PlayerData as PlayerData } from "./index";

/**
 * Glicko-2: канонические свойства (сильный бьёт слабого — мало, слабый
 * сильного — много, ничья сближает), калибровка RD, границы лиг.
 */

const strong: PlayerData = {
  rating: 2000,
  ratingDeviation: 80,
  volatility: 0.06,
  lastRatingPeriod: 1,
  ratedGamesCount: 40,
};
const weak: PlayerData = {
  rating: 1400,
  ratingDeviation: 100,
  volatility: 0.06,
  lastRatingPeriod: 1,
  ratedGamesCount: 40,
};

describe("Glicko-2: стартовые значения", () => {
  it("newPlayer: 1500 / 350 / 0.06 и калибровка", () => {
    const p = newPlayer();
    expect(p.rating).toBe(1500);
    expect(p.ratingDeviation).toBe(350);
    expect(p.volatility).toBe(0.06);
    expect(p.ratedGamesCount).toBe(0);
    expect(isCalibrating(p)).toBe(true);
    expect(playerLeague(p)).toBeNull();
  });

  it("класс Glicko2Player создаётся со стартовыми значениями и валидирует вход", () => {
    const p = new Glicko2Player();
    expect(p.rating).toBe(1500);
    expect(p.ratingDeviation).toBe(350);
    expect(p.volatility).toBe(0.06);
    expect(p.calibrating).toBe(true);
    expect(() => new Glicko2Player({ rating: Number.NaN })).toThrow(Glicko2RatingError);
    expect(() => new Glicko2Player({ ratingDeviation: 0 })).toThrow(Glicko2RatingError);
    expect(new Glicko2Player().toJSON()).toMatchObject({ rating: 1500, ratedGamesCount: 0 });
  });

  it("updateRatings не мутирует входных игроков", () => {
    const a = { ...strong };
    const b = { ...weak };
    updateRatings([a, b], 1);
    expect(a).toEqual(strong);
    expect(b).toEqual(weak);
  });
});

describe("Glicko-2: направление и величина прироста", () => {
  it("победа сильного над слабым → маленький прирост", () => {
    const [winner, loser] = updateRatings([strong, weak], 1);
    expect(winner.rating).toBeGreaterThan(strong.rating);
    expect(loser.rating).toBeLessThan(weak.rating);
    expect(winner.rating - strong.rating).toBeLessThan(10);
    expect(winner.ratedGamesCount).toBe(strong.ratedGamesCount + 1);
  });

  it("победа слабого над сильным → большой прирост", () => {
    const [winner, loser] = updateRatings([weak, strong], 1);
    const weakGain = winner.rating - weak.rating;
    const strongLoss = strong.rating - loser.rating;
    // Апсет ≈ 54 пункта слабому и ≈ 34 сильному: оба — «крупные» события,
    // но приросты не симметричны: RD соперников разные, а Glicko-2
    // взвешивает влияние по уверенности (g(φ)).
    expect(weakGain).toBeGreaterThan(30);
    expect(strongLoss).toBeGreaterThan(30);
    // Симметрия «апсет сильнее, чем ожидаемая победа»:
    const [, favWinner] = updateRatings([strong, weak], 1);
    expect(weakGain).toBeGreaterThan(favWinner.rating - strong.rating);
  });

  it("ничья сближает рейтинги: слабый растёт, сильный падает", () => {
    const [whiteAfter, blackAfter] = updateRatings([weak, strong], 0.5);
    expect(whiteAfter.rating).toBeGreaterThan(weak.rating);
    expect(blackAfter.rating).toBeLessThan(strong.rating);
    const gapBefore = strong.rating - weak.rating;
    const gapAfter = blackAfter.rating - whiteAfter.rating;
    expect(gapAfter).toBeLessThan(gapBefore);
  });

  it("ничья равных по силе не меняет рейтинг заметно", () => {
    const [a, b] = updateRatings([{ ...strong }, { ...strong }], 0.5);
    expect(Math.abs(a.rating - strong.rating)).toBeLessThan(0.5);
    expect(Math.abs(b.rating - strong.rating)).toBeLessThan(0.5);
  });

  it("RD стабильного игрока после партии остаётся в узком коридоре", () => {
    // Канонический Glicko-2: при крошечном ожидаемом счёте (сильный против
    // слабого) φ' может слегка ВЫРАСТИ — «неожиданность» повышает неясность.
    // Требование разумное: RD меняется в пределах ±2% за партию.
    const [a] = updateRatings([strong, weak], 1);
    expect(Math.abs(a.ratingDeviation - strong.ratingDeviation)).toBeLessThan(
      strong.ratingDeviation * 0.02,
    );
  });

  it("RD уменьшается, когда исход был неочевиден (равные соперники)", () => {
    const even = { ...strong, ratingDeviation: 120 };
    const [a] = updateRatings([even, { ...even }], 1);
    expect(a.ratingDeviation).toBeLessThan(even.ratingDeviation);
  });

  it("волатильность остаётся в разумных пределах", () => {
    const [a] = updateRatings([strong, weak], 1);
    expect(a.volatility).toBeGreaterThan(0);
    expect(a.volatility).toBeLessThan(1);
  });

  it("исход проверяется: 0, 0.5, 1 — иначе ошибка", () => {
    expect(() => updateRatings([strong, weak], 0.7 as never)).toThrow(Glicko2RatingError);
  });

  it("updateRatingsPair возвращает дельты для UI", () => {
    const result = updateRatingsPair([strong, weak], 1);
    expect(result.whiteUpdate.delta).toBeCloseTo(result.white.rating - strong.rating, 6);
    expect(result.blackUpdate.delta).toBeCloseTo(result.black.rating - weak.rating, 6);
    expect(result.whiteUpdate.before).toBe(strong.rating);
    expect(result.blackUpdate.after).toBeCloseTo(result.black.rating, 6);
  });

  it("класс: playPair обновляет обоих и считает партии", () => {
    const a = new Glicko2Player({ rating: 1500, ratingDeviation: 350, ratedGamesCount: 0 });
    const b = new Glicko2Player({ rating: 1500, ratingDeviation: 350, ratedGamesCount: 0 });
    const result = a.playPair(b, 1);
    expect(result.self.rating).toBeGreaterThan(1500);
    expect(result.self.ratedGamesCount).toBe(1);
    expect(result.other.ratedGamesCount).toBe(1);
    // Исходная точка не мутирована (иммутабельность)
    expect(a.rating).toBe(1500);
  });
});

describe("Glicko-2: калибровка (10 партий)", () => {
  const config = DEFAULT_GLICKO2_CONFIG;

  /** Прогоняем игрока против «среднего» соперника, чередуя исходы. */
  function playGame(player: PlayerData, outcome: 0 | 0.5 | 1, opponent: PlayerData): PlayerData {
    const [next] = updateRatings([player, opponent], outcome, config);
    return next;
  }

  it("первые 10 партий RD уменьшается медленно (не более 12% за партию)", () => {
    let player = newPlayer();
    const opponent: PlayerData = { ...strong };
    for (let i = 0; i < CALIBRATION_GAMES; i++) {
      const before = player;
      player = playGame(player, 1, opponent);
      expect(player.ratingDeviation).toBeLessThanOrEqual(before.ratingDeviation);
      expect(player.ratingDeviation).toBeGreaterThanOrEqual(before.ratingDeviation * 0.88 - 1e-9);
      expect(player.ratedGamesCount).toBe(i + 1);
    }
    expect(isCalibrating(player)).toBe(false);
    // Калибровка не «схлопывает» RD в единицы
    expect(player.ratingDeviation).toBeGreaterThanOrEqual(100);
  });

  it("после 10 партий RD стабилен: дальнейшие партии меняют его на единицы", () => {
    // Калибровка закончилась — лимит «−12% за партию» снят, и RD просто
    // продолжает сходиться канонически, без скачков.
    let player = newPlayer();
    const opponent: PlayerData = { ...strong };
    for (let i = 0; i < CALIBRATION_GAMES; i++) player = playGame(player, i % 2 ? 0 : 1, opponent);
    const afterCalibration = { ...player };
    const next = playGame(player, 1, opponent);
    expect(Math.abs(afterCalibration.ratingDeviation - next.ratingDeviation)).toBeLessThan(10);
    // И при этом RD всё ещё осмысленный (не ноль)
    expect(next.ratingDeviation).toBeGreaterThan(30);
  });

  it("к 40-й партии RD сошёлся: партия меняет RD меньше, чем на пункт", () => {
    let player = newPlayer();
    const opponent: PlayerData = { ...strong };
    for (let i = 0; i < 40; i++) player = playGame(player, i % 2 ? 0 : 1, opponent);
    const before = { ...player };
    const next = playGame(player, 1, opponent);
    expect(isRatingDeviationStable(before, next)).toBe(true);
  });

  it("во время калибровки лига не показывается, после — показывается", () => {
    let player = newPlayer();
    const opponent: PlayerData = { ...strong };
    for (let i = 0; i < CALIBRATION_GAMES - 1; i++) {
      player = playGame(player, 1, opponent);
      expect(playerLeague(player)).toBeNull();
    }
    player = playGame(player, 1, opponent);
    expect(playerLeague(player)).not.toBeNull();
  });

  it("leagueProgress во время калибровки показывает долю пройденных партий", () => {
    const p = newPlayer();
    const progress = leagueProgress(p.rating, p.ratedGamesCount);
    expect(progress.league).toBeNull();
    expect(progress.progress).toBe(0);
    expect(leagueProgress(1500, 5).progress).toBeCloseTo(0.5, 6);
  });
});

describe("ratingToLeague: границы лиг", () => {
  const cases: Array<[number, string]> = [
    [0, "bronze"],
    [1000, "bronze"],
    [1199.99, "bronze"],
    [1200, "silver"],
    [1399.99, "silver"],
    [1400, "gold"],
    [1599.99, "gold"],
    [1600, "platinum"],
    [1799.99, "platinum"],
    [1800, "diamond"],
    [2099.99, "diamond"],
    [2100, "master"],
    [2600, "master"],
    [2700, "master"],
  ];
  it.each(cases)("%i → %s", (rating, league) => {
    expect(ratingToLeague(rating)).toBe(league);
  });

  it("нечисловой рейтинг не ломает UI (Бронза)", () => {
    expect(ratingToLeague(Number.NaN)).toBe("bronze");
  });

  it("диапазоны LEAGUES согласованы с ratingToLeague", () => {
    for (const info of Object.values(LEAGUES)) {
      if (Number.isFinite(info.minRating)) {
        expect(ratingToLeague(info.minRating)).toBe(info.id);
      }
      if (info.maxRating !== null) {
        expect(ratingToLeague(info.maxRating - 0.01)).toBe(info.id);
      }
    }
  });

  it("прогресс до следующей лиги: 1500 → 50% до Платины", () => {
    const progress = leagueProgress(1500, 10);
    expect(progress.league).toBe("gold");
    expect(progress.nextLeague).toBe("platinum");
    expect(progress.progress).toBeCloseTo(0.5, 6);
    expect(progress.toNext).toBe(100);
  });

  it("у Мастера прогресс максимальный и следующей лиги нет", () => {
    const progress = leagueProgress(2300, 10);
    expect(progress.league).toBe("master");
    expect(progress.nextLeague).toBeNull();
    expect(progress.progress).toBe(1);
    expect(progress.toNext).toBe(0);
  });
});

describe("Glicko-2: свойства на серии партий", () => {
  it("серия побед поднимает рейтинг монотонно, RD падает", () => {
    let me = newPlayer();
    let opponent = newPlayer();
    let previousRating = me.rating;
    for (let i = 0; i < 20; i++) {
      const [nextMe, nextOpponent] = updateRatings([me, opponent], 1);
      expect(nextMe.rating).toBeGreaterThan(previousRating);
      expect(nextMe.ratingDeviation).toBeLessThanOrEqual(me.ratingDeviation);
      previousRating = nextMe.rating;
      me = nextMe;
      opponent = nextOpponent;
    }
    expect(me.rating).toBeGreaterThan(1700);
    expect(me.ratingDeviation).toBeLessThan(200);
  });

  it("рейтинг ограничен сверху: 30 побед не уносят в бесконечность", () => {
    let me = newPlayer();
    let opponent = newPlayer();
    for (let i = 0; i < 30; i++) {
      const [nextMe, nextOpponent] = updateRatings([me, opponent], 1);
      me = nextMe;
      opponent = nextOpponent;
    }
    expect(Number.isFinite(me.rating)).toBe(true);
    expect(me.rating).toBeLessThan(3000);
  });
});
