import { useEffect, useMemo, useRef, useState, lazy, Suspense } from "react";
import { LEAGUES, calibrationGamesLeft, ratingToLeague } from "@arsenal/rating";
import type { ArenaClientLike } from "./ratedTypes";
import type { LeaderboardEntryView, RatedHistoryEntry, ServerMessage } from "./network";
import { useI18n } from "./i18n";
import { TITLE_KEY } from "./storage";
import { MAX_PRESETS, armyWeightOf, loadPresets } from "./armyPresetsStore";
// TODO: раскомментировать после верификации домена в Resend
// import EmailAccount from "./EmailAccount";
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
  /** Ник из localStorage — показывается, пока сервер не ответил (и в офлайне). */
  localNickname?: string;
  /** Заголовок игрока из localStorage. */
  localTitle?: string;
}

/** Сколько ждём ответ сервера, прежде чем показать ошибку и локальные данные. */
export const PROFILE_TIMEOUT_MS = 12_000;

/**
 * Состояние загрузки профиля. Загрузка невозможна без активного `idle`:
 * любой переход из `loading` — в `done`, `error` или `offline`, поэтому
 * спиннер не может крутиться вечно.
 */
export type ProfileLoadState =
  | { status: "idle" }
  | { status: "loading"; attempt: number; timedOut: boolean }
  | { status: "done" }
  | {
      status: "error";
      reason: "timeout" | "network" | "invalid" | "rejected" | "offline";
      message: string | null;
    }
  | { status: "offline" };

/** Локальная армия для офлайн-карточки (вес считается по каталогу). */
export interface LocalArmySummary {
  name: string;
  weight: number;
  wins: number;
  losses: number;
}

/** Локальные данные из localStorage — показываются при любой ошибке сети. */
export interface LocalProfileSummary {
  nickname: string;
  title: string;
  armies: LocalArmySummary[];
  maxArmies: number;
  wins: number;
  losses: number;
}

/** Читает локальные данные профиля (ник, титул, армии, локальные победы). */
export function readLocalProfile(): LocalProfileSummary {
  const read = (key: string): string | null => {
    try {
      return window.localStorage.getItem(key);
    } catch {
      return null;
    }
  };
  const storedName = (read("arsenal.nickname") ?? "").trim();
  const title = (read(TITLE_KEY) ?? "").trim();
  let armies: LocalArmySummary[] = [];
  try {
    armies = loadPresets().map((preset) => ({
      name: preset.name,
      weight: armyWeightOf(preset.pieces),
      wins: preset.stats?.wins ?? 0,
      losses: preset.stats?.losses ?? 0,
    }));
  } catch {
    armies = [];
  }
  const wins = armies.reduce((sum, army) => sum + army.wins, 0);
  const losses = armies.reduce((sum, army) => sum + army.losses, 0);
  return {
    nickname: storedName || "Игрок",
    title,
    armies,
    maxArmies: MAX_PRESETS,
    wins,
    losses,
  };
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

/**
 * Приводит ответ сервера к `ProfileMsgLike` или возвращает `null`, если
 * обязательные поля отсутствуют/битые. Раньше битый ответ (переименованное
 * поле, `null` вместо массива) ронял рендер и оставлял `loading = true`.
 */
export function sanitizeProfile(msg: unknown): ProfileMsgLike | null {
  if (!msg || typeof msg !== "object") return null;
  const raw = msg as Record<string, unknown>;
  if (raw.type !== "profile") return null;
  const num = (value: unknown, fallback = 0): number =>
    typeof value === "number" && Number.isFinite(value) ? value : fallback;
  const season = (raw.season ?? {}) as Record<string, unknown>;
  const history = Array.isArray(raw.history) ? raw.history : [];
  const ratingHistory = Array.isArray(raw.ratingHistory)
    ? (raw.ratingHistory as Array<[number, number]>).filter(
        (point) => Array.isArray(point) && point.length === 2 && Number.isFinite(point[1]),
      )
    : [];
  const nickname = typeof raw.nickname === "string" && raw.nickname.trim() ? raw.nickname : null;
  // Без ника профиль бессмысленен — считаем ответ битым.
  if (!nickname) return null;
  return {
    type: "profile",
    playerId: typeof raw.playerId === "string" ? raw.playerId : "",
    nickname,
    rating: num(raw.rating, 1500),
    ratingDeviation: num(raw.ratingDeviation, 350),
    volatility: num(raw.volatility, 0.06),
    ratedGamesCount: num(raw.ratedGamesCount),
    league: typeof raw.league === "string" ? raw.league : null,
    calibrationProgress: num(raw.calibrationProgress),
    winrate: num(raw.winrate),
    games: num(raw.games),
    ratingHistory,
    history: history as RatedHistoryEntry[],
    season: {
      id: typeof season.id === "string" ? season.id : "",
      name: typeof season.name === "string" ? season.name : "",
      endDate: typeof season.endDate === "string" ? season.endDate : "",
    },
    lastSeasonReward: (raw.lastSeasonReward ?? null) as ProfileMsgLike["lastSeasonReward"],
  };
}

export default function Profile({
  client,
  playerId,
  onExit,
  onLeaderboard,
  onToast,
  localNickname,
  localTitle,
}: Props) {
  const { t, lang } = useI18n();
  const [profile, setProfile] = useState<ProfileMsgLike | null>(null);
  const [rank, setRank] = useState<number | null>(null);
  const [replay, setReplay] = useState<RatedHistoryEntry | null>(null);
  /**
   * Единственный источник правды для спиннера. Начинаем с `idle` (не
   * «загружается»), а не с `true`: экран не может «зависнуть в загрузке»,
   * пока запрос реально не начат.
   */
  const [load, setLoad] = useState<ProfileLoadState>(() =>
    playerId ? { status: "idle" } : { status: "offline" },
  );
  const [local, setLocal] = useState<LocalProfileSummary>(() => readLocalProfile());
  /** Растёт при «Повторить» — перезапускает эффекты запроса. */
  const [attempt, setAttempt] = useState(0);
  const toastRef = useRef(onToast);
  toastRef.current = onToast;
  /** Статус без пересоздания обработчиков сообщений. */
  const stateRef = useRef<ProfileLoadState>(load);
  stateRef.current = load;

  /** Ответ сервера получен — загрузка завершена. */
  const receiveProfile = (msg: ProfileMsgLike): void => {
    setProfile(msg);
    setLoad({ status: "done" });
    setLocal(readLocalProfile());
  };

  /** Любой сбой: таймаут, сеть, битый ответ. */
  const failLoading = (reason: "timeout" | "network" | "invalid", message: string | null = null): void => {
    setLoad({ status: "error", reason, message });
  };

  // Загрузка завершена — обновляем локальную копию (армии могли измениться).
  useEffect(() => {
    if (load.status === "done" || load.status === "error") setLocal(readLocalProfile());
  }, [load.status]);

  // Сообщения сервера: профиль/ошибка/лидерборд.
  useEffect(() => {
    const off = client.onMessage((msg: ServerMessage) => {
      if (msg.type === "profile") {
        // Ответ на другой playerId (например, лидерборд) не должен закрывать
        // загрузку чужого профиля.
        if (msg.playerId && playerId && msg.playerId !== playerId) return;
        const parsed = sanitizeProfile(msg);
        if (!parsed) failLoading("invalid");
        else receiveProfile(parsed);
      } else if (msg.type === "leaderboard" && msg.me && msg.me.playerId === playerId) {
        setRank(msg.meRank);
      } else if (msg.type === "error") {
        toastRef.current(msg.message);
        // Ошибка сервера закрывает загрузку, если мы всё ещё ждём профиль.
        if (stateRef.current.status === "loading" || stateRef.current.status === "idle") {
          failLoading("network", msg.message);
        }
      }
    });
    return off;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, playerId]);

  /*
   * Запрос профиля + таймаут.
   *
   * Раньше здесь не было ни таймаута, ни обработки статусов `closed`/
   * `reconnecting`: если WebSocket не открывался (нет воркера, офлайн,
   * битый URL), `requestProfile` молча уходил в никуда (`rawSend` игнорирует
   * отсутствие соединения), ответ не приходил — `loading` оставался `true`
   * навсегда. Теперь ожидание всегда ограничено PROFILE_TIMEOUT_MS.
   */
  useEffect(() => {
    if (!playerId) {
      setLoad({ status: "offline" });
      return;
    }
    let closed = false;
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let requested = false;

    /** Гасит ожидание и фиксирует исход ровно один раз. */
    const settle = (next: ProfileLoadState): void => {
      if (closed || settled) return;
      settled = true;
      if (timer !== undefined) clearTimeout(timer);
      setLoad(next);
    };

    /** Запрос отправляется один раз — при открытом сокете. */
    const request = (): void => {
      if (closed || settled || requested) return;
      requested = true;
      client.requestProfile(playerId);
      client.requestLeaderboard();
    };

    // Ожидание ограничено: по таймауту загрузка всегда закрывается.
    timer = setTimeout(() => {
      settle({ status: "error", reason: "timeout", message: null });
    }, PROFILE_TIMEOUT_MS);
    setLoad({ status: "loading", attempt, timedOut: false });

    client.connect();
    if (client.getStatus() === "open") request();
    const offStatus = client.onStatus((status) => {
      if (status === "open") request();
      /*
       * `closed` — соединение отвергнуто или намеренно закрыто.
       * `reconnecting` — сеть отвалилась: клиент ретраится сам, но профиль
       * за пару секунд не загрузится, поэтому не держим спиннер — показываем
       * ошибку и локальные данные (таймер при этом гасится).
       *
       * Причину уточняем у клиента: 403 из-за ALLOWED_ORIGINS, офлайн или
       * недоступный URL выглядят в браузере одинаково («connection failed»),
       * но починка у них разная — поэтому показываем её игроку.
       */
      else if (status === "closed" || status === "reconnecting") {
        const failure = client.getFailure?.() ?? null;
        settle({
          status: "error",
          reason: failure === "rejected" ? "rejected" : failure === "offline" ? "offline" : "network",
          message: null,
        });
      }
    });

    return () => {
      closed = true;
      if (timer !== undefined) clearTimeout(timer);
      offStatus();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, playerId, attempt]);

  /** «Повторить»: новая попытка с нуля (новый таймер и запрос). */
  const retry = (): void => {
    setLoad({ status: "idle" });
    setAttempt((value) => value + 1);
  };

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
        <h1 data-testid="profile-heading-name">
          {profile?.nickname ?? localNickname?.trim() ?? t("common.loading")}{" "}
          <em>{stats?.league ? stats.league.icon : "◌"}</em>
        </h1>
      </section>

      {/* TODO: раскомментировать после верификации домена в Resend
      <EmailAccount />
      */}

      {/* Спиннер живёт только в явном состоянии loading — и всегда гаснет. */}
      {load.status === "loading" && (
        <section className="lobby-wait" role="status" data-testid="profile-loading">
          <span className="spinner big" aria-hidden="true" />
          <p>{t("profile.loading")}</p>
        </section>
      )}

      {load.status === "offline" && (
        <section className="profile-error" role="status" data-testid="profile-offline">
          <span className="profile-error-mark" aria-hidden="true">◌</span>
          <div>
            <strong>{t("profile.offlineTitle")}</strong>
            <p>{t("profile.offlineHint")}</p>
          </div>
        </section>
      )}

      {load.status === "error" && (
        <section className="profile-error" role="alert" data-testid="profile-error">
          <span className="profile-error-mark" aria-hidden="true">⚠</span>
          <div>
            <strong>{t("profile.errorTitle")}</strong>
            <p data-testid="profile-error-reason">
              {load.reason === "timeout"
                ? t("profile.errorTimeout", { seconds: Math.round(PROFILE_TIMEOUT_MS / 1000) })
                : load.reason === "invalid"
                  ? t("profile.errorInvalid")
                  : load.reason === "rejected"
                    ? t("profile.errorRejected")
                    : load.reason === "offline"
                      ? t("profile.errorOffline")
                      : load.message ?? t("profile.errorNetwork")}
            </p>
            <div className="profile-error-actions">
              <button
                type="button"
                className="primary"
                data-testid="profile-retry"
                onClick={retry}
              >
                {t("profile.retry")}
              </button>
              <button type="button" className="text-button" data-testid="profile-error-menu" onClick={onExit}>
                {t("common.backMenu")}
              </button>
            </div>
            <p className="small-note">{t("profile.unchanged")}</p>
          </div>
        </section>
      )}

      {/* Офлайн/ошибка: показываем всё, что есть в localStorage. */}
      {!profile && load.status !== "loading" && (
        <section className="profile-local" data-testid="profile-local">
          <div className="card-title">
            <div className="eyebrow muted">{t("profile.localTitle")}</div>
            <span className="small-note tiny">{t("profile.unchanged")}</span>
          </div>
          <dl className="profile-local-grid">
            <div>
              <dt>{t("profile.localNickname")}</dt>
              <dd data-testid="profile-local-nickname">{localNickname?.trim() || local.nickname}</dd>
            </div>
            <div>
              <dt>{t("profile.localTitle")}</dt>
              <dd data-testid="profile-local-title">{localTitle?.trim() || local.title || "—"}</dd>
            </div>
            <div>
              <dt>{t("profile.localRecord")}</dt>
              <dd data-testid="profile-local-record">
                {t("profile.localRecordValue", { wins: local.wins, losses: local.losses })}
              </dd>
            </div>
          </dl>

          <div className="profile-local-armies">
            <div className="card-title">
              <div className="eyebrow muted">{t("profile.localArmies")}</div>
              <span className="small-note tiny" data-testid="profile-local-armies-count">
                {t("profile.localArmiesCount", { count: local.armies.length, max: local.maxArmies })}
              </span>
            </div>
            {local.armies.length === 0 ? (
              <p className="lobby-note">{t("profile.noLocalArmies")}</p>
            ) : (
              <ul className="profile-local-list" data-testid="profile-local-armies">
                {local.armies.map((army) => (
                  <li key={army.name}>
                    <b>{army.name}</b>
                    <small>{t("profile.localArmyMeta", { weight: army.weight })}</small>
                    {(army.wins > 0 || army.losses > 0) && (
                      <small className="tiny">
                        {t("profile.localArmyRecord", { wins: army.wins, losses: army.losses })}
                      </small>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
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
