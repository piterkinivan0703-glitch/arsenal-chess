import { LEAGUES, SEASON_REWARDS, leagueLabel } from "@arsenal/rating";
import type { League } from "@arsenal/rating";

/**
 * Плашка сезона в главном меню: название, дата окончания и награда за
 * текущую лигу. Данные — из сезонного состояния сервера (season_state) и
 * рейтинга игрока; пока ничего не известно, показываем скелетон.
 */

export interface SeasonBannerData {
  name: string;
  endDate: string;
  rating: number | null;
  ratedGamesCount: number;
  league: League | null;
  /** Момент клиентского «сейчас» (для отсчёта дней). */
  now?: number;
}

/** «12 дней» / «сегодня» / «3 часа» — грубый, но понятный отсчёт. */
export function formatDaysLeft(endDate: string, now: number = Date.now()): string {
  const end = new Date(endDate).getTime();
  if (!Number.isFinite(end)) return "—";
  const left = end - now;
  if (left <= 0) return "завершён";
  const days = Math.floor(left / 86_400_000);
  if (days >= 1) return `${days} ${plural(days, "день", "дня", "дней")}`;
  const hours = Math.max(1, Math.floor(left / 3_600_000));
  return `${hours} ${plural(hours, "час", "часа", "часов")}`;
}

function plural(n: number, one: string, few: string, many: string): string {
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return one;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return few;
  return many;
}

export default function SeasonBanner({ season }: { season: SeasonBannerData | null }) {
  if (!season) {
    return (
      <section className="season-banner skeleton" aria-label="Сезон">
        <div className="season-banner-row">
          <span className="eyebrow muted">СЕЗОН</span>
          <span className="lobby-note small-note">подключение к серверу…</span>
        </div>
      </section>
    );
  }
  const calibrated = season.ratedGamesCount >= 10;
  const league = season.league;
  const reward = league ? SEASON_REWARDS[league] : null;
  const info = league ? LEAGUES[league] : null;
  return (
    <section className="season-banner" aria-label={`Сезон ${season.name}`}>
      <div className="season-banner-row">
        <span className="eyebrow">СЕЗОН</span>
        <strong className="season-name">{season.name}</strong>
        <span className="lobby-note small-note">до конца: {formatDaysLeft(season.endDate, season.now)}</span>
      </div>
      <div className="season-banner-row">
        <span className="season-league" style={info ? { color: info.color } : undefined}>
          {info ? `${info.icon} ${info.name}` : "◌ Калибровка"}
          {season.rating !== null && <b className="season-rating">{Math.round(season.rating)}</b>}
        </span>
        <span className="season-reward" title={calibrated ? "Награда за текущую лигу" : "Награда появится после 10 калибровочных партий"}>
          {reward ? `${reward.banner} ${reward.title}` : `награда: ${leagueLabel(calibrated ? league : null)}`}
        </span>
      </div>
    </section>
  );
}
