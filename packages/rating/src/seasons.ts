/**
 * Рейтинговые периоды и сезонный сброс.
 *
 * Glicko-2 считает рейтинги «периодами». Если игрок период не играл, его
 * уверенность падает: RD' = sqrt(RD² + σ²) (во внутренней шкале). Это важно
 * для лидерборда: «спящие» игроки не должны навсегда замораживать рейтинг
 * на недосягаемой высоте.
 *
 * startRatingPeriod идемпотентен: повторный вызов с тем же номером периода
 * ничего не меняет (игрок помечается как «догнавший» последний период).
 */

import type { Glicko2Config, Glicko2PlayerData } from "./types";
import { DEFAULT_GLICKO2_CONFIG } from "./glicko2";

const SCALE = 400 / Math.LN10;

/** Длина сезона: раз в 2 месяца. */
export const SEASON_LENGTH_DAYS = 60;

export interface RatingPeriodResult {
  /** Новые игроки (входной массив не мутируется), в том же порядке. */
  players: Glicko2PlayerData[];
  /** Номер начатого периода. */
  period: number;
  /** Сколько игроков получили прирост RD (не играли в прошлом периоде). */
  updated: number;
}

/**
 * Массовый пересчёт RD для всех, кто не играл в прошлом периоде.
 *
 * period — НОВЫЙ начинающийся период. Игрок считается неактивным, если его
 * lastRatingPeriod < period − 1. Таким игрокам RD поднимается на σ
 * (во внутренней шкале) с потолком initialRatingDeviation (350), а
 * lastRatingPeriod помечается как period − 1 — «рейтинг догнал прошлый
 * период». Повторный вызов с тем же period изменений не даст.
 */
export function startRatingPeriod(
  players: readonly Glicko2PlayerData[],
  period?: number,
  config: Glicko2Config = DEFAULT_GLICKO2_CONFIG,
): RatingPeriodResult {
  const maxPeriod = players.reduce((m, p) => Math.max(m, p.lastRatingPeriod ?? 0), 0);
  const targetPeriod = period ?? maxPeriod + 1;
  const previous = targetPeriod - 1;
  let updated = 0;
  const next = players.map((p) => {
    const last = p.lastRatingPeriod ?? 0;
    if (last >= previous) return { ...p };
    updated += 1;
    const phi = p.ratingDeviation * (1 / SCALE);
    const phiNext = Math.sqrt(phi * phi + p.volatility * p.volatility);
    const rdNext = Math.min(config.initialRatingDeviation, phiNext * SCALE);
    return {
      ...p,
      ratingDeviation: Math.max(p.ratingDeviation, rdNext),
      lastRatingPeriod: previous,
    };
  });
  return { players: next, period: targetPeriod, updated };
}

/** Новая волатильность при мягком сбросе: чуть выше базовой — быстрее сходимся. */
export const SOFT_RESET_VOLATILITY = 0.06;

/**
 * Мягкий сброс между сезонами:
 *   rating = rating * 0.7 + 1500 * 0.3
 *   RD     = max(RD, 100)
 * Волатильность возвращается к базовой, счётчик партий сохраняется (калибровка
 * не повторяется), lastRatingPeriod переезжает на новый период.
 */
export function softResetRating(player: Glicko2PlayerData, newPeriod: number): Glicko2PlayerData {
  const rating = Number.isFinite(player.rating) ? player.rating : 1500;
  return {
    ...player,
    rating: Math.round((rating * 0.7 + 1500 * 0.3) * 100) / 100,
    ratingDeviation: Math.max(player.ratingDeviation, 100),
    volatility: SOFT_RESET_VOLATILITY,
    lastRatingPeriod: newPeriod,
  };
}

/** Мягкий сброс всей таблицы (админ-команда завершения сезона). */
export function softResetAll(
  players: readonly Glicko2PlayerData[],
  newPeriod: number,
): Glicko2PlayerData[] {
  return players.map((p) => softResetRating(p, newPeriod));
}

/** Название нового сезона по умолчанию: «Сезон N: Зима 2026» и т.п. */
export function defaultSeasonName(index: number, now: Date = new Date()): string {
  const month = now.getUTCMonth();
  const seasonWord =
    month <= 1 ? "Зима" : month <= 4 ? "Весна" : month <= 7 ? "Лето" : month <= 10 ? "Осень" : "Зима";
  return `Сезон ${index}: ${seasonWord} ${now.getUTCFullYear()}`;
}
