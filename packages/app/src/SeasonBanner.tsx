import { LEAGUES, SEASON_REWARDS } from "@arsenal/rating";
import type { League } from "@arsenal/rating";
import { useI18n } from "./i18n";
import type { Lang } from "./i18n";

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
export function formatDaysLeft(
  endDate: string,
  now: number = Date.now(),
  lang: Lang = "ru",
): string {
  const end = new Date(endDate).getTime();
  if (!Number.isFinite(end)) return "—";
  const left = end - now;
  if (left <= 0) return lang === "en" ? "finished" : "завершён";
  const days = Math.floor(left / 86_400_000);
  if (days >= 1) {
    return lang === "en"
      ? `${days} ${days === 1 ? "day" : "days"}`
      : `${days} ${plural(days, "день", "дня", "дней")}`;
  }
  const hours = Math.max(1, Math.floor(left / 3_600_000));
  return lang === "en"
    ? `${hours} ${hours === 1 ? "hour" : "hours"}`
    : `${hours} ${plural(hours, "час", "часа", "часов")}`;
}

function plural(n: number, one: string, few: string, many: string): string {
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return one;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return few;
  return many;
}

export default function SeasonBanner({ season }: { season: SeasonBannerData | null }) {
  const { t, lang } = useI18n();
  if (!season) {
    return (
      <section className="season-banner skeleton" aria-label={t("season.label")}>
        <div className="season-banner-row">
          <span className="eyebrow muted">{t("season.label")}</span>
          <span className="lobby-note small-note">{t("season.connecting")}</span>
        </div>
      </section>
    );
  }
  const calibrated = season.ratedGamesCount >= 10;
  const league = season.league;
  const reward = league ? SEASON_REWARDS[league] : null;
  const info = league ? LEAGUES[league] : null;
  return (
    <section className="season-banner" aria-label={`${t("season.label")} ${season.name}`}>
      <div className="season-banner-row">
        <span className="eyebrow">{t("season.label")}</span>
        <strong className="season-name">{season.name}</strong>
        <span className="lobby-note small-note">{t("season.endsIn", { when: formatDaysLeft(season.endDate, season.now, lang) })}</span>
      </div>
      <div className="season-banner-row">
        <span className="season-league" style={info ? { color: info.color } : undefined}>
          {info && league ? `${info.icon} ${t(`league.${league}`)}` : `◌ ${t("common.calibration")}`}
          {season.rating !== null && <b className="season-rating">{Math.round(season.rating)}</b>}
        </span>
        <span className="season-reward" title={calibrated ? t("season.rewardHint") : t("season.rewardAfterCalibration")}>
          {reward ? `${reward.banner} ${reward.title}` : t("season.reward", { league: calibrated && league ? t(`league.${league}`) : t("common.calibration") })}
        </span>
      </div>
    </section>
  );
}
