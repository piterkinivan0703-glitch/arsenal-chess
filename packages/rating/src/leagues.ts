/**
 * Лиги: косметические дивизионы по рейтингу Glicko-2.
 *
 *   Бронза   < 1200
 *   Серебро  1200 … 1399
 *   Золото   1400 … 1599
 *   Платина  1600 … 1799
 *   Алмаз    1800 … 2099
 *   Мастер   2100+
 *
 * Пока игрок калибруется (< CALIBRATION_GAMES рейтинговых партий), лига
 * НЕ показывается — вместо неё UI рисует «Калибровка».
 */

import type { League, LeagueInfo } from "./types";
import { CALIBRATION_GAMES } from "./types";
import type { Glicko2PlayerData } from "./types";

/** Порядок лиг от младшей к старшей. */
export const LEAGUE_ORDER: League[] = ["bronze", "silver", "gold", "platinum", "diamond", "master"];

export const LEAGUES: Record<League, LeagueInfo> = {
  bronze: { id: "bronze", name: "Бронза", icon: "●", color: "#b0784a", minRating: Number.NEGATIVE_INFINITY, maxRating: 1200 },
  silver: { id: "silver", name: "Серебро", icon: "◆", color: "#b9c0c4", minRating: 1200, maxRating: 1400 },
  gold: { id: "gold", name: "Золото", icon: "✦", color: "#e5ad55", minRating: 1400, maxRating: 1600 },
  platinum: { id: "platinum", name: "Платина", icon: "✧", color: "#8fd2cf", minRating: 1600, maxRating: 1800 },
  diamond: { id: "diamond", name: "Алмаз", icon: "◈", color: "#7aa7ff", minRating: 1800, maxRating: 2100 },
  master: { id: "master", name: "Мастер", icon: "✳", color: "#d884ff", minRating: 2100, maxRating: null },
};

/**
 * Рейтинг → лига. Границы включительно-нижние:
 * 1199.99 → Бронза, 1200 → Серебро, 1400 → Золото, …, 2100 → Мастер.
 * Нечисловой рейтинг трактуется как Бронза (защита UI от мусора).
 */
export function ratingToLeague(rating: number): League {
  if (!Number.isFinite(rating)) return "bronze";
  if (rating < 1200) return "bronze";
  if (rating < 1400) return "silver";
  if (rating < 1600) return "gold";
  if (rating < 1800) return "platinum";
  if (rating < 2100) return "diamond";
  return "master";
}

/** Метаданные лиги для UI. */
export function leagueInfo(league: League): LeagueInfo {
  return LEAGUES[league];
}

/** Подпись лиги для UI: «Калибровка» или название. */
export function leagueLabel(league: League | null): string {
  return league === null ? "Калибровка" : LEAGUES[league].name;
}

/** Калибруется ли игрок (< 10 рейтинговых партий). */
export function isCalibrating(player: Pick<Glicko2PlayerData, "ratedGamesCount">): boolean {
  return player.ratedGamesCount < CALIBRATION_GAMES;
}

/** Сколько калибровочных партий осталось (0 — калибровка пройдена). */
export function calibrationGamesLeft(player: Pick<Glicko2PlayerData, "ratedGamesCount">): number {
  return Math.max(0, CALIBRATION_GAMES - player.ratedGamesCount);
}

/** Лига игрока для UI: null во время калибровки. */
export function playerLeague(player: Pick<Glicko2PlayerData, "rating" | "ratedGamesCount">): League | null {
  return isCalibrating(player) ? null : ratingToLeague(player.rating);
}

/** Прогресс до следующей лиги для прогресс-бара в меню. */
export interface LeagueProgress {
  league: League | null;
  nextLeague: League | null;
  /** 0..1 — доля пути от нижней границы текущей лиги до следующей. */
  progress: number;
  /** Сколько рейтинга до следующей лиги (0 у мастера/калибровки). */
  toNext: number;
}

export function leagueProgress(rating: number, ratedGamesCount = CALIBRATION_GAMES): LeagueProgress {
  const league = ratedGamesCount < CALIBRATION_GAMES ? null : ratingToLeague(rating);
  const current = league ?? ratingToLeague(rating);
  const index = LEAGUE_ORDER.indexOf(current);
  const next = index >= 0 ? LEAGUE_ORDER[index + 1] ?? null : null;
  if (league === null) {
    // Калибровка: прогресс — сколько партий сыграно из 10 (заполняет UI).
    return {
      league: null,
      nextLeague: null,
      progress: Math.min(1, Math.max(0, ratedGamesCount / CALIBRATION_GAMES)),
      toNext: 0,
    };
  }
  if (!next) return { league, nextLeague: null, progress: 1, toNext: 0 };
  const info = LEAGUES[current] as LeagueInfo;
  const nextInfo = LEAGUES[next] as LeagueInfo;
  const lo = Math.max(info.minRating, 0);
  const hi = nextInfo.minRating;
  const progress = hi > lo ? Math.min(1, Math.max(0, (rating - lo) / (hi - lo))) : 1;
  const boundary = nextInfo.minRating;
  return {
    league,
    nextLeague: next,
    progress,
    toNext: Number.isFinite(boundary) ? Math.max(0, Math.ceil(boundary - rating)) : 0,
  };
}

/** Косметические награды за лигу (сезон). */
export const SEASON_REWARDS: Record<League, { title: string; banner: string }> = {
  bronze: { title: "Участник сезона", banner: "🥉" },
  silver: { title: "Серебряный клинок", banner: "🥈" },
  gold: { title: "Золотой командир", banner: "🥇" },
  platinum: { title: "Платиновый стратег", banner: "💠" },
  diamond: { title: "Алмазный магистр", banner: "🔷" },
  master: { title: "Мастер Арсенала", banner: "👑" },
};

/** Награда за лигу — строка для User.seasonReward (JSON-сериализуемая). */
export function seasonRewardFor(rating: number): { league: League; title: string; banner: string } {
  const league = ratingToLeague(rating);
  return { league, ...SEASON_REWARDS[league] };
}
