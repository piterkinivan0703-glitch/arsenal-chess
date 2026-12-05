import { useEffect, useMemo, useRef, useState, lazy, Suspense } from "react";
import { LEAGUES, calibrationGamesLeft, ratingToLeague } from "@arsenal/rating";
import type { ArenaClientLike } from "./ratedTypes";
import type { LeaderboardEntryView, RatedHistoryEntry, ServerMessage } from "./network";
import { useI18n } from "./i18n";
const ReplayViewer = lazy(() => import("./ReplayViewer"));

/**
 * Profile — профиль игрока с историей и реплеями (этап 5).
 *
 * - карточка: ник, лига (иконка + цвет), рейтинг, RD, винрейт, партии;
 * - график рейтинга по времени — SVG-полилиния (без библиотек);
 * - история последних 20 партий: результат, соперник, ±рейтинг, дата,
 *   кнопка «Смотреть реплей» → ReplayViewer;
 * - калибровка: вместо лиги «Калибровка» и прогресс 10 партий.
 */

export interface ProfileMsgLike {
  type: "profile";
  playerId: string;
  nickname: string;
  rating: number;
  ratingDeviation: number;
  volatility: number;
  ratedGamesCount: number;
  league: string | null;
  calibrationProgress: number;
  winrate: number;
  games: number;
  ratingHistory: Array<[number, number]>;
  history: RatedHistoryEntry[];
  season: { id: string; name: string; endDate: string };
  /** Награда за прошлый сезон (если есть): лига, титул, баннер. */
  lastSeasonReward?: { seasonId: string; league: string; title: string; banner: string; rating: number } | null;
}

interface Props {
  client: ArenaClientLike;
  playerId: string;
  onExit: () => void;
  onLeaderboard: () => void;
  onToast: (message: string) => void;
}

/** Точки для SVG-графика: 640×180 viewBox, равномерные отступы. */
export function buildChartPoints(
  history: Array<[number, number]>,
  width = 640,
  height = 180,
  padding = 14,
): { points: string; min: number; max: number; coords: Array<{ x: number; y: number; rating: number; at: number }> } {
  const ratings = history.map(([, r]) => r);
  const min = ratings.length ? Math.min(...ratings) : 1500;
  const max = ratings.length ? Math.max(...ratings) : 1500;
  const span = Math.max(1, max - min);
  const innerW = width - padding * 2;
  const innerH = height - padding * 2;
  const n = history.length;
  const coords = history.map(([at, rating], i) => {
    const x = padding + (n <= 1 ? innerW / 2 : (innerW * i) / (n - 1));
    const y = padding + innerH - ((rating - min) / span) * innerH;
    return { x, y, rating, at };
  });
  return { points: coords.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(" "), min, max, coords };
}

/** SVG line chart без внешних библиотек (~50 строк). */
export function RatingChart({ history }: { history: Array<[number, number]> }) {
  const { t } = useI18n();
  const { points, min, max, coords } = buildChartPoints(history);
  const last = coords[coords.length - 1];
  return (
    <svg className="rating-chart" viewBox="0 0 640 180" role="img" aria-label={t("profile.chart")}>
      <defs>
        <linearGradient id="ratingFill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#e5ad55" stopOpacity="0.28" />
          <stop offset="100%" stopColor="#e5ad55" stopOpacity="0" />
        </linearGradient>
      </defs>
      {[0, 1, 2, 3].map((i) => {
        const y = 14 + ((180 - 28) * i) / 3;
        return <line key={i} x1={14} x2={626} y1={y} y2={y} className="rating-chart-grid" />;
      })}
      {coords.length > 1 && (
        <polygon
          points={`14,166 ${points} 626,166`}
          fill="url(#ratingFill)"
          stroke="none"
        />
      )}
      {coords.length > 1 && <polyline points={points} className="rating-chart-line" />}
      {last && <circle cx={last.x} cy={last.y} r={4} className="rating-chart-dot" />}
      <text x={16} y={26} className="rating-chart-label">
        {Math.round(max)}
      </text>
      <text x={16} y={158} className="rating-chart-label">
        {Math.round(min)}
      </text>
    </svg>
  );
}

function formatDate(iso: string, lang: "ru" | "en" = "ru"): string {
  try {
    return new Date(iso).toLocaleDateString(lang === "en" ? "en-GB" : "ru-RU", {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
    });
  } catch {
    return "—";
  }
}

const OUTCOME_KEY: Record<RatedHistoryEntry["outcome"], string> = {
  win: "outcome.win",
  loss: "outcome.loss",
  draw: "outcome.draw",
};

const REASON_KEY: Record<string, string> = {
  checkmate: "reason.checkmate",
  resignation: "reason.resignation",
  timeout: "reason.timeout",
  disconnect: "reason.disconnect",
  stalemate: "reason.stalemate",
  draw_agreement: "reason.draw_agreement",
  draw_repetition: "reason.draw_repetition",
  draw_sixty: "reason.draw_sixty",
  draw_limit: "reason.draw_limit",
};

export default function Profile({ client, playerId, onExit, onLeaderboard, onToast }: Props) {
  const { t, lang } = useI18n();
  const [profile, setProfile] = useState<ProfileMsgLike | null>(null);
  const [rank, setRank] = useState<number | null>(null);
  const [replay, setReplay] = useState<RatedHistoryEntry | null>(null);
  const [loading, setLoading] = useState(true);
  const askedRef = useRef(false);
  const toastRef = useRef(onToast);
  toastRef.current = onToast;

  useEffect(() => {
    client.connect();
    const off = client.onMessage((msg: ServerMessage) => {
      if (msg.type === "profile") {
        setProfile(msg as ProfileMsgLike);
        setLoading(false);
      } else if (msg.type === "leaderboard" && msg.me && msg.me.playerId === playerId) {
        setRank(msg.meRank);
      } else if (msg.type === "error") {
        toastRef.current(msg.message);
        setLoading(false);
      }
    });
    return off;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, playerId]);

  useEffect(() => {
    if (askedRef.current) return;
    askedRef.current = true;
    const request = () => {
      client.requestProfile(playerId);
      client.requestLeaderboard();
    };
    // Если сокет уже открыт — спрашиваем сразу, иначе после open.
    if (client.getStatus() === "open") request();
    const off = client.onStatus((status) => {
      if (status === "open") request();
    });
    return off;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, playerId]);

  const stats = useMemo(() => {
    if (!profile) return null;
    const league = profile.league ? LEAGUES[profile.league as keyof typeof LEAGUES] : null;
    const leagueNow = profile.ratedGamesCount >= 10 ? ratingToLeague(profile.rating) : null;
    return { league, leagueNow };
  }, [profile]);

  if (replay) {
    return (
      <Suspense fallback={<div className="screen-loading" role="status">{t("common.loading")}</div>}>
        <ReplayViewer
          title={t("profile.replayTitle")}
          data={replay.replay}
          onExit={() => setReplay(null)}
          onToast={onToast}
        />
      </Suspense>
    );
  }

  return (
    <main className="profile page">
      <div className="screen-bar">
        <button className="text-button" onClick={onExit}>
          {t("common.backMenu")}
        </button>
        <button className="text-button" onClick={onLeaderboard}>
          {t("menu.leaderboard")}
        </button>
      </div>

      <section className="profile-heading">
        <div className="eyebrow">{t("profile.eyebrow")}</div>
        <h1>
          {profile?.nickname ?? t("common.loading")} <em>{stats?.league ? stats.league.icon : "◌"}</em>
        </h1>
      </section>

      {loading && (
        <section className="lobby-wait">
          <span className="spinner big" aria-hidden="true" />
          <p>{t("profile.loading")}</p>
        </section>
      )}

      {profile && (
        <>
          <div className="profile-grid">
            <section className="player-card" style={stats?.league ? { borderColor: stats.league.color } : undefined}>
              <div className="player-card-top">
                <span className="player-avatar" style={stats?.league ? { color: stats.league.color } : undefined}>
                  {stats?.league ? stats.league.icon : "◌"}
                </span>
                <div>
                  <strong className="player-nick">{profile.nickname}</strong>
                  <span className="player-league" style={stats?.league ? { color: stats.league.color } : undefined}>
                    {profile.league ? t(`league.${profile.league}`) : t("common.calibration")}
                    {rank !== null && <small> · {t("profile.rank", { rank })}</small>}
                  </span>
                </div>
              </div>
              <div className="player-stats">
                <div>
                  <small>{t("profile.rating")}</small>
                  <b>{Math.round(profile.rating)}</b>
                </div>
                <div>
                  <small>RD</small>
                  <b>{Math.round(profile.ratingDeviation)}</b>
                </div>
                <div>
                  <small>{t("profile.winrate")}</small>
                  <b>{Math.round(profile.winrate * 100)}%</b>
                </div>
                <div>
                  <small>{t("profile.games")}</small>
                  <b>{profile.games}</b>
                </div>
              </div>
              {profile.ratedGamesCount < 10 && (
                <div className="calibration-note">
                  {t("profile.calibration", {
                    left: calibrationGamesLeft({ ratedGamesCount: profile.ratedGamesCount }),
                  })}
                  <div className="league-bar">
                    <i style={{ width: `${Math.round(profile.calibrationProgress * 100)}%` }} />
                  </div>
                </div>
              )}
              <span className="player-season small-note">
                {t("profile.seasonEnd", {
                  name: profile.season.name,
                  date: formatDate(profile.season.endDate, lang),
                })}
              </span>
              {profile.lastSeasonReward ? (
                <div className="season-reward-note">
                  <span className="eyebrow muted">{t("profile.lastReward")}</span>
                  <span>
                    {profile.lastSeasonReward.banner} {profile.lastSeasonReward.title} ·{" "}
                    {Math.round(profile.lastSeasonReward.rating)}
                  </span>
                </div>
              ) : null}
            </section>

            <section className="chart-card">
              <div className="card-title">
                <div className="eyebrow muted">{t("profile.chart")}</div>
                <span className="small-note tiny">{t("profile.chartPoints", { count: profile.ratingHistory.length })}</span>
              </div>
              <RatingChart history={profile.ratingHistory} />
            </section>
          </div>

          <section className="history-section">
            <div className="card-title">
              <h2>{t("profile.recent")}</h2>
              <span className="small-note tiny">{t("profile.upTo20")}</span>
            </div>
            {profile.history.length === 0 && (
              <p className="lobby-note">{t("profile.empty")}</p>
            )}
            <div className="history-list">
              {profile.history.map((entry) => (
                <div key={entry.id} className={`history-row ${entry.outcome}`}>
                  <span className={`history-outcome ${entry.outcome}`}>{t(OUTCOME_KEY[entry.outcome])}</span>
                  <span className="history-opp">
                    <b>{entry.opponent.nickname}</b>
                    <small>{Math.round(entry.opponent.rating)} · {REASON_KEY[entry.reason] ? t(REASON_KEY[entry.reason]!) : entry.reason}</small>
                  </span>
                  <span className={`history-delta ${entry.ratingDelta >= 0 ? "plus" : "minus"}`}>
                    {entry.ratingDelta >= 0 ? "+" : ""}
                    {entry.ratingDelta.toFixed(1)}
                  </span>
                  <span className="history-rating">
                    {Math.round(entry.ratingBefore)} → <b>{Math.round(entry.ratingAfter)}</b>
                  </span>
                  <span className="history-date">{formatDate(entry.createdAt, lang)}</span>
                  <button className="text-button" onClick={() => setReplay(entry)}>
                    {t("profile.watchReplay")}
                  </button>
                </div>
              ))}
            </div>
          </section>
        </>
      )}
    </main>
  );
}
