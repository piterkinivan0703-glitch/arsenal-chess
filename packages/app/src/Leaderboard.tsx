import { useEffect, useMemo, useRef, useState } from "react";
import { LEAGUES } from "@arsenal/rating";
import type { ArenaClientLike } from "./ratedTypes";
import type { LeaderboardEntryView, ServerMessage } from "./network";
import { useI18n } from "./i18n";

/**
 * Leaderboard — топ-100 игроков текущего сезона (этап 5).
 *
 * - вкладка «Сезон»: топ-100 по рейтингу;
 * - вкладка «Друзья»: заглушка — соперники из последних партий;
 * - строка текущего игрока всегда видна внизу, даже если он вне топ-100;
 * - строки кликабельны: можно попросить профиль соперника.
 */

interface Props {
  client: ArenaClientLike;
  playerId: string;
  onExit: () => void;
  onProfile: (playerId: string) => void;
  onToast: (message: string) => void;
}

export type Tab = "season" | "friends";

export interface LeaderboardData {
  season: { id: string; name: string; endDate: string };
  top: LeaderboardEntryView[];
  friends: LeaderboardEntryView[];
  me: LeaderboardEntryView | null;
  meRank: number | null;
}

/** Строки активной вкладки: сезон (топ-100) или друзья (заглушка). */
export function leaderboardRows(data: LeaderboardData | null, tab: Tab): LeaderboardEntryView[] {
  if (!data) return [];
  return tab === "season" ? data.top : data.friends;
}

/** Видна ли уже строка текущего игрока (иначе рисуем залипающую). */
export function isMeVisible(
  data: LeaderboardData | null,
  rows: LeaderboardEntryView[],
): boolean {
  if (!data?.me) return false;
  return rows.some((r) => r.playerId === data.me!.playerId);
}

function LeagueTag({ league }: { league: string | null }) {
  const { t } = useI18n();
  if (!league) return <span className="lb-league calibrating">◌</span>;
  const info = LEAGUES[league as keyof typeof LEAGUES];
  return (
    <span className="lb-league" style={{ color: info.color }} title={t(`league.${league}`)}>
      {info.icon}
    </span>
  );
}

function Row({
  row,
  isMe,
  onProfile,
}: {
  row: LeaderboardEntryView;
  isMe: boolean;
  onProfile: (playerId: string) => void;
}) {
  const { t } = useI18n();
  return (
    <button
      className={`lb-row ${isMe ? "me" : ""}`}
      onClick={() => onProfile(row.playerId)}
      title={t("leaderboard.openProfile")}
    >
      <span className="lb-rank">{row.rank > 0 ? row.rank : "—"}</span>
      <LeagueTag league={row.league} />
      <span className="lb-nick">{row.nickname}</span>
      <span className="lb-games small-note">{t("leaderboard.rowGames", { count: row.ratedGamesCount })}</span>
      <span className="lb-rating">{Math.round(row.rating)}</span>
      <span className="lb-rd small-note">RD {Math.round(row.ratingDeviation)}</span>
    </button>
  );
}

export default function Leaderboard({ client, playerId, onExit, onProfile, onToast }: Props) {
  const { t, lang } = useI18n();
  const [tab, setTab] = useState<Tab>("season");
  const [data, setData] = useState<LeaderboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const askedRef = useRef(false);
  const toastRef = useRef(onToast);
  toastRef.current = onToast;

  useEffect(() => {
    client.connect();
    const off = client.onMessage((msg: ServerMessage) => {
      if (msg.type === "leaderboard") {
        setData(msg as LeaderboardData);
        setLoading(false);
      } else if (msg.type === "error") {
        toastRef.current(msg.message);
        setLoading(false);
      }
    });
    return off;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client]);

  useEffect(() => {
    if (askedRef.current) return;
    askedRef.current = true;
    const request = () => client.requestLeaderboard();
    if (client.getStatus() === "open") request();
    const off = client.onStatus((status) => {
      if (status === "open") request();
    });
    return off;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client]);

  const rows = useMemo(() => leaderboardRows(data, tab), [data, tab]);
  const meVisible = useMemo(() => isMeVisible(data, rows), [data, rows]);

  return (
    <main className="leaderboard page">
      <div className="screen-bar">
        <button className="text-button" onClick={onExit}>
          {t("common.backMenu")}
        </button>
        <button className="text-button" onClick={() => onProfile(playerId)}>
          {t("leaderboard.myProfile")}
        </button>
      </div>

      <section className="profile-heading">
        <div className="eyebrow">{t("leaderboard.eyebrow")}</div>
        <h1>
          {data?.season.name ?? t("leaderboard.top")} <em>✦</em>
        </h1>
        <p className="lobby-note">
          {data ? t("leaderboard.ends", { date: new Date(data.season.endDate).toLocaleDateString(lang === "en" ? "en-GB" : "ru-RU") }) : t("common.loading")}
        </p>
      </section>

      <div className="lb-tabs" role="tablist" aria-label={t("leaderboard.tabs")}>
        <button role="tab" aria-selected={tab === "season"} className={tab === "season" ? "active" : ""} onClick={() => setTab("season")}>
          {t("leaderboard.seasonTab")}
        </button>
        <button role="tab" aria-selected={tab === "friends"} className={tab === "friends" ? "active" : ""} onClick={() => setTab("friends")}>
          {t("leaderboard.friendsTab")}
        </button>
      </div>

      {loading && (
        <section className="lobby-wait">
          <span className="spinner big" aria-hidden="true" />
          <p>{t("leaderboard.loading")}</p>
        </section>
      )}

      {!loading && tab === "friends" && (
        <p className="lobby-note friend-note">
          {t("leaderboard.friendsNote")}
        </p>
      )}

      {!loading && (
        <div className="lb-table" role="table" aria-label={t("leaderboard.aria")}>
          <div className="lb-head" role="row">
            <span>#</span>
            <span aria-hidden="true">◆</span>
            <span>{t("leaderboard.player")}</span>
            <span>{t("leaderboard.games")}</span>
            <span>{t("leaderboard.rating")}</span>
            <span>RD</span>
          </div>
          {rows.length === 0 && (
            <p className="lobby-note lb-empty">
              {tab === "friends" ? t("leaderboard.emptyFriends") : t("leaderboard.emptySeason")}
            </p>
          )}
          {rows.map((row) => (
            <Row key={`${tab}-${row.playerId}`} row={row} isMe={row.playerId === playerId} onProfile={onProfile} />
          ))}
        </div>
      )}

      {data?.me && !meVisible && (
        <div className="lb-sticky" role="status">
          <span className="small-note">{t("leaderboard.yourRow")}</span>
          <Row row={data.me} isMe onProfile={onProfile} />
        </div>
      )}
      {data && !data.me && (
        <div className="lb-sticky" role="status">
          <span className="small-note">
            {t("leaderboard.notRanked")}
          </span>
        </div>
      )}
    </main>
  );
}
