import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Cast, Color, GameEvent, GameState, Move } from "@arsenal/rules-engine";
import { previewCasts } from "@arsenal/rules-engine";
import Game from "./Game";
import type { OnlineView } from "./Game";
import { ArsenalClient } from "./network";
import { useI18n } from "./i18n";
import type { ConnStatus, GameStats, PlayersView, RatingDeltaView, ServerMessage } from "./network";
import type { OnlineGameMeta } from "./RoomLobby";
import { clearOnlineSession } from "./storage";
import type { GameCosmetics, GameOutcome } from "@arsenal/cosmetics";
import { hapticForGame } from "./native";

/**
 * Экран онлайн-партии (часть 2 этапа 4).
 *
 * - единственное состояние — снимки state_snapshot от сервера;
 * - ход/способность/сдача/ничья/реванш — только намерениями через WebSocket;
 * - индикатор связи (зелёный/жёлтый/красный) и оверлей «Переподключение…»
 *   рисует Game (online-prop);
 * - часы: серверный снимок + локальный тик между clock_sync (каждые 5 с);
 * - мгновенный ответ на «двойной клик»: оптимистичная подсветка выбранного
 *   хода снимается первым же снимком/ответом сервера, а дубль move отфильтрует
 *   серверный dedupe по seq.
 */

/** Сколько ждём первый снимок состояния, прежде чем показать ошибку. */
const SYNC_TIMEOUT_MS = 12_000;

interface Props {
  client: ArsenalClient;
  meta: OnlineGameMeta;
  onExit: () => void;
  onToast: (message: string) => void;
  /** Этап 6: экипированные скины (только внешний вид). */
  cosmetics?: GameCosmetics | null;
  /** Этап 6: награда золотом за завершённую партию. */
  onGameEnd?: (outcome: GameOutcome) => void;
}

export default function OnlineGame({ client, meta, onExit, onToast, cosmetics, onGameEnd }: Props) {
  const { t } = useI18n();
  const [state, setState] = useState<GameState | null>(null);
  const [returnDeadline, setReturnDeadline] = useState<number | null>(null);
  const awayRef = useRef(false);
  const returnRequestedRef = useRef(false);
  const expiryReconnectRef = useRef(false);
  const [away, setAway] = useState(false);
  const stateRef = useRef<GameState | null>(null);
  const [opponentDraft, setOpponentDraft] = useState<GameState | null>(null);
  const opponentDraftRef = useRef<GameState | null>(null);
  const [events, setEvents] = useState<GameEvent[]>([]);
  const [previous, setPrevious] = useState<GameState | null>(null);
  const [pending, setPending] = useState<Record<Color, Cast[]>>({
    white: [],
    black: [],
  });
  const [clock, setClock] = useState<{ white: number; black: number }>({ white: 0, black: 0 });
  const [clockAt, setClockAt] = useState<number>(Date.now());
  const [players, setPlayers] = useState<PlayersView>(meta.players);
  /**
   * Счётчики за партию от сервера (взятия/касты/полуходы).
   *
   * Раньше в Game уходили жёсткие нули, поэтому модалка конца игры всегда
   * показывала «Взятий 0 · Кастов 0». Теперь берём значения из снимка или
   * из game_over; до первого снимка — нули (это честно: партия не началась).
   */
  const [stats, setStats] = useState<GameStats>({ halfmoves: 0, captures: 0, casts: 0 });
  const [status, setStatus] = useState<ConnStatus>(client.getStatus());
  const [drawIncoming, setDrawIncoming] = useState(false);
  const [drawOutgoing, setDrawOutgoing] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [targeting, setTargeting] = useState(false);
  const [move, setMove] = useState<Move | null>(null);
  const [casts, setCasts] = useState<Cast[]>([]);
  // В онлайне сначала ждём серверного подтверждения очереди способности.
  const autoSelfCastRef = useRef<Cast | null>(null);
  // Пока сервер подтверждает отмену очереди, промежуточные снимки не должны
  // возвращать старые касты или сбрасывать новую выбранную фигуру/ход.
  const switchingResetRef = useRef(false);
  const [ended, setEnded] = useState<{ reason: string; winner: Color | null } | null>(null);
  const endedRef = useRef(false);
  /**
   * Экран «Синхронизация с сервером…» не должен висеть вечно.
   *
   * `false` — ждём первый снимок, `true` — время вышло, показываем ошибку с
   * «Повторить» и «В меню». Раньше при потере комнаты (или любом сбое, после
   * которого `state_snapshot` не приходил) спиннер крутился бесконечно.
   */
  const [syncFailed, setSyncFailed] = useState(false);
  /** Ручная попытка синхронизации: перезапускает таймаут и переподключение. */
  const [retryKey, setRetryKey] = useState(0);
  /**
   * Таймер отключения соперника.
   *
   * `secondsLeft === null` означает «соперник отключился, но сервер ещё не
   * прислал отсчёт» — оверлей показывается сразу по `player_disconnected`
   * (graceSec из сообщения), а точные секунды приходят тиками.
   */
  const [disconnectTimer, setDisconnectTimer] = useState<{ secondsLeft: number } | null>(null);
  const [rematchAsked, setRematchAsked] = useState(false);
  /** Награда золотом начисляется один раз на партию. */
  const rewardedRef = useRef(false);
  /** Этап 5: дельты рейтинга из game_over (только rated). */
  const [ratingOutcome, setRatingOutcome] = useState<{
    mine: RatingDeltaView | null;
    opponent: RatingDeltaView | null;
    searchPenaltyMs?: number;
  } | null>(null);

  const ratedMode = meta.mode === "rated";

  const myColor = meta.color;
  const opponent = players[myColor === "white" ? "black" : "white"];
  const myName = players[myColor]?.name ?? t("online.youTitle");

  // ——— Подписка ———

  useEffect(() => {
    const offStatus = client.onStatus(setStatus);
    const offMsg = client.onMessage((msg: ServerMessage) => {
      switch (msg.type) {
        case "state_snapshot": {
          if (awayRef.current) break;
          if (msg.phase === "playing" && endedRef.current) { endedRef.current = false; setEnded(null); setRematchAsked(false); setRatingOutcome(null); rewardedRef.current = false; }
          const previousDraft = opponentDraftRef.current;
          setPrevious(previousDraft ?? stateRef.current);
          const other = myColor === "white" ? "black" : "white";
          const draft = msg.state.turn === other && msg.pending[other].length > 0
            ? previewCasts(msg.state, msg.pending[other]) : null;
          const restored = draft && "state" in draft ? draft.state : null;
          opponentDraftRef.current = restored;
          setOpponentDraft(restored);
          stateRef.current = msg.state;
          setState(msg.state);
          setEvents(previousDraft && msg.events.some(event=>event.type==='move')
            ? msg.events.filter(event=>event.type!=='cast' && (event.type!=='capture' && event.type!=='shieldBreak' && event.type!=='freeze' && event.type!=='shieldGain' || previousDraft.pieces.some(piece=>piece.id===event.pieceId)))
            : msg.events);
          const cancelling = switchingResetRef.current && msg.events.length === 0;
          if (cancelling) {
            // Сервер отвечает на каждый ability_cancel отдельным снимком.
            // Держим список пустым до подтверждения последней отмены.
            setPending({ ...msg.pending, [myColor]: [] });
            if (msg.pending[myColor].length === 0) switchingResetRef.current = false;
          } else {
            switchingResetRef.current = false;
            setPending(msg.pending);
            // Обычный снимок подтверждает действие, как и раньше.
            setSelected(null);
            setTargeting(false);
            setMove(null);
            setCasts([]);
          }
          const automatic = autoSelfCastRef.current;
          if (automatic && msg.pending[myColor].some(c => c.pieceId === automatic.pieceId && c.abilityId === automatic.abilityId && c.target === automatic.target && c.direction === automatic.direction)) {
            autoSelfCastRef.current = null;
            client.commitSelfCasts();
          }
          setClock(msg.clock);
          setClockAt(Date.now());
          setPlayers(msg.players);
          if (msg.stats) setStats(msg.stats);
          hapticForGame(msg.events);
          break;
        }
        case "action_update": {
          if (awayRef.current) break;
          if (msg.color !== myColor) {
            opponentDraftRef.current = msg.state;
            setOpponentDraft(msg.state);
            setPrevious(msg.previous);
            setEvents(msg.events);
          }
          break;
        }
        case "return_wait": {
          if (awayRef.current) {expiryReconnectRef.current=false; setNow(Date.now()); setReturnDeadline(msg.deadline);}
          break;
        }
        case "reconnected": {
          if (awayRef.current) {
            if (msg.gameOver || msg.phase === "over") { endedRef.current = true; setEnded(msg.gameOver ?? {reason:"disconnect",winner:null}); break; }
            if (!returnRequestedRef.current) { client.exitGame(); break; }
            returnRequestedRef.current=false; awayRef.current=false; setAway(false); setReturnDeadline(null); client.suppressReconnect(false);
          }
          switchingResetRef.current = false;
          setDisconnectTimer(null);
          if (msg.state) {
            stateRef.current = msg.state;
            const other = myColor === "white" ? "black" : "white";
            const draft = msg.state.turn === other ? previewCasts(msg.state,msg.pending[other]) : null;
            const restored = draft && "state" in draft ? draft.state : null;
            opponentDraftRef.current = restored;
            setOpponentDraft(restored);
            setState(msg.state);
            setEvents(msg.events);
            setPending(msg.pending);
            setClock(msg.clock);
            setClockAt(Date.now());
          }
          setPlayers(msg.players);
          client.syncMoveSeq(msg.players[myColor]?.lastSeq ?? 0);
          if (msg.gameOver) { endedRef.current = true; setEnded(msg.gameOver); }
          setSelected(null);
          setTargeting(false);
          setMove(null);
          setCasts([]);
          break;
        }
        case "clock_sync": {
          setClock({ white: msg.white, black: msg.black });
          setClockAt(Date.now());
          break;
        }
        case "game_over": {
          setDisconnectTimer(null);
          // Финальные счётчики сервера — точнее последнего снимка.
          if (msg.stats) setStats(msg.stats);
          endedRef.current = true;
          setEnded({ reason: msg.reason, winner: msg.winner });
          hapticForGame([], true, msg.winner === myColor);
          if (!rewardedRef.current) {
            rewardedRef.current = true;
            onGameEnd?.(
              msg.winner === null ? "draw" : msg.winner === myColor ? "win" : "loss",
            );
          }
          if (msg.ratings || msg.rating) {
            setRatingOutcome({
              mine: msg.rating ?? msg.ratings?.[myColor] ?? null,
              opponent: msg.ratings?.[myColor === "white" ? "black" : "white"] ?? null,
              searchPenaltyMs: msg.searchPenaltyMs,
            });
          }
          break;
        }
        case "player_disconnected": {
          /*
           * Соперник потерял связь (закрыл вкладку/сеть). Показываем обратный
           * отсчёт грейс-периода: если он не вернётся, сервер засчитает ему
           * техническое поражение и пришлёт `game_over` с reason=disconnect.
           *
           * Это срабатывает ТОЛЬКО на обрыв связи — «думающий» игрок
           * соединения не теряет, поэтому таймер не запускается.
           */
          if (msg.color !== myColor) setDisconnectTimer({ secondsLeft: msg.graceSec });
          break;
        }
        case "disconnect_timer_tick": {
          if (msg.color !== myColor) setDisconnectTimer({ secondsLeft: msg.secondsLeft });
          break;
        }
        case "player_reconnected": {
          // Соперник вернулся — отсчёт отменён, партия продолжается.
          if (msg.color !== myColor) setDisconnectTimer(null);
          break;
        }
        case "draw_offer": {
          setDrawIncoming(true);
          break;
        }
        case "draw_declined": {
          setDrawOutgoing(false);
          onToast(t("online.drawRejected"));
          break;
        }
        case "error": {
          autoSelfCastRef.current = null;
          if (awayRef.current && (msg.code === "BAD_REQUEST" || msg.code === "UNKNOWN_MESSAGE")) { awayRef.current=false; setAway(false); setReturnDeadline(null); client.suppressReconnect(false); }
          if (switchingResetRef.current) {
            switchingResetRef.current = false;
            client.requestState();
          }
          onToast(msg.message);
          break;
        }
        default:
          break;
      }
    });
    /*
     * Дозапрос состояния сразу после подписки.
     *
     * Стартовый `state_snapshot` сервер шлёт в момент начала игры, а этот
     * экран монтируется позже — после анимации раскрытия армий (1.8 с).
     * Без запроса первый снимок терялся: `state` оставался null, и игрок
     * навсегда видел «Синхронизация с сервером…» (симптом «оба не выбрали
     * армию → партия не стартует», хотя сервер уже создал партию).
     */
    client.requestState();

    return () => {
      offStatus();
      offMsg();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client]);

  /*
   * Таймаут синхронизации: 12 с на первый снимок. Даёт запас на холодный
   * старт Durable Object + D1, но не оставляет игрока на вечном спиннере.
   */
  useEffect(() => {
    if (state || ended) {
      setSyncFailed(false);
      return;
    }
    setSyncFailed(false);
    const id = window.setTimeout(() => setSyncFailed(true), SYNC_TIMEOUT_MS);
    return () => window.clearTimeout(id);
    // Перезапускаем отсчёт при каждой новой попытке (retry увеличивает счётчик).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state, ended, retryKey]);

  // ——— Локальный тик часов между clock_sync ———

  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(id);
  }, []);
  const displayedClock = useMemo(() => {
    const elapsed = state && state.status === "ongoing" && !ended && !disconnectTimer && opponent?.connected !== false && status === "open" ? Math.max(0, now - clockAt) : 0;
    const turn = state?.turn ?? myColor;
    return {
      white: Math.max(0, clock.white - (turn === "white" ? elapsed : 0)),
      black: Math.max(0, clock.black - (turn === "black" ? elapsed : 0)),
    };
  }, [clock, clockAt, now, state?.status, state?.turn, myColor, ended, disconnectTimer, opponent?.connected, status]);

  useEffect(() => {
    if (away && !ended && returnDeadline !== null && now >= returnDeadline && status !== "open" && !expiryReconnectRef.current) { expiryReconnectRef.current=true; client.connect(); }
  }, [away, ended, returnDeadline, now, status, client]);

  // ——— Действия ———

  const workingState = useMemo(() => {
    if (!state) return null;
    const preview = previewCasts(state, casts);
    return "state" in preview ? preview.state : state;
  }, [state, casts]);

  function sendMove(from: string, to: string, promotionPiece?: Move["promotionPiece"]): void {
    if (promotionPiece) client.sendMove(from, to, promotionPiece);
    else client.sendMove(from, to);
  }

  function toggleCast(cast: Cast): void {
    setTargeting(false);
    const existing = casts.find(
      (c) => c.pieceId === cast.pieceId && c.abilityId === cast.abilityId && c.target === cast.target && c.direction === cast.direction,
    );
    if (existing) {
      const index = casts.indexOf(existing);
      client.cancelAbility(index);
      setCasts(casts.filter((_, i) => i !== index));
      return;
    }
    client.sendAbility(cast.pieceId, cast.target, cast.direction);
    setCasts([...casts, cast]);
  }

  const onlineView: OnlineView = useMemo(
    () => ({
      myColor,
      gameOver: ended,
      connection: status === "open" ? "green" : status === "closed" ? "red" : "yellow",
      myName,
      opponentName: opponent?.bot && opponent.botLevel ? `${t("online.bot")} · ${t(`bot.${opponent.botLevel}.name`)}` : opponent?.name ?? t("game.opponent"),
      onResign: () => client.resign(),
      opponentConnected: opponent?.connected ?? false,
      /*
       * Таймер живёт на локальном состоянии, а не на `opponent.connected`:
       * снимки состояния приходят с задержкой, и оверлей должен появляться
       * сразу по `player_disconnected`, не дожидаясь следующего snapshot.
       */
      disconnectSec: disconnectTimer ? disconnectTimer.secondsLeft : null,
      drawIncoming,
      drawOutgoing,
      onDrawOffer: () => {
        client.drawAccept();
        setDrawIncoming(false);
      },
      onDrawDecline: () => {
        client.drawDecline();
        setDrawIncoming(false);
      },
      rated: ratedMode
        ? {
            myRating: players[myColor]?.rating ?? null,
            myLeague: players[myColor]?.league ?? null,
            opponentRating: opponent?.rating ?? null,
            opponentLeague: opponent?.league ?? null,
            onResign: () => client.resign(),
            myDelta: ratingOutcome?.mine ?? null,
            opponentDelta: ratingOutcome?.opponent ?? null,
          }
        : null,
    }),
    [
      client,
      myColor,
      opponent,
      players,
      ratedMode,
      ended,
      ratingOutcome,
      status,
      drawIncoming,
      drawOutgoing,
      disconnectTimer, myName, t,
    ],
  );

  if (!state && ended) {
    return <main className="lobby page"><section className="lobby-wait" data-testid="game-result"><h2>{ended.winner === null ? t("game.draw") : ended.winner === myColor ? t("game.onlineWin") : t("game.onlineLoss")}</h2><button className="primary" onClick={() => { closeOnlineSession(client); onExit(); }}>{t("online.toMenu")}</button></section></main>;
  }

  if (!state) {
    return (
      <main className="lobby page">
        <div className="screen-bar">
          <span className={`conn-dot ${status === "open" ? "green" : status === "closed" ? "red" : "yellow"}`} />
        </div>
        <section className="lobby-wait">
          {/*
            Спиннер ограничен таймаутом: по истечении показываем понятную
            ошибку и два выхода. Раньше экран «Синхронизация с сервером…»
            висел вечно, если снимок не приходил (комната закрыта, сбой
            сервера, потерянный кадр).
          */}
          {syncFailed ? (
            <>
              <div className="eyebrow">{t("online.syncFailedEyebrow")}</div>
              <h2>{t("online.syncFailedTitle")}</h2>
              <p>{t("online.syncFailedBody")}</p>
              <div className="sync-actions">
                <button
                  className="primary"
                  onClick={() => {
                    setSyncFailed(false);
                    setRetryKey((n) => n + 1);
                    client.connect();
                    // Соединение могло быть уже открыто — просто connect()
                    // ничего не пришлёт, поэтому явно просим состояние.
                    client.requestState();
                  }}
                >
                  {t("online.retry")}
                </button>
                <button className="cancel-turn" onClick={onExit}>
                  {t("online.toMenu")}
                </button>
              </div>
            </>
          ) : (
            <>
              <span className="spinner big" aria-hidden="true" />
              <p>{t("online.sync")}</p>
            </>
          )}
        </section>
      </main>
    );
  }

  if (away) {
    const seconds = returnDeadline === null ? null : Math.max(0, Math.ceil((returnDeadline - now) / 1000));
    return <main className="lobby page" data-testid="lobby-return"><section className="lobby-wait">
      {ended ? <><h2>{ended.winner === null ? t("game.draw") : ended.winner === myColor ? t("game.gameOver") : t("online.disconnectLoss")}</h2><button className="primary" onClick={()=>{client.suppressReconnect(false);closeOnlineSession(client);onExit();}}>{t("online.toMenu")}</button></> : <><h2>{t("online.youLeft")}</h2><p>{t("online.returnDeadline", {count: seconds ?? 60})}</p>{(seconds === null || seconds > 0) && <button className="primary" onClick={()=>{returnRequestedRef.current=true; if(status === "open") client.returnGame(); else client.connect();}}>{t("online.returnGame")}</button>}</>}
    </section></main>;
  }
  return (
    <>
      <Game
        /*
         * Полуходы показываем из серверной статистики: она общая для обеих
         * сторон и не зависит от того, насколько «свеж» локальный state в
         * момент открытия модалки. Остальные поля состояния не трогаем.
         */
        clockBar={<div className="online-clock-bar" aria-label={t("online.thinking")}>
        {(["white", "black"] as const).map((color) => (
          <span
            key={color}
            className={`clock-chip ${state.turn === color && state.status === "ongoing" && !ended ? "ticking" : ""} ${color === myColor ? "mine" : ""}`}
          >
            {color === myColor ? myName : (opponent?.bot && opponent.botLevel ? `${t("online.bot")} · ${t(`bot.${opponent.botLevel}.name`)}` : opponent?.name ?? t("game.opponent"))} ·{" "}
            {formatClock(displayedClock[color])}
          </span>
        ))}
        <span className="lobby-note small-note">
          {t("online.room", { code: meta.code, me: myName, opponent: opponent?.name ?? "—" })}
        </span>
      </div>}
        game={
          stats.halfmoves > state.totalHalfmoves
            ? { ...(opponentDraft ?? workingState ?? state), totalHalfmoves: stats.halfmoves }
            : opponentDraft ?? workingState ?? state
        }
        pending={pending[myColor]}
        move={move}
        selected={selected}
        targeting={targeting}
        lastEvents={events}
        previous={previous}
        captures={stats.captures}
        castCount={stats.casts}
        handoff={false}
        passEnabled={false}
        online={onlineView}
        select={(id) => {
          setSelected(id);
          setTargeting(false);
        }}
        setTargeting={(v) => setTargeting(v)}
        addCast={(cast) => toggleCast(cast)}
        playSelfCast={(cast) => { if (autoSelfCastRef.current) return; autoSelfCastRef.current = cast; toggleCast(cast); }}
        removeCast={(index) => {
          const cast = casts[index];
          if (cast) client.cancelAbility(index);
          setCasts(casts.filter((_, i) => i !== index));
        }}
        chooseMove={(m) => setMove(m)}
        playMove={(m) => {
          const piece = (workingState ?? state).pieces.find(x => x.id === m.pieceId);
          if (piece) sendMove(piece.square, m.to, m.promotionPiece);
        }}
        switchBaseState={state}
        resetDraftForSwitch={() => {
          const count = pending[myColor].length + casts.length;
          setMove(null);
          setTargeting(false);
          setCasts([]);
          if (count) {
            switchingResetRef.current = true;
            setPending((prev) => ({ ...prev, [myColor]: [] }));
            // Удаляем с конца, чтобы индексы оставшихся кастов не сдвигались.
            for (let i = count - 1; i >= 0; i--) client.cancelAbility(i);
          }
        }}
        clear={() => {
          setMove(null);
          setSelected(null);
          setTargeting(false);
        }}
        commit={() => {
          if (move) {
            // from берём из выбранной фигуры: Move в движке = {pieceId, to}.
            const piece = workingState?.pieces.find((x) => x.id === move.pieceId);
            if (piece) sendMove(piece.square, move.to, move.promotionPiece);
          } else {
            client.commitSelfCasts();
          }
        }}
        continueTurn={() => {}}
        togglePass={() => {}}
        /*
         * «Выйти» — это НЕ сдача.
         *
         * Раньше здесь вызывался resign(): игрок уходил в меню, а партия
         * мгновенно заканчивалась его поражением, и вернуться было нельзя.
         * Теперь просто отключаемся (detach), сохраняя сессию: сервер ставит
         * 60-секундный грейс, соперник видит отсчёт, а вернуться можно из
         * главного меню. Сдаться можно отдельной кнопкой «Сдаться».
         */
        exit={() => {
          if (ended) { client.detach(); onExit(); return; }
          awayRef.current=true; setAway(true); setReturnDeadline(null); client.suppressReconnect(true); client.exitGame();
        }}
        rematch={() => {
          if (rematchAsked) return;
          setRematchAsked(true);
          client.rematch();
          onToast(t("online.waitingRematch"));
        }}
        bot={null}
        cosmetics={cosmetics}
        exitLabel={t("online.exit")}
        // В rated выходить можно только подтверждённой сдачей: кнопка
        // «Выйти» скрыта, чтобы случайный клик не стоил рейтинга.
        hideExit={ratedMode}
      />
      {ratingOutcome?.searchPenaltyMs ? (
        <p className="lobby-note small-note rated-penalty-note">
          {t("online.searchPenalty", { minutes: Math.round(ratingOutcome.searchPenaltyMs / 60_000) })}
        </p>
      ) : null}

    </>
  );
}

function formatClock(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

/** Выход из онлайн-партии в меню: закрываем сессию. */
export function closeOnlineSession(client: ArsenalClient): void {
  client.close();
  clearOnlineSession();
}