import { useEffect, useRef, useState } from "react";
import { LEAGUES, leagueProgress } from "@arsenal/rating";
import type { League } from "@arsenal/rating";
import type { ArsenalClient, ConnStatus, ServerMessage } from "./network";
import type { OnlineGameMeta } from "./RoomLobby";
import { ensurePlayerId, readNickname, writeNickname } from "./storage";

/**
 * RatedLobby — поиск рейтинговой игры (этап 5).
 *
 * - один лимит и одни часы: вес 36, 5+3 (единая честная среда);
 * - таймер поиска и кнопка отмены;
 * - индикатор окна: ±200 → ±400 → ±600 (сервер присылает window в queue_update);
 * - если соперник — бот, честно помечаем «бот (калибровка)»;
 * - штраф поиска после выхода из партии (blocked) показывается отсчётом.
 */

const RATED_TC_LABEL = "5 + 3";
const SEARCH_TOTAL_SEC = 45;

export interface RatedPlayerSummary {
  nickname: string;
  rating: number;
  ratedGamesCount: number;
  league: League | null;
}

interface Props {
  client: ArsenalClient;
  playerId: string;
  summary: RatedPlayerSummary | null;
  onExit: () => void;
  onRatedGame: (meta: OnlineGameMeta) => void;
  onToast: (message: string) => void;
}

type Phase = "idle" | "searching" | "blocked" | "connecting";

export default function RatedLobby({ client, playerId, summary, onExit, onRatedGame, onToast }: Props) {
  const [phase, setPhase] = useState<Phase>("idle");
  const [status, setStatus] = useState<ConnStatus>(client.getStatus());
  const [waitedMs, setWaitedMs] = useState(0);
  const [queueWindow, setQueueWindow] = useState(200);
  const [blockedUntil, setBlockedUntil] = useState<number | null>(null);
  const [botGame, setBotGame] = useState(false);
  const [nickname, setNickname] = useState<string>(() => readNickname());
  const startedAtRef = useRef<number | null>(null);
  const ratedMetaRef = useRef<OnlineGameMeta | null>(null);
  const goRatedRef = useRef(onRatedGame);
  goRatedRef.current = onRatedGame;
  const toastRef = useRef(onToast);
  toastRef.current = onToast;

  const effectivePlayerId = playerId || ensurePlayerId();

  useEffect(() => {
    client.connect();
    const offStatus = client.onStatus(setStatus);
    const offMsg = client.onMessage((msg: ServerMessage) => {
      switch (msg.type) {
        case "queue_update": {
          if (msg.status === "queued") {
            setPhase("searching");
            setQueueWindow(msg.window ?? 200);
            if (msg.waitedMs !== undefined) setWaitedMs(msg.waitedMs);
            if (startedAtRef.current === null) startedAtRef.current = Date.now();
          } else if (msg.status === "matched") {
            setPhase("connecting");
          } else if (msg.status === "bot_game") {
            setBotGame(true);
            setPhase("connecting");
            toastRef.current("Соперник не найден — партия с ботом (калибровка), рейтинг учитывается");
          } else if (msg.status === "cancelled") {
            setPhase("idle");
            startedAtRef.current = null;
          } else if (msg.status === "blocked") {
            setBlockedUntil(msg.blockedUntil ?? Date.now() + 120_000);
            setPhase("blocked");
            if (msg.message) toastRef.current(msg.message);
          }
          break;
        }
        case "room_ready": {
          // Сервер создал рейтинговую комнату: сразу в партию.
          const meta: OnlineGameMeta = {
            roomId: msg.roomId,
            code: msg.code,
            token: msg.token,
            color: msg.color,
            players: msg.players,
            timeControl: msg.timeControl,
            limit: msg.limit,
            mode: msg.mode ?? "rated",
          };
          ratedMetaRef.current = meta;
          goRatedRef.current(meta);
          break;
        }
        case "error": {
          toastRef.current(msg.message);
          if (msg.code === "ALREADY_IN_ROOM") {
            // Пользователь вернулся из партии: комната ещё жива.
            setPhase("idle");
          }
          break;
        }
        default:
          break;
      }
    });
    return () => {
      offStatus();
      offMsg();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client]);

  // Локальный таймер поиска/штрафа.
  useEffect(() => {
    const id = window.setInterval(() => {
      if (startedAtRef.current !== null) setWaitedMs(Date.now() - startedAtRef.current);
      if (blockedUntil !== null && Date.now() >= blockedUntil) {
        setBlockedUntil(null);
        setPhase("idle");
      }
    }, 250);
    return () => window.clearInterval(id);
  }, [blockedUntil]);

  function startSearch(): void {
    const nick = nickname.trim() || "Игрок";
    writeNickname(nick);
    startedAtRef.current = Date.now();
    setWaitedMs(0);
    setQueueWindow(200);
    setBotGame(false);
    setPhase("searching");
    client.connect();
    client.ratedQueueJoin(effectivePlayerId, nick);
  }

  function cancelSearch(): void {
    client.queueCancel();
    startedAtRef.current = null;
    setPhase("idle");
  }

  const progress = leagueProgress(summary?.rating ?? 1500, summary?.ratedGamesCount ?? 0);
  const leagueInfo = summary?.league ? LEAGUES[summary.league] : null;
  const waitedSec = Math.min(SEARCH_TOTAL_SEC, Math.floor(waitedMs / 1000));
  const connected = status === "open";
  const blocksFor = blockedUntil !== null ? Math.max(0, Math.ceil((blockedUntil - Date.now()) / 1000)) : 0;

  return (
    <main className="lobby rated-lobby page">
      <div className="screen-bar">
        <button className="text-button" onClick={phase === "searching" ? cancelSearch : onExit}>
          ← {phase === "searching" ? "Отмена" : "В меню"}
        </button>
        <span
          className={`conn-dot ${connected ? "green" : status === "closed" ? "red" : "yellow"}`}
          title={`Связь: ${status}`}
        />
      </div>

      <section className="menu-hero rated-hero">
        <div className="eyebrow">РЕЙТИНГОВЫЙ РЕЖИМ <span className="slash">/</span> GLICKO-2</div>
        <h1>
          Играйте <em>на рейтинг.</em>
        </h1>
        <p>
          Одна честная среда: вес армии 36, часы {RATED_TC_LABEL}. Соперник подбирается
          по близости рейтинга, а после 10 калибровочных партий открывается лига.
        </p>
      </section>

      <div className="rated-layout">
        <section className="lobby-card rated-card-main">
          {phase === "idle" && (
            <>
              <div className="eyebrow muted">НАЙТИ СОПЕРНИКА</div>
              <h3>Рейтинговая партия</h3>
              <div className="rated-presets">
                <span className="rated-chip">Вес <b>36</b></span>
                <span className="rated-chip">Часы <b>{RATED_TC_LABEL}</b></span>
                <span className="rated-chip">Окно <b>±200 → ±600</b></span>
              </div>
              <label className="lobby-field">
                Ник
                <input
                  className="nick-input"
                  maxLength={32}
                  value={nickname}
                  onChange={(e) => setNickname(e.target.value)}
                  onBlur={() => writeNickname(nickname.trim() || "Игрок")}
                  aria-label="Ник для рейтинга"
                />
              </label>
              <button className="primary" onClick={startSearch} disabled={!connected}>
                Искать соперника <span>↗</span>
              </button>
              {!connected && (
                <p className="lobby-status">
                  {status === "connecting" || status === "reconnecting"
                    ? "Соединение с сервером…"
                    : "Нет связи с сервером. Проверьте, что он запущен."}
                </p>
              )}
            </>
          )}

          {phase === "searching" && (
            <div className="rated-searching">
              <span className="spinner big" aria-hidden="true" />
              <div className="eyebrow">ПОИСК СОПЕРНИКА</div>
              <h2 className="rated-timer" aria-live="polite">
                {waitedSec} с <small>/ {SEARCH_TOTAL_SEC}</small>
              </h2>
              <div className="rated-window" aria-label={`Окно поиска ±${queueWindow}`}>
                {[200, 400, 600].map((w) => (
                  <span key={w} className={`rated-window-step ${queueWindow >= w ? "on" : ""}`}>
                    ±{w}
                  </span>
                ))}
              </div>
              <p className="lobby-note">
                Ищем игрока с рейтингом в пределах <b>±{queueWindow}</b>. Если никого не
                найдётся за {SEARCH_TOTAL_SEC} секунд — партия с ботом (калибровка).
              </p>
              <button className="cancel-turn" onClick={cancelSearch}>
                Выйти из очереди
              </button>
            </div>
          )}

          {phase === "connecting" && (
            <div className="rated-searching">
              <span className="spinner big" aria-hidden="true" />
              <div className="eyebrow">{botGame ? "СОПЕРНИК: БОТ" : "СОПЕРНИК НАЙДЕН"}</div>
              <h2>{botGame ? "Бот (калибровка)" : "Комната создаётся…"}</h2>
              {botGame && (
                <p className="lobby-note">
                  Соперник не найден за {SEARCH_TOTAL_SEC} секунд. Играете с ботом уровня
                  «Мастер» — рейтинг учитывается как в обычной рейтинговой партии.
                </p>
              )}
            </div>
          )}

          {phase === "blocked" && (
            <div className="rated-searching">
              <div className="modal-symbol">⏳</div>
              <div className="eyebrow">ШТРАФ ПОИСКА</div>
              <h2 className="rated-timer">{blocksFor} с</h2>
              <p className="lobby-note">
                Вы вышли из рейтинговой партии раньше времени — это поражение. Поиск
                будет доступен через 2 минуты.
              </p>
              <button className="cancel-turn" onClick={onExit}>
                В меню
              </button>
            </div>
          )}
        </section>

        <aside className="lobby-card rated-card-side">
          <div className="eyebrow muted">ВАШ ПРОФИЛЬ</div>
          <h3 style={leagueInfo ? { color: leagueInfo.color } : undefined}>
            {leagueInfo ? `${leagueInfo.icon} ${leagueInfo.name}` : "◌ Калибровка"}
          </h3>
          <div className="rated-stat-row">
            <span>Рейтинг <b>{summary ? Math.round(summary.rating) : "—"}</b></span>
            <span>Партий <b>{summary ? summary.ratedGamesCount : 0}</b></span>
          </div>
          <div className="league-bar">
            <i
              style={{
                width: `${Math.round(progress.progress * 100)}%`,
                background: leagueInfo?.color ?? "#8b8d86",
              }}
            />
          </div>
          <p className="lobby-note small-note">
            {summary && summary.ratedGamesCount < 10
              ? `Калибровка: ещё ${10 - summary.ratedGamesCount} партий до лиги`
              : progress.nextLeague
                ? `До ${LEAGUES[progress.nextLeague].name}: ${progress.toNext} рейтинга`
                : "Максимальная лига"}
          </p>
          <div className="rated-rules">
            <div>✦ Сдача = поражение и потеря рейтинга</div>
            <div>✦ Выход из партии — поражение и штраф поиска 2 минуты</div>
            <div>✦ Реванш = новая рейтинговая партия</div>
          </div>
        </aside>
      </div>
    </main>
  );
}
