/**
 * Рейтинговый сервис сервера: рейтинги игроков, завершение рейтинговой
 * партии, профиль/история, лидерборд, сезоны.
 *
 * Игровой цикл НЕ ждёт БД: сервис держит рейтинги и историю в памяти (источник
 * истины для матчинга и UI) и через onRatedGame/onSeasonChanged отдаёт снимки
 * в persistence (write-behind в Postgres). Без БД всё работает в памяти.
 */

import type { Color } from "@arsenal/rules-engine";
import {
  CALIBRATION_GAMES,
  SEASON_REWARDS,
  defaultSeasonName,
  newPlayer,
  ratingToLeague,
  softResetRating,
  startRatingPeriod,
  updateRatingsPair,
  type Glicko2PlayerData,
  type League,
  type RatingUpdate,
} from "@arsenal/rating";
import type { RatedGameSnapshot } from "./persistence";

/** Сезон в API-форме (ISO-даты — сериализуемы как есть). */
export interface SeasonInfo {
  id: string;
  name: string;
  startDate: string;
  endDate: string;
  active: boolean;
}

export interface RatedProfile extends Glicko2PlayerData {
  playerId: string;
  nickname: string;
  /** Лига для UI; null — идёт калибровка. */
  league: League | null;
  /** Награда за прошлый сезон (после сезонного сброса). */
  lastSeasonReward?: SeasonRewardSnapshot | null;
}

/** Награда за прошлый сезон — то, что пишется в User.seasonReward. */
export interface SeasonRewardSnapshot {
  seasonId: string;
  league: League;
  title: string;
  banner: string;
  rating: number;
}

export type GameResult = "white" | "black" | "draw";

export interface RatedGameInput {
  roomId: string;
  whiteId: string;
  blackId: string;
  names: { white: string; black: string };
  result: GameResult;
  reason: string;
  catalogVersion: string | null;
  replay: unknown[];
  initialStateJson?: string | null;
  finalStateJson: string | null;
}

export interface RatedGameOutcome {
  white: { before: number; after: number; update: RatingUpdate };
  black: { before: number; after: number; update: RatingUpdate };
  whiteLeague: League | null;
  blackLeague: League | null;
  seasonId: string;
}

export interface LeaderboardRow {
  rank: number;
  playerId: string;
  nickname: string;
  rating: number;
  ratingDeviation: number;
  league: League | null;
  ratedGamesCount: number;
}

/** Строка истории партий игрока (профиль). */
export interface HistoryRow {
  id: string;
  createdAt: string;
  /** Результат с точки зрения игрока профиля. */
  outcome: "win" | "loss" | "draw";
  /** Счет по цветам: "white" | "black" | "draw". */
  result: GameResult;
  reason: string;
  catalogVersion: string;
  opponent: { id: string; nickname: string; rating: number };
  ratingBefore: number;
  ratingAfter: number;
  /** Изменение рейтинга игрока: +12.4 / −8.1. */
  ratingDelta: number;
  replay: unknown;
}

/** Хранимая рейтинговая партия (память; в БД — RatedGame). */
interface StoredRatedGame {
  id: string;
  createdAt: string;
  seasonId: string;
  whiteId: string;
  blackId: string;
  whiteName: string;
  blackName: string;
  result: GameResult;
  reason: string;
  whiteBefore: number;
  blackBefore: number;
  whiteAfter: number;
  blackAfter: number;
  catalogVersion: string;
  replay: unknown[];
  initialStateJson: string | null;
  finalStateJson: string | null;
}

export interface SeasonCreateOptions {
  name?: string;
  durationDays: number;
  startDate?: Date;
}

export interface SeasonReward {
  seasonId: string;
  seasonName: string;
  league: League;
  title: string;
  banner: string;
  rating: number;
}

export interface RatingServiceOptions {
  initialSeason?: SeasonInfo;
  now?: () => number;
}

export function resultToScore(result: GameResult): 0 | 0.5 | 1 {
  if (result === "white") return 1;
  if (result === "black") return 0;
  return 0.5;
}

/** Исход с точки зрения цвета. */
export function scoreForColor(result: GameResult, color: Color): 0 | 0.5 | 1 {
  const white = resultToScore(result);
  return (color === "white" ? white : 1 - white) as 0 | 0.5 | 1;
}

export class RatingService {
  private readonly players = new Map<
    string,
    Glicko2PlayerData & { nickname: string; lastSeasonReward?: SeasonRewardSnapshot | null }
  >();
  private readonly seasons = new Map<string, SeasonInfo>();
  private readonly games: StoredRatedGame[] = [];
  private season: SeasonInfo;
  private counter = 0;
  /** Write-behind: завершённая рейтинговая партия → Postgres. */
  onRatedGame?: (snapshot: RatedGameSnapshot) => void;
  /** Write-behind: создание/закрытие сезона → Postgres. */
  onSeasonChanged?: (season: SeasonInfo) => void;
  /** Write-behind: сезон завершён — рейтинги/награды игроков → Postgres. */
  onSeasonReset?: (
    players: RatedProfile[],
    rewards: Array<SeasonReward & { playerId: string }>,
  ) => void;

  constructor(private readonly options: RatingServiceOptions = {}) {
    this.season = options.initialSeason ?? defaultSeason(1, options.now?.() ?? Date.now(), 60);
    this.seasons.set(this.season.id, this.season);
  }

  // ——————————————————————————————
  // Профили
  // ——————————————————————————————

  /** Профиль; новый игрок создаётся лениво (1500 / 350 / 0.06, калибровка). */
  profile(playerId: string, nickname?: string): RatedProfile {
    let p = this.players.get(playerId);
    if (!p) {
      p = { ...newPlayer(), nickname: nickname ?? "Игрок" };
      this.players.set(playerId, p);
    } else if (nickname && nickname !== p.nickname) {
      p = { ...p, nickname };
      this.players.set(playerId, p);
    }
    const league = p.ratedGamesCount >= CALIBRATION_GAMES ? ratingToLeague(p.rating) : null;
    return {
      playerId,
      nickname: p.nickname,
      rating: p.rating,
      ratingDeviation: p.ratingDeviation,
      volatility: p.volatility,
      lastRatingPeriod: p.lastRatingPeriod,
      ratedGamesCount: p.ratedGamesCount,
      league,
      lastSeasonReward: p.lastSeasonReward ?? null,
    };
  }

  allProfiles(): RatedProfile[] {
    return [...this.players.keys()].map((id) => this.profile(id));
  }

  /**
   * Этап 6: удаление аккаунта — убираем профиль и всю историю партий игрока
   * из памяти. Postgres чистит persistence.deletePlayerData.
   */
  removePlayer(playerId: string): void {
    this.players.delete(playerId);
    for (let i = this.games.length - 1; i >= 0; i--) {
      const game = this.games[i]!;
      if (game.whiteId === playerId || game.blackId === playerId) this.games.splice(i, 1);
    }
  }

  // ——————————————————————————————
  // Рейтинговая партия
  // ——————————————————————————————

  /** Посчитать новый рейтинг пары и записать игру в историю. */
  applyRatedGame(input: RatedGameInput): RatedGameOutcome {
    const whiteBefore = this.profile(input.whiteId, input.names.white);
    const blackBefore = this.profile(input.blackId, input.names.black);
    const score = resultToScore(input.result);
    const pair = updateRatingsPair([whiteBefore, blackBefore], score, undefined, {
      period: this.seasonPeriod(),
    });
    this.players.set(input.whiteId, { ...pair.white, nickname: input.names.white });
    this.players.set(input.blackId, { ...pair.black, nickname: input.names.black });

    const whiteLeague =
      pair.white.ratedGamesCount >= CALIBRATION_GAMES ? ratingToLeague(pair.white.rating) : null;
    const blackLeague =
      pair.black.ratedGamesCount >= CALIBRATION_GAMES ? ratingToLeague(pair.black.rating) : null;

    this.counter += 1;
    const stored: StoredRatedGame = {
      id: `rated_${input.roomId}_${this.counter}`,
      createdAt: new Date(this.options.now?.() ?? Date.now()).toISOString(),
      seasonId: this.season.id,
      whiteId: input.whiteId,
      blackId: input.blackId,
      whiteName: input.names.white,
      blackName: input.names.black,
      result: input.result,
      reason: input.reason,
      whiteBefore: whiteBefore.rating,
      blackBefore: blackBefore.rating,
      whiteAfter: pair.white.rating,
      blackAfter: pair.black.rating,
      catalogVersion: input.catalogVersion ?? "unknown",
      replay: input.replay,
      initialStateJson: input.initialStateJson ?? null,
      finalStateJson: input.finalStateJson,
    };
    this.games.push(stored);

    this.onRatedGame?.({
      id: stored.id,
      roomId: input.roomId,
      whiteId: input.whiteId,
      blackId: input.blackId,
      result: input.result,
      reason: input.reason,
      whiteRatingBefore: stored.whiteBefore,
      blackRatingBefore: stored.blackBefore,
      whiteRatingAfter: stored.whiteAfter,
      blackRatingAfter: stored.blackAfter,
      replay: {
        turns: input.replay,
        initialState: stored.initialStateJson,
        finalState: input.finalStateJson,
      },
      catalogVersion: stored.catalogVersion,
      seasonId: this.season.id,
      createdAt: stored.createdAt,
    });

    return {
      white: {
        before: whiteBefore.rating,
        after: pair.white.rating,
        update: { ...pair.whiteUpdate, newLeague: whiteLeague },
      },
      black: {
        before: blackBefore.rating,
        after: pair.black.rating,
        update: { ...pair.blackUpdate, newLeague: blackLeague },
      },
      whiteLeague,
      blackLeague,
      seasonId: this.season.id,
    };
  }

  /** Партия по id (для ReplayViewer). */
  game(id: string): StoredRatedGame | undefined {
    return this.games.find((g) => g.id === id);
  }

  // ——————————————————————————————
  // История / лидерборд
  // ——————————————————————————————

  /** Последние N рейтинговых партий игрока, новые сверху. */
  history(playerId: string, limit = 20): HistoryRow[] {
    const rows: HistoryRow[] = [];
    for (let i = this.games.length - 1; i >= 0 && rows.length < limit; i--) {
      const g = this.games[i]!;
      if (g.whiteId !== playerId && g.blackId !== playerId) continue;
      const isWhite = g.whiteId === playerId;
      const myScore = isWhite ? (g.result === "white" ? 1 : g.result === "draw" ? 0.5 : 0) : g.result === "black" ? 1 : g.result === "draw" ? 0.5 : 0;
      const before = isWhite ? g.whiteBefore : g.blackBefore;
      const after = isWhite ? g.whiteAfter : g.blackAfter;
      rows.push({
        id: g.id,
        createdAt: g.createdAt,
        outcome: myScore === 1 ? "win" : myScore === 0 ? "loss" : "draw",
        result: g.result,
        reason: g.reason,
        catalogVersion: g.catalogVersion,
        opponent: isWhite
          ? { id: g.blackId, nickname: g.blackName, rating: g.blackAfter }
          : { id: g.whiteId, nickname: g.whiteName, rating: g.whiteAfter },
        ratingBefore: before,
        ratingAfter: after,
        ratingDelta: after - before,
        replay: { turns: g.replay, initialState: g.initialStateJson, finalState: g.finalStateJson },
      });
    }
    return rows;
  }

  /** Топ лидерборда: по рейтингу, калибрующиеся исключены. */
  leaderboard(seasonId?: string, limit = 100): LeaderboardRow[] {
    if (seasonId && seasonId !== this.season.id && !this.seasons.has(seasonId)) return [];
    const rows = [...this.players.entries()]
      .filter(([, p]) => p.ratedGamesCount > 0)
      .map(([playerId, p]) => ({
        playerId,
        nickname: p.nickname,
        rating: p.rating,
        ratingDeviation: p.ratingDeviation,
        league: p.ratedGamesCount >= CALIBRATION_GAMES ? ratingToLeague(p.rating) : null,
        ratedGamesCount: p.ratedGamesCount,
      }))
      .sort((a, b) => b.rating - a.rating || a.nickname.localeCompare(b.nickname));
    return rows.slice(0, limit).map((row, i) => ({ rank: i + 1, ...row }));
  }

  /** Позиция игрока в полном лидерборде (для строки «вы»). */
  leaderboardRank(playerId: string): number | null {
    const all = this.leaderboard(undefined, Number.MAX_SAFE_INTEGER);
    return all.find((r) => r.playerId === playerId)?.rank ?? null;
  }

  /**
   * Массовый пересчёт RD (рейтинговый период): у неактивных RD растёт,
   * «молчуны» не держат рейтинг вечно. Возвращает период и число обновлённых.
   */
  advanceRatingPeriod(period?: number): { period: number; updated: number } {
    const ids = [...this.players.keys()];
    const list = ids.map((id) => this.players.get(id)!);
    const maxPeriod = list.reduce((m, p) => Math.max(m, p.lastRatingPeriod ?? 0), 0);
    const target = period ?? Math.max(maxPeriod + 1, this.seasonPeriod());
    const result = startRatingPeriod(list, target);
    for (let i = 0; i < ids.length; i++) {
      const next = result.players[i]!;
      this.players.set(ids[i]!, { ...next, nickname: list[i]!.nickname });
    }
    return { period: result.period, updated: result.updated };
  }

  /** Друзья — заглушка этапа: соперники из последних партий игрока. */
  friendsFromRecentGames(playerId: string, limit = 20): LeaderboardRow[] {
    const seen = new Set<string>();
    const rows: LeaderboardRow[] = [];
    const history = this.history(playerId, limit);
    for (const h of history) {
      if (seen.has(h.opponent.id)) continue;
      seen.add(h.opponent.id);
      const p = this.players.get(h.opponent.id);
      if (!p) continue;
      rows.push({
        rank: 0,
        playerId: h.opponent.id,
        nickname: p.nickname,
        rating: p.rating,
        ratingDeviation: p.ratingDeviation,
        league: p.ratedGamesCount >= CALIBRATION_GAMES ? ratingToLeague(p.rating) : null,
        ratedGamesCount: p.ratedGamesCount,
      });
    }
    return rows;
  }

  // ——————————————————————————————
  // Сезоны
  // ——————————————————————————————

  currentSeason(): SeasonInfo {
    return { ...this.season };
  }

  listSeasons(): SeasonInfo[] {
    return [...this.seasons.values()].map((s) => ({ ...s }));
  }

  /** Номер периода Glicko-2 = число дней с начала сезона. */
  private seasonPeriod(): number {
    const start = new Date(this.season.startDate).getTime();
    const now = this.options.now?.() ?? Date.now();
    return Math.max(0, Math.floor((now - start) / (24 * 3600 * 1000)));
  }

  /** Создать сезон; предыдущий активный закрывается. */
  createSeason(opts: SeasonCreateOptions): SeasonInfo {
    const now = this.options.now ? this.options.now() : Date.now();
    const start = opts.startDate ?? new Date(now);
    const index = this.nextSeasonIndex();
    const id = `season-${index}-${start.getTime()}`;
    return this.openSeason({
      id,
      name: opts.name?.trim() || defaultSeasonName(index, start),
      durationDays: opts.durationDays,
      start,
    });
  }

  /**
   * Следующий номер сезона. Считаем по уже выданным номерам, а не по
   * `seasons.size`: id посезонно уникальны, но размер карты зависит от
   * того, сколько сезонов успело побывать активными.
   */
  private nextSeasonIndex(): number {
    let max = 0;
    for (const s of this.seasons.values()) {
      const match = /^season-(\d+)(?:-|$)/.exec(s.id);
      if (match) max = Math.max(max, Number(match[1]));
    }
    return Math.max(max, this.seasons.size) + 1;
  }

  private openSeason(opts: {
    id: string;
    name: string;
    durationDays: number;
    start: Date;
  }): SeasonInfo {
    if (this.season.active) {
      const closed: SeasonInfo = { ...this.season, active: false };
      this.seasons.set(closed.id, closed);
      this.onSeasonChanged?.(closed);
    }
    const end = new Date(opts.start.getTime() + Math.max(1, opts.durationDays) * 24 * 3600 * 1000);
    const season: SeasonInfo = {
      id: opts.id,
      name: opts.name,
      startDate: opts.start.toISOString(),
      endDate: end.toISOString(),
      active: true,
    };
    this.season = season;
    this.seasons.set(season.id, season);
    this.onSeasonChanged?.(season);
    return { ...season };
  }

  /**
   * Завершить сезон: награды за лиги, мягкий сброс (rating*0.7+1500*0.3,
   * RD=max(RD,100)), открытие следующего сезона. Возвращает награды.
   */
  endSeason(
    seasonId: string,
    next?: SeasonCreateOptions,
  ): { season: SeasonInfo; next: SeasonInfo; rewards: Array<SeasonReward & { playerId: string }> } {
    const closed = this.seasons.get(seasonId);
    if (!closed) throw new Error(`Сезон ${seasonId} не найден.`);
    const rewards: Array<SeasonReward & { playerId: string }> = [];
    for (const [playerId, p] of this.players) {
      if (p.ratedGamesCount < CALIBRATION_GAMES) continue;
      const league = ratingToLeague(p.rating);
      rewards.push({
        playerId,
        seasonId: closed.id,
        seasonName: closed.name,
        league,
        title: SEASON_REWARDS[league].title,
        banner: SEASON_REWARDS[league].banner,
        rating: p.rating,
      });
    }
    const closedSeason: SeasonInfo = { ...closed, active: false };
    this.seasons.set(closed.id, closedSeason);
    this.onSeasonChanged?.(closedSeason);
    const now = this.options.now ? this.options.now() : Date.now();
    const start = next?.startDate ?? new Date(now);
    const index = this.nextSeasonIndex();
    const created = this.openSeason({
      id: `season-${index}-${start.getTime()}`,
      name: next?.name?.trim() || defaultSeasonName(index, start),
      durationDays: next?.durationDays ?? 60,
      start,
    });
    const rewardByPlayer = new Map(rewards.map((r) => [r.playerId, r]));
    for (const [playerId, p] of this.players) {
      const reset = softResetRating(p, this.seasonPeriod());
      const reward = rewardByPlayer.get(playerId);
      // Награда запоминается до следующего сезона и попадает в профиль/БД.
      const lastSeasonReward: SeasonRewardSnapshot | null = reward
        ? {
            seasonId: reward.seasonId,
            league: reward.league,
            title: reward.title,
            banner: reward.banner,
            rating: reward.rating,
          }
        : p.lastSeasonReward ?? null;
      this.players.set(playerId, { ...reset, nickname: p.nickname, lastSeasonReward });
    }
    this.onSeasonReset?.(this.allProfiles(), rewards);
    return { season: closedSeason, next: created, rewards };
  }
}

/** Сезон по умолчанию: «Сезон 1: …», 60 дней с сегодняшней полуночи UTC. */
function defaultSeason(index: number, nowMs: number, days: number): SeasonInfo {
  const now = new Date(nowMs);
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const end = new Date(start.getTime() + days * 24 * 3600 * 1000);
  return {
    id: `season-${index}`,
    name: defaultSeasonName(index, start),
    startDate: start.toISOString(),
    endDate: end.toISOString(),
    active: true,
  };
}
