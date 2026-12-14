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
} from "@arsenal/rating";
import { createAccount, DEFAULT_EQUIPPED, isFreeItem, mergeAccounts, normalizeAccount } from "@arsenal/cosmetics";
import type { CosmeticAccount, CosmeticType, Equipped } from "@arsenal/cosmetics";
import { COSMETIC_ITEMS_BY_ID } from "@arsenal/cosmetics";
import type { LeaderboardEntryView, ProfileMsg } from "./protocol";
import {
  defaultSeason,
  resultToScore,
  type LeaderboardRow,
  type RatedGameInput,
  type RatedGameOutcome,
  type RatedProfile,
  type SeasonCreateOptions,
  type SeasonInfo,
  type SeasonReward,
  type SeasonRewardSnapshot,
} from "./ratingService";
import { anonPlayerId } from "./playerId";

/** Данные завершённой casual-партии (для таблицы Game). */
export interface FinishedGameInfo {
  roomId: string;
  result: "white" | "black" | "draw";
  reason: string;
  catalogVersion: string | null;
  replay: unknown[];
  initialStateJson?: string | null;
  finalStateJson: string | null;
  names: { white: string; black: string };
}

interface UserRow {
  id: string;
  email: string | null;
  nickname: string;
  createdAt: string;
  glickoRating: number;
  glickoRD: number;
  glickoVolatility: number;
  ratedGamesCount: number;
  currentLeague: string | null;
  seasonId: string;
  lastRatingPeriod: number;
  seasonReward: string | null;
  gold: number;
  lastDailyBonus: string | null;
}

interface SeasonRow {
  id: string;
  name: string;
  startDate: string;
  endDate: string;
  active: number;
  createdAt: string;
}

interface RatedGameRow {
  id: string;
  whiteId: string;
  blackId: string;
  result: string;
  reason: string;
  whiteRatingBefore: number;
  blackRatingBefore: number;
  whiteRatingAfter: number;
  blackRatingAfter: number;
  replay: string;
  catalogVersion: string;
  seasonId: string;
  createdAt: string;
  whiteNickname?: string;
  blackNickname?: string;
  whiteCurrentRating?: number;
  blackCurrentRating?: number;
}

interface UserCosmeticRow {
  id: string;
  userId: string;
  itemId: string;
  equipped: number;
}

function parseJsonSafe<T>(raw: string | null | undefined): T | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function rowToSeason(r: SeasonRow): SeasonInfo {
  return {
    id: r.id,
    name: r.name,
    startDate: r.startDate,
    endDate: r.endDate,
    active: Boolean(r.active),
  };
}

function rowToProfile(r: UserRow): RatedProfile {
  const league =
    r.ratedGamesCount >= CALIBRATION_GAMES ? ratingToLeague(r.glickoRating) : null;
  return {
    playerId: r.id,
    nickname: r.nickname,
    rating: r.glickoRating,
    ratingDeviation: r.glickoRD,
    volatility: r.glickoVolatility,
    ratedGamesCount: r.ratedGamesCount,
    lastRatingPeriod: r.lastRatingPeriod,
    league,
    lastSeasonReward: parseJsonSafe<SeasonRewardSnapshot>(r.seasonReward),
  };
}

function nextSeasonIndexFromList(seasons: SeasonInfo[]): number {
  let max = 0;
  for (const s of seasons) {
    const match = /^season-(\d+)(?:-|$)/.exec(s.id);
    if (match) max = Math.max(max, Number(match[1]));
  }
  return Math.max(max, seasons.length) + 1;
}

function seasonPeriod(season: SeasonInfo, nowMs: number): number {
  const start = new Date(season.startDate).getTime();
  return Math.max(0, Math.floor((nowMs - start) / (24 * 3600 * 1000)));
}

/**
 * Обёртка над Cloudflare D1 (prepare / first / all / run / batch).
 * Заменяет Prisma + Postgres из packages/server.
 */
export class D1Store {
  constructor(
    private readonly db: D1Database,
    private readonly now: () => number = () => Date.now(),
  ) {}

  // ——————————————————————————————
  // Сезоны
  // ——————————————————————————————

  async ensureSeason(autoRollover = true): Promise<SeasonInfo> {
    const nowMs = this.now();
    const row = await this.db
      .prepare("SELECT * FROM Season WHERE active = 1 ORDER BY createdAt DESC LIMIT 1")
      .first<SeasonRow>();

    if (!row) {
      const initial = defaultSeason(1, nowMs, 60);
      await this.db
        .prepare(
          `INSERT OR IGNORE INTO Season (id, name, startDate, endDate, active)
           VALUES (?, ?, ?, ?, ?)`,
        )
        .bind(initial.id, initial.name, initial.startDate, initial.endDate, 1)
        .run();
      return initial;
    }

    const current = rowToSeason(row);
    if (autoRollover && new Date(current.endDate).getTime() <= nowMs) {
      try {
        const rolled = await this.endSeason(current.id, { durationDays: 60 });
        return rolled.next;
      } catch {
        return current;
      }
    }
    return current;
  }

  async listSeasons(): Promise<SeasonInfo[]> {
    await this.ensureSeason(false);
    const { results } = await this.db
      .prepare("SELECT * FROM Season ORDER BY createdAt ASC, rowid ASC")
      .all<SeasonRow>();
    return results.map(rowToSeason);
  }

  async createSeason(opts: SeasonCreateOptions): Promise<SeasonInfo> {
    const nowMs = this.now();
    const existing = await this.listSeasons();
    const start = opts.startDate ?? new Date(nowMs);
    const index = nextSeasonIndexFromList(existing);
    const id = `season-${index}-${start.getTime()}`;
    const name = opts.name?.trim() || defaultSeasonName(index, start);
    const end = new Date(
      start.getTime() + Math.max(1, opts.durationDays) * 24 * 3600 * 1000,
    );
    const season: SeasonInfo = {
      id,
      name,
      startDate: start.toISOString(),
      endDate: end.toISOString(),
      active: true,
    };

    await this.db.batch([
      this.db.prepare("UPDATE Season SET active = 0 WHERE active = 1"),
      this.db
        .prepare(
          `INSERT INTO Season (id, name, startDate, endDate, active)
           VALUES (?, ?, ?, ?, 1)`,
        )
        .bind(season.id, season.name, season.startDate, season.endDate),
    ]);

    return season;
  }

  async endSeason(
    seasonId: string,
    next?: SeasonCreateOptions,
  ): Promise<{
    season: SeasonInfo;
    next: SeasonInfo;
    rewards: Array<SeasonReward & { playerId: string }>;
  }> {
    const targetRow = await this.db
      .prepare("SELECT * FROM Season WHERE id = ?")
      .bind(seasonId)
      .first<SeasonRow>();
    if (!targetRow) {
      throw new Error(`Сезон ${seasonId} не найден.`);
    }

    const closedSeason: SeasonInfo = { ...rowToSeason(targetRow), active: false };
    const { results: users } = await this.db
      .prepare("SELECT * FROM User")
      .all<UserRow>();

    const rewards: Array<SeasonReward & { playerId: string }> = [];
    for (const u of users) {
      if (u.ratedGamesCount < CALIBRATION_GAMES) continue;
      const league = ratingToLeague(u.glickoRating);
      rewards.push({
        playerId: u.id,
        seasonId: closedSeason.id,
        seasonName: closedSeason.name,
        league,
        title: SEASON_REWARDS[league].title,
        banner: SEASON_REWARDS[league].banner,
        rating: u.glickoRating,
      });
    }

    const existing = await this.listSeasons();
    const nowMs = this.now();
    const start = next?.startDate ?? new Date(nowMs);
    const index = nextSeasonIndexFromList(existing);
    const nextSeason: SeasonInfo = {
      id: `season-${index}-${start.getTime()}`,
      name: next?.name?.trim() || defaultSeasonName(index, start),
      startDate: start.toISOString(),
      endDate: new Date(
        start.getTime() + Math.max(1, next?.durationDays ?? 60) * 24 * 3600 * 1000,
      ).toISOString(),
      active: true,
    };

    const period = seasonPeriod(nextSeason, nowMs);
    const rewardByPlayer = new Map(rewards.map((r) => [r.playerId, r]));

    const stmts: D1PreparedStatement[] = [
      this.db.prepare("UPDATE Season SET active = 0 WHERE active = 1 OR id = ?").bind(seasonId),
      this.db
        .prepare(
          `INSERT INTO Season (id, name, startDate, endDate, active)
           VALUES (?, ?, ?, ?, 1)`,
        )
        .bind(nextSeason.id, nextSeason.name, nextSeason.startDate, nextSeason.endDate),
    ];

    for (const u of users) {
      const player: Glicko2PlayerData = {
        rating: u.glickoRating,
        ratingDeviation: u.glickoRD,
        volatility: u.glickoVolatility,
        ratedGamesCount: u.ratedGamesCount,
        lastRatingPeriod: u.lastRatingPeriod,
      };
      const reset = softResetRating(player, period);
      const reward = rewardByPlayer.get(u.id);
      const rewardJson = reward
        ? JSON.stringify({
            seasonId: reward.seasonId,
            league: reward.league,
            title: reward.title,
            banner: reward.banner,
            rating: reward.rating,
          })
        : u.seasonReward;
      const newLeague =
        reset.ratedGamesCount >= CALIBRATION_GAMES ? ratingToLeague(reset.rating) : null;

      stmts.push(
        this.db
          .prepare(
            `UPDATE User SET
               glickoRating = ?,
               glickoRD = ?,
               glickoVolatility = ?,
               ratedGamesCount = ?,
               currentLeague = ?,
               seasonId = ?,
               lastRatingPeriod = ?,
               seasonReward = ?
             WHERE id = ?`,
          )
          .bind(
            reset.rating,
            reset.ratingDeviation,
            reset.volatility,
            reset.ratedGamesCount,
            newLeague,
            nextSeason.id,
            reset.lastRatingPeriod,
            rewardJson,
            u.id,
          ),
      );
    }

    await this.db.batch(stmts);
    return { season: closedSeason, next: nextSeason, rewards };
  }

  // ——————————————————————————————
  // Пользователи и рейтинги
  // ——————————————————————————————

  async ensureProfile(playerId: string, nickname?: string): Promise<RatedProfile> {
    const existing = await this.db
      .prepare("SELECT * FROM User WHERE id = ?")
      .bind(playerId)
      .first<UserRow>();
    if (existing) {
      if (nickname && nickname !== existing.nickname) {
        await this.db
          .prepare("UPDATE User SET nickname = ? WHERE id = ?")
          .bind(nickname, playerId)
          .run();
        existing.nickname = nickname;
      }
      return rowToProfile(existing);
    }
    const base = newPlayer();
    const nick = nickname ?? "Игрок";
    await this.db
      .prepare(
        `INSERT OR IGNORE INTO User (id, nickname, glickoRating, glickoRD, glickoVolatility, ratedGamesCount, lastRatingPeriod)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        playerId,
        nick,
        base.rating,
        base.ratingDeviation,
        base.volatility,
        base.ratedGamesCount,
        base.lastRatingPeriod,
      )
      .run();
    const inserted = await this.db
      .prepare("SELECT * FROM User WHERE id = ?")
      .bind(playerId)
      .first<UserRow>();
    if (inserted) return rowToProfile(inserted);
    return {
      playerId,
      nickname: nick,
      ...base,
      league: null,
      lastSeasonReward: null,
    };
  }

  /**
   * Вычисляет новые рейтинги пары (синхронно по уже загруженным или загружаемым
   * профилям) и возвращает { outcome, persistTask } — запись в D1 можно отправить
   * в waitUntil, чтобы не задерживать ответ game_over.
   */
  async computeAndQueueRatedGame(
    input: RatedGameInput,
    autoRollover = true,
  ): Promise<{ outcome: RatedGameOutcome; persist: () => Promise<void> }> {
    const season = await this.ensureSeason(autoRollover);
    const whiteBefore = await this.ensureProfile(input.whiteId, input.names.white);
    const blackBefore = await this.ensureProfile(input.blackId, input.names.black);
    const nowMs = this.now();
    const period = seasonPeriod(season, nowMs);

    const score = resultToScore(input.result);
    const pair = updateRatingsPair([whiteBefore, blackBefore], score, undefined, { period });

    const whiteLeague =
      pair.white.ratedGamesCount >= CALIBRATION_GAMES ? ratingToLeague(pair.white.rating) : null;
    const blackLeague =
      pair.black.ratedGamesCount >= CALIBRATION_GAMES ? ratingToLeague(pair.black.rating) : null;

    const gameId = `rated_${input.roomId}_${nowMs}_${Math.random().toString(36).slice(2, 7)}`;
    const createdAt = new Date(nowMs).toISOString();
    const replayJson = JSON.stringify({
      turns: input.replay,
      initialState: input.initialStateJson ?? null,
      finalState: input.finalStateJson,
    });
    const catalogVersion = input.catalogVersion ?? "unknown";

    const outcome: RatedGameOutcome = {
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
      seasonId: season.id,
    };

    const persist = async () => {
      await this.db.batch([
        this.db
          .prepare(
            `UPDATE User SET
               nickname = ?,
               glickoRating = ?,
               glickoRD = ?,
               glickoVolatility = ?,
               ratedGamesCount = ?,
               currentLeague = ?,
               seasonId = ?,
               lastRatingPeriod = ?
             WHERE id = ?`,
          )
          .bind(
            input.names.white,
            pair.white.rating,
            pair.white.ratingDeviation,
            pair.white.volatility,
            pair.white.ratedGamesCount,
            whiteLeague,
            season.id,
            pair.white.lastRatingPeriod,
            input.whiteId,
          ),
        this.db
          .prepare(
            `UPDATE User SET
               nickname = ?,
               glickoRating = ?,
               glickoRD = ?,
               glickoVolatility = ?,
               ratedGamesCount = ?,
               currentLeague = ?,
               seasonId = ?,
               lastRatingPeriod = ?
             WHERE id = ?`,
          )
          .bind(
            input.names.black,
            pair.black.rating,
            pair.black.ratingDeviation,
            pair.black.volatility,
            pair.black.ratedGamesCount,
            blackLeague,
            season.id,
            pair.black.lastRatingPeriod,
            input.blackId,
          ),
        this.db
          .prepare(
            `INSERT INTO RatedGame (
               id, whiteId, blackId, result, reason,
               whiteRatingBefore, blackRatingBefore,
               whiteRatingAfter, blackRatingAfter,
               replay, catalogVersion, seasonId, createdAt
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .bind(
            gameId,
            input.whiteId,
            input.blackId,
            input.result,
            input.reason,
            whiteBefore.rating,
            blackBefore.rating,
            pair.white.rating,
            pair.black.rating,
            replayJson,
            catalogVersion,
            season.id,
            createdAt,
          ),
      ]);
    };

    return { outcome, persist };
  }

  async recordCasualGame(info: FinishedGameInfo): Promise<void> {
    const whiteId = anonPlayerId(info.names.white);
    const blackId = anonPlayerId(info.names.black);
    const id = `${info.roomId}_${this.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const replayJson = JSON.stringify({
      turns: info.replay,
      initialState: info.initialStateJson ?? null,
      finalState: info.finalStateJson,
    });
    await this.db.batch([
      this.db
        .prepare(
          `INSERT INTO User (id, nickname) VALUES (?, ?)
           ON CONFLICT(id) DO UPDATE SET nickname = excluded.nickname`,
        )
        .bind(whiteId, info.names.white),
      this.db
        .prepare(
          `INSERT INTO User (id, nickname) VALUES (?, ?)
           ON CONFLICT(id) DO UPDATE SET nickname = excluded.nickname`,
        )
        .bind(blackId, info.names.black),
      this.db
        .prepare(
          `INSERT INTO Game (id, whiteId, blackId, result, reason, replay, catalogVersion)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          id,
          whiteId,
          blackId,
          info.result,
          info.reason,
          replayJson,
          info.catalogVersion ?? "unknown",
        ),
    ]);
  }

  // ——————————————————————————————
  // Профиль, лидерборд, периоды
  // ——————————————————————————————

  async getProfileMsg(playerId: string, autoRollover = true): Promise<ProfileMsg> {
    const season = await this.ensureSeason(autoRollover);
    const profile = await this.ensureProfile(playerId);

    const { results: games } = await this.db
      .prepare(
        `SELECT g.*,
                w.nickname AS whiteNickname, w.glickoRating AS whiteCurrentRating,
                b.nickname AS blackNickname, b.glickoRating AS blackCurrentRating
         FROM RatedGame g
         JOIN User w ON w.id = g.whiteId
         JOIN User b ON b.id = g.blackId
         WHERE g.whiteId = ? OR g.blackId = ?
         ORDER BY g.createdAt DESC, g.rowid DESC
         LIMIT 500`,
      )
      .bind(playerId, playerId)
      .all<RatedGameRow>();

    let wins = 0;
    const mapped = games.map((g) => {
      const isWhite = g.whiteId === playerId;
      const myScore = isWhite
        ? g.result === "white" ? 1 : g.result === "draw" ? 0.5 : 0
        : g.result === "black" ? 1 : g.result === "draw" ? 0.5 : 0;
      if (myScore === 1) wins += 1;
      const before = isWhite ? g.whiteRatingBefore : g.blackRatingBefore;
      const after = isWhite ? g.whiteRatingAfter : g.blackRatingAfter;
      return {
        id: g.id,
        createdAt: g.createdAt,
        outcome: (myScore === 1 ? "win" : myScore === 0 ? "loss" : "draw") as
          | "win"
          | "loss"
          | "draw",
        reason: g.reason,
        opponent: isWhite
          ? {
              id: g.blackId,
              nickname: g.blackNickname ?? "Игрок",
              rating: g.blackCurrentRating ?? g.blackRatingAfter,
            }
          : {
              id: g.whiteId,
              nickname: g.whiteNickname ?? "Игрок",
              rating: g.whiteCurrentRating ?? g.whiteRatingAfter,
            },
        ratingBefore: before,
        ratingAfter: after,
        ratingDelta: after - before,
        replay: parseJsonSafe<unknown>(g.replay) ?? { turns: [], finalState: null },
      };
    });

    const ratingHistory: Array<[number, number]> = [];
    for (const row of [...mapped].reverse()) {
      ratingHistory.push([new Date(row.createdAt).getTime(), row.ratingAfter]);
    }
    if (ratingHistory.length === 0) {
      ratingHistory.push([this.now(), profile.rating]);
    }

    return {
      type: "profile",
      playerId,
      nickname: profile.nickname,
      rating: profile.rating,
      ratingDeviation: profile.ratingDeviation,
      volatility: profile.volatility,
      ratedGamesCount: profile.ratedGamesCount,
      league: profile.league,
      calibrationProgress: Math.min(1, profile.ratedGamesCount / 10),
      winrate: games.length > 0 ? wins / games.length : 0,
      games: games.length,
      ratingHistory,
      history: mapped.slice(0, 20),
      season: { id: season.id, name: season.name, endDate: season.endDate },
      lastSeasonReward: profile.lastSeasonReward ?? null,
    };
  }

  async getLeaderboard(
    seasonId?: string,
    limit = 100,
    autoRollover = true,
  ): Promise<{ season: SeasonInfo; top: LeaderboardRow[] }> {
    const current = await this.ensureSeason(autoRollover);
    if (seasonId && seasonId !== current.id) {
      const exists = await this.db
        .prepare("SELECT id FROM Season WHERE id = ?")
        .bind(seasonId)
        .first<{ id: string }>();
      if (!exists) return { season: current, top: [] };
    }

    const { results } = await this.db
      .prepare(
        `SELECT id, nickname, glickoRating, glickoRD, ratedGamesCount
         FROM User
         WHERE ratedGamesCount > 0
         ORDER BY glickoRating DESC, nickname ASC
         LIMIT ?`,
      )
      .bind(limit)
      .all<Pick<UserRow, "id" | "nickname" | "glickoRating" | "glickoRD" | "ratedGamesCount">>();

    const top: LeaderboardRow[] = results.map((u, idx) => ({
      rank: idx + 1,
      playerId: u.id,
      nickname: u.nickname,
      rating: u.glickoRating,
      ratingDeviation: u.glickoRD,
      league: u.ratedGamesCount >= CALIBRATION_GAMES ? ratingToLeague(u.glickoRating) : null,
      ratedGamesCount: u.ratedGamesCount,
    }));

    return { season: current, top };
  }

  async getLeaderboardRowForPlayer(playerId: string): Promise<LeaderboardEntryView | null> {
    const user = await this.db
      .prepare(
        "SELECT id, nickname, glickoRating, glickoRD, ratedGamesCount FROM User WHERE id = ? AND ratedGamesCount > 0",
      )
      .bind(playerId)
      .first<Pick<UserRow, "id" | "nickname" | "glickoRating" | "glickoRD" | "ratedGamesCount">>();
    if (!user) return null;

    const countRow = await this.db
      .prepare(
        `SELECT COUNT(*) AS ahead
         FROM User
         WHERE ratedGamesCount > 0
           AND (glickoRating > ? OR (glickoRating = ? AND nickname < ?))`,
      )
      .bind(user.glickoRating, user.glickoRating, user.nickname)
      .first<{ ahead: number }>();

    return {
      rank: (countRow?.ahead ?? 0) + 1,
      playerId: user.id,
      nickname: user.nickname,
      rating: user.glickoRating,
      ratingDeviation: user.glickoRD,
      league: user.ratedGamesCount >= CALIBRATION_GAMES ? ratingToLeague(user.glickoRating) : null,
      ratedGamesCount: user.ratedGamesCount,
    };
  }

  async getFriendsFromRecentGames(playerId: string, limit = 20): Promise<LeaderboardRow[]> {
    const { results } = await this.db
      .prepare(
        `SELECT g.whiteId, g.blackId
         FROM RatedGame g
         WHERE g.whiteId = ? OR g.blackId = ?
         ORDER BY g.createdAt DESC, g.rowid DESC
         LIMIT ?`,
      )
      .bind(playerId, playerId, limit)
      .all<{ whiteId: string; blackId: string }>();

    const seen = new Set<string>();
    const rows: LeaderboardRow[] = [];
    for (const g of results) {
      const oppId = g.whiteId === playerId ? g.blackId : g.whiteId;
      if (seen.has(oppId)) continue;
      seen.add(oppId);
      const u = await this.db
        .prepare("SELECT id, nickname, glickoRating, glickoRD, ratedGamesCount FROM User WHERE id = ?")
        .bind(oppId)
        .first<Pick<UserRow, "id" | "nickname" | "glickoRating" | "glickoRD" | "ratedGamesCount">>();
      if (!u) continue;
      rows.push({
        rank: 0,
        playerId: u.id,
        nickname: u.nickname,
        rating: u.glickoRating,
        ratingDeviation: u.glickoRD,
        league: u.ratedGamesCount >= CALIBRATION_GAMES ? ratingToLeague(u.glickoRating) : null,
        ratedGamesCount: u.ratedGamesCount,
      });
    }
    return rows;
  }

  async advanceRatingPeriod(period?: number): Promise<{ period: number; updated: number }> {
    const season = await this.ensureSeason(false);
    const { results: users } = await this.db.prepare("SELECT * FROM User").all<UserRow>();
    const list: Glicko2PlayerData[] = users.map((u) => ({
      rating: u.glickoRating,
      ratingDeviation: u.glickoRD,
      volatility: u.glickoVolatility,
      ratedGamesCount: u.ratedGamesCount,
      lastRatingPeriod: u.lastRatingPeriod,
    }));
    const maxPeriod = list.reduce((m, p) => Math.max(m, p.lastRatingPeriod ?? 0), 0);
    const target = period ?? Math.max(maxPeriod + 1, seasonPeriod(season, this.now()));
    const result = startRatingPeriod(list, target);

    const stmts: D1PreparedStatement[] = [];
    for (let i = 0; i < users.length; i++) {
      const next = result.players[i]!;
      const u = users[i]!;
      stmts.push(
        this.db
          .prepare("UPDATE User SET glickoRD = ?, lastRatingPeriod = ? WHERE id = ?")
          .bind(next.ratingDeviation, next.lastRatingPeriod, u.id),
      );
    }
    if (stmts.length > 0) await this.db.batch(stmts);
    return { period: result.period, updated: result.updated };
  }

  // ——————————————————————————————
  // Косметика и право на забвение (этап 6)
  // ——————————————————————————————

  async syncCosmetics(playerId: string, input: unknown): Promise<CosmeticAccount> {
    const source = input && typeof input === "object" ? input as Record<string, unknown> : {};
    if (Array.isArray(source.pendingPurchases) || Array.isArray(source.pendingBonuses)) {
      return this.syncCosmeticsJournal(playerId, input);
    }
    const userRow = await this.db
      .prepare("SELECT id, gold, lastDailyBonus FROM User WHERE id = ?")
      .bind(playerId)
      .first<{ id: string; gold: number; lastDailyBonus: string | null }>();

    const { results: cosmeticRows } = await this.db
      .prepare("SELECT id, userId, itemId, equipped FROM UserCosmetic WHERE userId = ?")
      .bind(playerId)
      .all<UserCosmeticRow>();

    let base: CosmeticAccount;
    if (!userRow) {
      base = createAccount(playerId);
    } else {
      const owned: string[] = [];
      const equipped: Equipped = {};
      for (const row of cosmeticRows) {
        if (!owned.includes(row.itemId)) owned.push(row.itemId);
        if (row.equipped) {
          const item = COSMETIC_ITEMS_BY_ID.get(row.itemId);
          if (item) equipped[item.type as CosmeticType] = item.id;
        }
      }
      base = {
        playerId,
        gold: userRow.gold,
        owned,
        equipped,
        lastDailyBonus: userRow.lastDailyBonus ? userRow.lastDailyBonus.slice(0, 10) : null,
      };
    }

    base = normalizeAccount(base, playerId)!;
    // Сначала сохраняем отсутствие входного слота, чтобы дефолт не затёр
    // валидный серверный выбор при объединении.
    const local = normalizeAccount(input, playerId, { defaults: false });
    if (!local) return base;
    const merged = mergeAccounts(base, local);
    // Once journal mode was enabled, old snapshots cannot restore pre-purchase gold.
    if (cosmeticRows.some(row => row.itemId === "__bonus:journal-enabled")) merged.gold = base.gold;

    const equippedIds = new Set(
      Object.values(merged.equipped).filter((id): id is string => typeof id === "string"),
    );

    const stmts: D1PreparedStatement[] = [
      this.db
        .prepare(
          `INSERT INTO User (id, nickname, gold, lastDailyBonus)
           VALUES (?, 'Игрок', ?, ?)
           ON CONFLICT(id) DO UPDATE SET
             gold = CASE WHEN EXISTS (SELECT 1 FROM UserCosmetic WHERE userId=excluded.id AND itemId='__bonus:journal-enabled') THEN User.gold ELSE excluded.gold END,
             lastDailyBonus = excluded.lastDailyBonus`,
        )
        .bind(merged.playerId, merged.gold, merged.lastDailyBonus),
      this.db.prepare("UPDATE UserCosmetic SET equipped = 0 WHERE userId = ? AND substr(itemId, 1, 8) != '__bonus:'").bind(merged.playerId),
    ];

    // Дефолты вычисляются при загрузке, без записей D1. Другие бесплатные
    // выбранные предметы сохраняем как экипировку, иначе их нельзя восстановить.
    const storedIds = new Set(merged.owned);
    for (const [type, id] of Object.entries(merged.equipped)) {
      const item = id ? COSMETIC_ITEMS_BY_ID.get(id) : undefined;
      if (item && isFreeItem(item) && DEFAULT_EQUIPPED[type as CosmeticType] !== id) {
        storedIds.add(item.id);
      }
    }
    for (const itemId of storedIds) {
      const item = COSMETIC_ITEMS_BY_ID.get(itemId);
      if (!item) continue;
      // В исходной схеме itemId — внешний ключ на CosmeticItem; новые
      // предметы из пакета каталога могли не попасть в первоначальные сиды.
      stmts.push(this.db.prepare(
        `INSERT OR IGNORE INTO CosmeticItem (id, type, name, price, rarity) VALUES (?, ?, ?, ?, ?)`,
      ).bind(item.id, item.type, item.name, item.price, item.rarity));
      stmts.push(
        this.db
          .prepare(
            `INSERT INTO UserCosmetic (id, userId, itemId, equipped)
             VALUES (?, ?, ?, ?) ON CONFLICT(userId, itemId) DO UPDATE SET equipped=excluded.equipped`,
          )
          .bind(
            `${merged.playerId}:${itemId}`,
            merged.playerId,
            itemId,
            equippedIds.has(itemId) ? 1 : 0,
          ),
      );
    }

    await this.db.batch(stmts);
    const actual = await this.db.prepare("SELECT gold FROM User WHERE id = ?").bind(playerId).first<{gold:number}>();
    return {...merged, gold: actual?.gold ?? merged.gold};
  }

  /** Journal markers and the corresponding gold mutation are committed together by D1 batch. */
  private async syncCosmeticsJournal(playerId: string, input: unknown): Promise<CosmeticAccount> {
    const local = normalizeAccount(input, playerId, { defaults: false });
    if (!local) throw new Error("Invalid cosmetic account");
    const stmts: D1PreparedStatement[] = [this.db.prepare(
      `INSERT OR IGNORE INTO User (id, nickname, gold) VALUES (?, 'Игрок', 100)`
    ).bind(playerId)];
    // Preserve previously-owned items received from older clients. The client does
    // not put pending purchases in owned before the server confirms them.
    for (const id of local.owned) {
      const item = COSMETIC_ITEMS_BY_ID.get(id);
      if (!item) continue;
      stmts.push(this.db.prepare(`INSERT OR IGNORE INTO CosmeticItem (id,type,name,price,rarity) VALUES (?, ?, ?, ?, ?)`)
        .bind(item.id,item.type,item.name,item.price,item.rarity));
      stmts.push(this.db.prepare(`INSERT OR IGNORE INTO UserCosmetic (id,userId,itemId,equipped) VALUES (?,?,?,0)`)
        .bind(`${playerId}:${id}`,playerId,id));
    }
    stmts.push(this.db.prepare(`INSERT OR IGNORE INTO CosmeticItem (id,type,name,price,rarity) VALUES ('__bonus:journal-enabled','__bonus','',0,'common')`));
    stmts.push(this.db.prepare(`INSERT OR IGNORE INTO UserCosmetic (id,userId,itemId,equipped) VALUES (?,?,'__bonus:journal-enabled',0)`).bind(`${playerId}:__bonus:journal-enabled`,playerId));
    for (const bonus of local.pendingBonuses ?? []) {
      stmts.push(this.db.prepare(`INSERT OR IGNORE INTO CosmeticItem (id,type,name,price,rarity) VALUES (?, '__bonus', '', 0, 'common')`).bind(bonus.id));
      stmts.push(this.db.prepare(`INSERT OR IGNORE INTO UserCosmetic (id,userId,itemId,equipped) VALUES (?, ?, ?, 0)`)
        .bind(`${playerId}:${bonus.id}`,playerId,bonus.id));
      stmts.push(this.db.prepare(`UPDATE User SET gold = MIN(1000000, gold + ?) WHERE id = ? AND changes() = 1`).bind(bonus.gold,playerId));
    }
    for (const pending of local.pendingPurchases ?? []) {
      const item = COSMETIC_ITEMS_BY_ID.get(pending.itemId);
      if (!item || isFreeItem(item)) continue;
      stmts.push(this.db.prepare(`INSERT OR IGNORE INTO CosmeticItem (id,type,name,price,rarity) VALUES (?, ?, ?, ?, ?)`)
        .bind(item.id,item.type,item.name,item.price,item.rarity));
      stmts.push(this.db.prepare(`INSERT OR IGNORE INTO UserCosmetic (id,userId,itemId,equipped)
        SELECT ?, ?, ?, 0 FROM User WHERE id = ? AND gold >= ?`)
        .bind(`${playerId}:${item.id}`,playerId,item.id,playerId,item.price));
      stmts.push(this.db.prepare(`UPDATE User SET gold = gold - ? WHERE id = ? AND changes() = 1`).bind(item.price,playerId));
    }
    for (const [type, id] of Object.entries(local.equipped)) {
      const item = id ? COSMETIC_ITEMS_BY_ID.get(id) : undefined;
      if (!item || item.type !== type) continue;
      if (isFreeItem(item) && DEFAULT_EQUIPPED[type as CosmeticType] !== id) {
        stmts.push(this.db.prepare(`INSERT OR IGNORE INTO CosmeticItem (id,type,name,price,rarity) VALUES (?,?,?,?,?)`).bind(item.id,item.type,item.name,item.price,item.rarity));
        stmts.push(this.db.prepare(`INSERT OR IGNORE INTO UserCosmetic (id,userId,itemId,equipped) VALUES (?,?,?,0)`).bind(`${playerId}:${id}`,playerId,id));
      }
      const fallback = DEFAULT_EQUIPPED[type as CosmeticType] === id;
      stmts.push(this.db.prepare(`UPDATE UserCosmetic SET equipped=0 WHERE userId=? AND itemId IN (SELECT id FROM CosmeticItem WHERE type=?) AND (?=0 OR itemId NOT IN (SELECT itemId FROM UserCosmetic WHERE userId=? AND equipped=1 AND itemId != ?)) AND (?=1 OR EXISTS (SELECT 1 FROM UserCosmetic WHERE userId=? AND itemId=?))`)
        .bind(playerId,type,fallback?1:0,playerId,id,fallback?1:0,playerId,id));
      stmts.push(this.db.prepare(`UPDATE UserCosmetic SET equipped=1 WHERE userId=? AND itemId=?`).bind(playerId,id));
    }
    if (local.lastDailyBonus) stmts.push(this.db.prepare(`UPDATE User SET lastDailyBonus = CASE WHEN lastDailyBonus IS NULL OR lastDailyBonus < ? THEN ? ELSE lastDailyBonus END WHERE id = ?`).bind(local.lastDailyBonus,local.lastDailyBonus,playerId));
    // Include the response reads in the same atomic batch, so parallel syncs
    // cannot produce a balance from one transaction and ownership from another.
    stmts.push(this.db.prepare(`SELECT gold,lastDailyBonus FROM User WHERE id = ?`).bind(playerId));
    stmts.push(this.db.prepare(`SELECT itemId,equipped FROM UserCosmetic WHERE userId = ? AND substr(itemId,1,8) != '__bonus:'`).bind(playerId));
    const batch = await this.db.batch(stmts);
    const user = batch[batch.length - 2]!.results[0] as {gold:number;lastDailyBonus:string|null};
    const results = batch[batch.length - 1]!.results as {itemId:string;equipped:number}[];
    const owned = results.filter(row => COSMETIC_ITEMS_BY_ID.has(row.itemId)).map(row => row.itemId);
    const equipped: Equipped = {};
    for (const row of results) { const item = COSMETIC_ITEMS_BY_ID.get(row.itemId); if (item && row.equipped) equipped[item.type] = item.id; }
    const result = normalizeAccount({playerId,gold:user!.gold,owned,equipped,lastDailyBonus:user!.lastDailyBonus})!;
    return {...result, pendingPurchases:(local.pendingPurchases ?? []).filter(p => {
      const item = COSMETIC_ITEMS_BY_ID.get(p.itemId);
      return item && !isFreeItem(item) && !owned.includes(p.itemId);
    }),pendingBonuses:[],processedBonusIds:Object.fromEntries((local.pendingBonuses ?? []).map(b => [b.id,b.id]))};
  }

  async deletePlayerData(playerId: string): Promise<void> {
    await this.db.batch([
      this.db
        .prepare("DELETE FROM RatedGame WHERE whiteId = ? OR blackId = ?")
        .bind(playerId, playerId),
      this.db
        .prepare("DELETE FROM Game WHERE whiteId = ? OR blackId = ?")
        .bind(playerId, playerId),
      this.db.prepare("DELETE FROM UserCosmetic WHERE userId = ?").bind(playerId),
      this.db.prepare("DELETE FROM User WHERE id = ?").bind(playerId),
    ]);
  }
}
