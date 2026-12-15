import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { validateArmy } from "@arsenal/rules-engine";
import type { ArmyUnit, Color } from "@arsenal/rules-engine";
import Builder, { addUnitToArmy, getArmyPickStatus } from "./Builder";
import CodexDialog from "./CodexDialog";
import BookIcon from "./CodexIcon";
import Glyph from "./Glyph";
import { useI18n } from "./i18n";
import type { Translate } from "./Encyclopedia";
import { defaultCatalog } from "@arsenal/catalog";
import { makePreset, mirror } from "./data";
import {
  type ArmyPreset,
  findPreset,
  getDefaultPreset,
  loadPresets,
  presetArmyForLimit,
  setSelectedPresetId,
} from "./armyPresetsStore";
import { PresetPicker } from "./ArmyPresets";
import {
  clearOnlineSession,
  readLastArmy,
  readNickname,
  writeLastArmy,
  writeLastRoomCode,
  writeOnlineSession,
} from "./storage";
import type {
  ArsenalClient,
  ConnStatus,
  PlayersView,
  ServerMessage,
  TimeControlView,
} from "./network";

/**
 * Лобби онлайн-игры (часть 2 этапа 4):
 * - создание комнаты (код + QR + «Скопировать» + «Поделиться»);
 * - вход по 6-значному коду;
 * - ожидание второго игрока;
 * - выбор армии через существующий Builder с серверным таймером
 *   (`armyPhaseMs` из room_ready, по умолчанию 120 с);
 * - ожидание раскрытия и одновременный переход в партию.
 */

/** Пресеты времени (зеркало TIME_CONTROLS сервера). */
export const LOBBY_TIME_CONTROLS: TimeControlView[] = [
  { baseSec: 180, incSec: 2 },
  { baseSec: 300, incSec: 0 },
  { baseSec: 600, incSec: 5 },
  { baseSec: 900, incSec: 10 },
];

export function formatTimeControl(tc: TimeControlView): string {
  const m = Math.floor(tc.baseSec / 60);
  const s = tc.baseSec % 60;
  const base = s === 0 ? `${m} мин` : `${m}:${String(s).padStart(2, "0")}`;
  return tc.incSec > 0 ? `${base} +${tc.incSec}` : base;
}

/** Метаданные для перехода на экран онлайн-партии. */
export interface OnlineGameMeta {
  roomId: string;
  code: string;
  token: string;
  color: Color;
  players: PlayersView;
  timeControl: TimeControlView;
  limit: number;
  /** Этап 5: casual (по умолчанию) или rated — влияет на Game-оверлей. */
  mode?: "casual" | "rated";
}

interface RoomState {
  roomId: string;
  code: string;
  token: string;
  color: Color;
  link: string;
  webLink: string;
  players: PlayersView;
  timeControl: TimeControlView;
  limit: number;
  armyPhaseMs: number;
  mode: "casual" | "rated";
}

export type LobbyView = "entry" | "waiting" | "queue" | "army" | "reveal-wait" | "reveal";

/** Добавлять фигуры из Кодекса можно только во время выбора армии до её отправки. */
export function isLobbyCodexPickable(view: LobbyView, armySubmitted: boolean): boolean {
  return view === "army" && !armySubmitted;
}

/** Кнопка открытия справочника «Кодекс» в верхней панели онлайн-лобби. */
export function LobbyCodexButton({
  onClick,
  t,
  testId = "lobby-codex-open",
}: {
  onClick: () => void;
  t: Translate;
  testId?: string;
}) {
  return (
    <button
      type="button"
      className="codex-open-btn"
      data-testid={testId}
      aria-label={t("codex.title")}
      title={t("codex.subtitle")}
      onClick={onClick}
    >
      <BookIcon size={14} />
      <span>{t("codex.title")}</span>
    </button>
  );
}

/** Верхняя панель фазы расстановки: связь, таймер и кнопка «Кодекс». */
export function ArmyPhaseBar({
  status,
  connDot,
  secondsLeft,
  roomLimit,
  onOpenCodex,
  t,
}: {
  status: ConnStatus;
  connDot: string;
  secondsLeft: number;
  /** Лимит веса комнаты — один на обе стороны, менять нельзя. */
  roomLimit?: number;
  onOpenCodex: () => void;
  t: Translate;
}) {
  return (
    <div className="army-phase-bar">
      <span className={`conn-dot ${connDot}`} title={`Связь: ${status}`} />
      <b>Выбор армии вслепую</b>
      {roomLimit !== undefined && (
        <span className="room-limit-pill" data-testid="army-room-limit">
          {t("online.roomLimitLabel")}: <strong>{roomLimit}</strong>
        </span>
      )}
      <span className={secondsLeft <= 10 ? "army-timer danger" : "army-timer"}>
        {secondsLeft} с
      </span>
      <LobbyCodexButton onClick={onOpenCodex} t={t} testId="lobby-codex-open" />
      <span className="lobby-note small-note">
        Если не успеете — сервер возьмёт пресет «Классика»
      </span>
    </div>
  );
}

/** Верхняя панель экрана ожидания раскрытия: read-only кнопка «Кодекс» и статус связи. */
export function RevealWaitBar({
  status,
  connDot,
  onOpenCodex,
  t,
}: {
  status: ConnStatus;
  connDot: string;
  onOpenCodex: () => void;
  t: Translate;
}) {
  return (
    <div className="screen-bar">
      <span />
      <div className="screen-bar-actions">
        <LobbyCodexButton onClick={onOpenCodex} t={t} testId="lobby-wait-codex-open" />
        <span className={`conn-dot ${connDot}`} title={`Связь: ${status}`} />
      </div>
    </div>
  );
}

interface Props {
  client: ArsenalClient;
  /** Код из deep link (arsenal://join?code= / /join/CODE). */
  initialCode?: string | null;
  onExit: () => void;
  onOnlineGame: (meta: OnlineGameMeta) => void;
  onToast: (message: string) => void;
  /** Пресет армии, выбранный в меню / «Моих армиях». */
  selectedPresetId?: string | null;
  /** Лимит веса выбранного режима: тяжёлые пресеты блокируются. */
  weightLimit?: number;
}

/**
 * Армия для фазы расстановки: пресет (с подгонкой под лимит) или запасной
 * вариант из прошлой игры. Экспортируется для тестов и предсказуемости.
 */
export function lobbyArmyFromPreset(
  preset: ArmyPreset,
  color: Color,
  limit: number,
  weightOf: (type: string) => number,
): ArmyUnit[] {
  return presetArmyForLimit(preset, limit, color, weightOf);
}

/** Вес фигуры по каталогу (для подгонки пресета под лимит комнаты). */
const weightOf = (type: string): number =>
  defaultCatalog.pieces.find((piece) => piece.type === type)?.weight ?? 0;

export default function RoomLobby({ client, initialCode, onExit, onOnlineGame, onToast, selectedPresetId = null, weightLimit }: Props) {
  const { t } = useI18n();
  const [codexOpen, setCodexOpen] = useState(false);
  const [view, setView] = useState<LobbyView>("entry");
  const [room, setRoom] = useState<RoomState | null>(null);
  const [status, setStatus] = useState<ConnStatus>(client.getStatus());
  const [joinCode, setJoinCode] = useState(initialCode ?? "");
  const [tcIndex, setTcIndex] = useState(1);
  const [limit, setLimit] = useState(24);
  const [myArmy, setMyArmy] = useState<ArmyUnit[]>([]);
  const [activePresetId, setActivePresetId] = useState<string>(selectedPresetId ?? "standard");
  // Имя активной колоды — локальное состояние (выбор можно менять в лобби).
  const [activePresetName, setActivePresetName] = useState<string>("");
  const [presetPickerOpen, setPresetPickerOpen] = useState(false);
  const [armyError, setArmyError] = useState<string | null>(null);
  const [armySubmitted, setArmySubmitted] = useState(false);
  const [readyPending, setReadyPending] = useState(false);
  const submitPendingRef = useRef(false);
  const [secondsLeft, setSecondsLeft] = useState(60);
  const [queueSeconds, setQueueSeconds] = useState(0);
  const [queueTc, setQueueTc] = useState<TimeControlView>(LOBBY_TIME_CONTROLS[1]!);
  const [revealed, setRevealed] = useState<{ white: ArmyUnit[]; black: ArmyUnit[] } | null>(null);
  const [copied, setCopied] = useState(false);
  const armyDeadlineRef = useRef<number | null>(null);
  const roomRef = useRef<RoomState | null>(null);
  roomRef.current = room;
  const viewRef = useRef<LobbyView>(view);
  viewRef.current = view;
  const autoJoinedRef = useRef(false);
  const goOnlineRef = useRef(onOnlineGame);
  goOnlineRef.current = onOnlineGame;
  const toastRef = useRef(onToast);
  toastRef.current = onToast;

  const myColor = room?.color ?? "white";

  // ——— Подписка на клиент ———

  // Колода из «Моих армий»: выбранный пресет или стандартная армия.
  const [lobbyPresets, setLobbyPresets] = useState<ArmyPreset[]>(() => loadPresets());
  const chosenPreset = useMemo<ArmyPreset>(
    () => findPreset(selectedPresetId, lobbyPresets) ?? getDefaultPreset(lobbyPresets),
    [selectedPresetId, lobbyPresets],
  );
  const enterArmyPhase = useCallback(
    (r: RoomState) => {
      // Приоритет: выбранный пресет → сохранённая прошлая армия → «Классика».
      // Пресет подгоняется под лимит комнаты (тяжёлый пресет в лёгкой комнате).
      const fromPreset = presetArmyForLimit(chosenPreset, r.limit, r.color, weightOf);
      const saved = readLastArmy();
      const preset =
        fromPreset.length > 0
          ? fromPreset
          : saved && saved.color === r.color
            ? saved.units
            : makePreset("Классика", r.color);
      setCodexOpen(false);
      setMyArmy(preset);
      setActivePresetId(chosenPreset.id);
      setActivePresetName(chosenPreset.name);
      setArmyError(null);
      setArmySubmitted(false);
      setSecondsLeft(Math.ceil(r.armyPhaseMs / 1000));
      armyDeadlineRef.current = Date.now() + r.armyPhaseMs;
      setView("army");
    },
    [chosenPreset],
  );

  const goOnline = useCallback(
    (r: RoomState, players?: PlayersView) => {
      goOnlineRef.current({
        roomId: r.roomId,
        code: r.code,
        token: r.token,
        color: r.color,
        players: players ?? r.players,
        timeControl: r.timeControl,
        limit: r.limit,
        mode: r.mode ?? "casual",
      });
    },
    [],
  );

  useEffect(() => {
    client.connect();
    const offStatus = client.onStatus(setStatus);
    const offMsg = client.onMessage((msg: ServerMessage) => {
      const r = roomRef.current;
      switch (msg.type) {
        case "room_ready": {
          const next: RoomState = {
            roomId: msg.roomId,
            code: msg.code,
            token: msg.token,
            color: msg.color,
            link: msg.link,
            webLink: msg.webLink,
            players: msg.players,
            timeControl: msg.timeControl,
            limit: msg.limit,
            armyPhaseMs: msg.armyPhaseMs,
            mode: msg.mode ?? "casual",
          };
          roomRef.current = next;
          setRoom(next);
          setLimit(next.limit);
          writeLastRoomCode(msg.code);
          writeOnlineSession({ roomId: msg.roomId, code: msg.code, token: msg.token, color: msg.color });
          if (msg.phase === "army") enterArmyPhase(next);
          else if (msg.phase === "playing") goOnline(next);
          else setView("waiting");
          break;
        }
        case "room_update": {
          if (r && msg.phase === "army" && viewRef.current === "waiting") enterArmyPhase(r);
          if (r) {
            setRoom({ ...r, players: msg.players });
            const ready = msg.players[r.color]?.ready;
            if (msg.phase === "army" && typeof ready === "boolean") { setArmySubmitted(ready); setReadyPending(false); submitPendingRef.current=false; }
          }
          break;
        }
        case "army_reveal": {
          setCodexOpen(false);
          setRevealed(msg.armies);
          setView("reveal");
          break;
        }
        case "state_snapshot": {
          if (r && msg.phase === "playing") goOnline(r, msg.players);
          break;
        }
        case "queue_update": {
          if (msg.status === "queued") {
            setQueueSeconds(0);
            setView("queue");
          } else if (msg.status === "matched" || msg.status === "bot_game") {
            // Матч/бот-игра: сервер уже создал комнату и шлёт room_ready —
            // его обработает обычный ветка room_ready; здесь только тост.
            if (msg.status === "bot_game") {
              toastRef.current(
                `Соперник не найден за 45 секунд — партия с ботом (${msg.botLevel ?? "casual"})`,
              );
            }
          } else if (msg.status === "cancelled") {
            setView("entry");
          }
          break;
        }
        case "reconnected": {
          // Возврат в сессию из лобби: если партия идёт — сразу в неё.
          const sess = client.getSession();
          if (sess && msg.phase === "playing" && msg.state) {
            goOnline({
              roomId: msg.roomId,
              code: msg.code,
              token: sess.token,
              color: msg.color,
              link: `arsenal://join?code=${msg.code}`,
              webLink: `https://arsenal.app/join/${msg.code}`,
              players: msg.players,
              timeControl: msg.timeControl,
              limit: msg.limit,
              armyPhaseMs: 0,
              mode: "casual",
            });
          }
          break;
        }
        case "player_left": {
          /*
           * Соперник окончательно вышел до начала партии. Раньше сервер
           * вообще не присылал это событие, и оставшийся игрок бесконечно
           * видел «Ожидаем второго игрока».
           */
          clearOnlineSession();
          toastRef.current(t("game.opponentLeft"));
          onExit();
          break;
        }
        case "error": {
          toastRef.current(`${msg.message}`);
          if (viewRef.current === "army") { setArmyError(msg.message); setReadyPending(false); if(submitPendingRef.current){setArmySubmitted(false);submitPendingRef.current=false;} }
          // После «reveal-wait» возвращаемся в расстановку, но армия уже могла
          // уйти — сервер сам ответит, принята ли она; локально не разблокируем.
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

  // ——— Таймеры: отсчёт армии и очереди ———

  useEffect(() => {
    if (view !== "army") return;
    const id = window.setInterval(() => {
      const left = armyDeadlineRef.current
        ? Math.max(0, Math.ceil((armyDeadlineRef.current - Date.now()) / 1000))
        : 0;
      setSecondsLeft(left);
    }, 250);
    return () => window.clearInterval(id);
  }, [view]);

  useEffect(() => {
    if (view !== "queue") return;
    const id = window.setInterval(() => setQueueSeconds((s) => s + 1), 1000);
    return () => window.clearInterval(id);
  }, [view]);

  // Раскрытие → через 1.8 секунды в партию.
  useEffect(() => {
    if (view !== "reveal" || !room) return;
    const id = window.setTimeout(() => goOnline(room), 1800);
    return () => window.clearTimeout(id);
  }, [view, room, goOnline]);

  // Deep link: авто-вход по коду (один раз).
  useEffect(() => {
    if (!initialCode || autoJoinedRef.current || status !== "open") return;
    if (!/^\d{6}$/.test(initialCode)) return;
    autoJoinedRef.current = true;
    setJoinCode(initialCode);
    client.joinRoom(initialCode, { limit, nickname: readNickname() });
  }, [initialCode, status, client, limit]);

  // ——— Действия ———

  function handleCreate(): void {
    setArmyError(null);
    client.createRoom({
      timeControl: LOBBY_TIME_CONTROLS[tcIndex],
      limit,
      side: "white",
      nickname: readNickname(),
    });
  }

  function handleJoin(): void {
    if (!/^\d{6}$/.test(joinCode)) {
      onToast("Код комнаты — ровно 6 цифр");
      return;
    }
    setArmyError(null);
    client.joinRoom(joinCode, { limit, nickname: readNickname() });
  }

  function handleQueue(): void {
    const tc = LOBBY_TIME_CONTROLS[tcIndex] ?? LOBBY_TIME_CONTROLS[1]!;
    setQueueSeconds(0);
    setQueueTc(tc);
    client.queueJoin(tc, limit, readNickname());
  }

  function handleQueueCancel(): void {
    client.queueCancel();
    setView("entry");
  }

  /** Загрузить пресет в лобби (до отправки армии). */
  function applyPreset(preset: ArmyPreset): void {
    if (armySubmitted) {
      onToast(t("army_presets.lockedAfterSubmit"));
      return;
    }
    // Пресет собран под более тяжёлый лимит — в этом режиме он недопустим.
    if (weightLimit !== undefined && preset.weightLimit > weightLimit) {
      onToast(t("army_presets.tooHeavyBlocked"));
      return;
    }
    const next = presetArmyForLimit(preset, limit, myColor, weightOf);
    setActivePresetId(preset.id);
    setActivePresetName(preset.name);
    setLobbyPresets(loadPresets());
    setSelectedPresetId(preset.id);
    setMyArmy(next);
    setArmyError(null);
    setPresetPickerOpen(false);
  }

  function submitArmy(): void {
    if (armySubmitted) { setReadyPending(true); client.unreadyArmy(); return; }
    setArmyError(null);
    setArmySubmitted(true);
    writeLastArmy({ color: myColor, units: myArmy });
    /*
     * Лимит не отправляем: он принадлежит комнате и выбран при создании.
     * Раньше здесь уходил локальный `limit` игрока, и второй игрок в комнате
     * на 24 мог прислать армию под 36 — сервер принимал её и перезаписывал
     * лимит комнаты.
     */
    submitPendingRef.current=true;
    client.submitArmy(myArmy);
  }

  async function copyLink(): Promise<void> {
    if (!room) return;
    try {
      await navigator.clipboard.writeText(room.webLink);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      onToast("Не удалось скопировать — скопируйте ссылку вручную");
    }
  }

  async function shareLink(): Promise<void> {
    if (!room) return;
    const nav = navigator as Navigator & { share?: (d: ShareData) => Promise<void> };
    if (nav.share) {
      try {
        await nav.share({
          title: "Арсенал — партия",
          text: `Присоединяйся к партии! Код комнаты: ${room.code}`,
          url: room.webLink,
        });
        return;
      } catch {
        // отменено пользователем — тихо
      }
    }
    void copyLink();
  }

  /*
   * Ошибки армии по лимиту КОМНАТЫ. Кнопка «Отправить армию» должна быть
   * недоступна при перевесе (25/24): раньше она оставалась активной, игрок
   * отправлял заведомо невалидный состав и ждал ошибку от сервера.
   */
  const myArmyErrors = useMemo(
    () => validateArmy(myArmy, myColor, limit, defaultCatalog),
    [myArmy, myColor, limit],
  );

  const builderArmies = useMemo((): { white: ArmyUnit[]; black: ArmyUnit[] } => {
    // Builder валидирует обе стороны; чужую сторону зеркалим, чтобы она была
    // валидной (в lockSide она не показывается и не отправляется).
    if (myColor === "white") return { white: myArmy, black: mirror(myArmy) };
    return { white: mirror(myArmy), black: myArmy };
  }, [myArmy, myColor]);

  // ——— Рендер ———

  const connDot =
    status === "open" ? "green" : status === "closed" ? "red" : "yellow";
  const canPickInCodex = isLobbyCodexPickable(view, armySubmitted);
  const openCodex = () => setCodexOpen(true);

  let content: ReactNode;

  if (view === "entry") {
    content = (
      <main className="lobby page">
        <div className="screen-bar">
          <button className="text-button" onClick={onExit}>
            ← В меню
          </button>
          <div className="screen-bar-actions">
            <LobbyCodexButton onClick={openCodex} t={t} />
            <span className={`conn-dot ${connDot}`} title={`Связь: ${status}`} />
          </div>
        </div>
        <section className="menu-hero lobby-hero">
          <div className="eyebrow">ОНЛАЙН <span className="slash">/</span> ДРУЗЬЯ</div>
          <h1>
            Играйте <em>с друзьями.</em>
          </h1>
          <p>
            Комната по 6-значному коду или быстрый матч без рейтинга.
            Армии выбираются вслепую и раскрываются одновременно.
          </p>
        </section>
        <section className="lobby-grid" aria-label="Способы подключения">
          <div className="lobby-card">
            <div className="eyebrow muted">СОЗДАТЬ КОМНАТУ</div>
            <h3>Своя партия по коду</h3>
            <label className="lobby-field">
              Время
              <select value={tcIndex} onChange={(e) => setTcIndex(Number(e.target.value))}>
                {LOBBY_TIME_CONTROLS.map((tc, i) => (
                  <option key={tc.baseSec + tc.incSec} value={i}>
                    {formatTimeControl(tc)}
                  </option>
                ))}
              </select>
            </label>
            <label className="lobby-field">
              Лимит веса
              <select value={limit} onChange={(e) => setLimit(Number(e.target.value))}>
                {[24, 36, 50].map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
            </label>
            <button className="primary" onClick={handleCreate} disabled={status !== "open"}>
              Создать комнату <span>↗</span>
            </button>
          </div>
          <div className="lobby-card">
            <div className="eyebrow muted">ВОЙТИ ПО КОДУ</div>
            <h3>Есть приглашение</h3>
            <input
              className="code-input"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              placeholder="000000"
              value={joinCode}
              onChange={(e) => setJoinCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
              onKeyDown={(e) => e.key === "Enter" && handleJoin()}
              aria-label="Код комнаты"
            />
            {armyError && <p className="lobby-error">{armyError}</p>}
            <button className="primary" onClick={handleJoin} disabled={status !== "open" || joinCode.length !== 6}>
              Войти <span>↗</span>
            </button>
          </div>
          <div className="lobby-card">
            <div className="eyebrow muted">БЫСТРАЯ ИГРА</div>
            <h3>Матчмейкинг casual</h3>
            <p className="lobby-note">
              Подберём соперника с таким же временем. Если никого нет за 45 секунд —
              предложим бота.
            </p>
            <label className="lobby-field">
              Время
              <select value={tcIndex} onChange={(e) => setTcIndex(Number(e.target.value))}>
                {LOBBY_TIME_CONTROLS.map((tc, i) => (
                  <option key={tc.baseSec + tc.incSec} value={i}>
                    {formatTimeControl(tc)}
                  </option>
                ))}
              </select>
            </label>
            <button className="primary" onClick={handleQueue} disabled={status !== "open"}>
              Найти соперника <span>↗</span>
            </button>
          </div>
        </section>
        {status !== "open" && (
          <p className="lobby-status">
            {status === "connecting" || status === "reconnecting"
              ? "Соединение с сервером…"
              : "Нет связи с сервером. Обновите страницу."}
          </p>
        )}
      </main>
    );
  } else if (view === "queue") {
    content = (
      <main className="lobby page">
        <div className="screen-bar">
          <button className="text-button" onClick={handleQueueCancel}>
            ← Отмена
          </button>
          <div className="screen-bar-actions">
            <LobbyCodexButton onClick={openCodex} t={t} />
            <span className={`conn-dot ${connDot}`} title={`Связь: ${status}`} />
          </div>
        </div>
        <section className="lobby-wait">
          <span className="spinner big" aria-hidden="true" />
          <div className="eyebrow">ПОИСК СОПЕРНИКА</div>
          <h2>
            {queueSeconds} сек <small>/ 45</small>
          </h2>
            <p>
              Ищем игрока с временем <b>{formatTimeControl(queueTc)}</b>. Через 45 секунд
              предложим партию с ботом.
            </p>
          <button className="cancel-turn" onClick={handleQueueCancel}>
            Выйти из очереди
          </button>
        </section>
      </main>
    );
  } else if (!room) {
    content = (
      <main className="lobby page">
        <div className="screen-bar">
          <button className="text-button" onClick={onExit}>
            ← В меню
          </button>
          <div className="screen-bar-actions">
            <LobbyCodexButton onClick={openCodex} t={t} />
            <span className={`conn-dot ${connDot}`} title={`Связь: ${status}`} />
          </div>
        </div>
        <section className="lobby-wait">
          <span className="spinner big" aria-hidden="true" />
          <p>Подключение…</p>
        </section>
      </main>
    );
  } else if (view === "waiting") {
    content = (
      <main className="lobby page">
        <div className="screen-bar">
          <button className="text-button" onClick={onExit}>
            ← Выйти
          </button>
          <div className="screen-bar-actions">
            <LobbyCodexButton onClick={openCodex} t={t} />
            <span className={`conn-dot ${connDot}`} title={`Связь: ${status}`} />
          </div>
        </div>
        <section className="lobby-wait">
          <span className="spinner big" aria-hidden="true" />
          <div className="eyebrow">КОМНАТА СОЗДАНА</div>
          <h2 className="room-code" aria-label={`Код комнаты ${room.code}`}>
            {room.code}
          </h2>
          <div className="lobby-links">
            <code>{room.webLink}</code>
            <button className="text-button" onClick={copyLink}>
              {copied ? "✓ Скопировано" : "Скопировать"}
            </button>
            <button className="text-button" onClick={shareLink}>
              Поделиться
            </button>
          </div>
          <p className="lobby-note">
            Отправьте код или ссылку другу. Ожидаем второго игрока…
          </p>
        </section>
      </main>
    );
  } else if (view === "army") {
    content = (
      <div className="lobby-army-wrap">
        <ArmyPhaseBar
          status={status}
          connDot={connDot}
          secondsLeft={secondsLeft}
          roomLimit={limit}
          onOpenCodex={openCodex}
          t={t}
        />
        {armyError && <div className="lobby-error bar">{armyError}</div>}
        <div className="lobby-preset-row" data-testid="lobby-preset-row">
          <span className="eyebrow muted">{t("army_presets.quickTitle")}</span>
          <strong data-testid="lobby-active-preset">{activePresetName || chosenPreset.name}</strong>
          <small className="lobby-note small-note" data-testid="lobby-preset-weight">
            {t("army_presets.weight", { weight: myArmy.reduce((sum, unit) => sum + weightOf(unit.type), 0), limit })}
          </small>
          <button
            type="button"
            className="text-button"
            data-testid="lobby-change-army"
            disabled={armySubmitted}
            onClick={() => setPresetPickerOpen(true)}
          >
            {t("army_presets.changeArmy")}
          </button>
          {armySubmitted && <small className="lobby-note small-note">{t("army_presets.lockedAfterSubmit")}</small>}
        </div>
        <fieldset className="army-builder-fieldset" disabled={armySubmitted}>
        <Builder
          armies={builderArmies}
          sideNames={{white:room?.players.white?.name ?? (myColor === "white" ? readNickname() : t("game.opponent")),black:room?.players.black?.name ?? (myColor === "black" ? readNickname() : t("game.opponent"))}}
          limit={limit}
          side={myColor}
          lockSide
          lockLimit
          codexReadOnly={armySubmitted}
          onLoadPreset={()=>setPresetPickerOpen(true)}
          presetId={activePresetId}
          setSide={() => {}}
          setLimit={setLimit}
          setArmy={(color, units) => {
            if (color === myColor && !armySubmitted) setMyArmy(units);
          }}
          start={submitArmy}
        />
        </fieldset>
        <p className="lobby-note" data-testid="opponent-ready">{room?.players[myColor === "white" ? "black" : "white"]?.ready === true ? t("online.opponentReady") : room?.players[myColor === "white" ? "black" : "white"]?.ready === false ? t("online.opponentNotReady") : t("online.waiting")}</p>
        <div className="army-submit-bar">
          <button className="text-button" onClick={onExit}>
            ← Выйти из комнаты
          </button>
          {/*
            Кнопка недоступна, пока армия невалидна: перевес над лимитом
            комнаты (25/24), нет командира, фигура вне зоны. Раньше она была
            активна всегда и отправляла заведомо отвергаемый состав.
          */}
          <button
            className={armySubmitted ? "primary army-ready" : "primary"}
            onClick={submitArmy}
            disabled={readyPending || (!armySubmitted && myArmyErrors.length > 0)}
            title={armySubmitted ? t("online.unready") : myArmyErrors[0]?.message}
          >
            {armySubmitted
              ? t("online.readyDone")
              : myArmyErrors.length > 0
                ? myArmyErrors[0]?.message
                : t("online.ready")}{" "}
            <span>↗</span>
          </button>
        </div>
        {presetPickerOpen && (
          <PresetPicker
            presets={lobbyPresets}
            selectedPresetId={activePresetId}
            side={myColor}
            weightLimit={limit}
            locked={armySubmitted}
            lockedNote={t("army_presets.lockedAfterSubmit")}
            /*
             * Бейджи «подходит / перевес» и фильтр рекомендаций — по лимиту
             * КОМНАТЫ. Раньше сюда шёл `weightLimit` из режима офлайн-меню,
             * и игрок в комнате на 24 видел рекомендации под 36/50.
             */
            recommendedWeightLimit={limit}
            onPick={applyPreset}
            onClose={() => setPresetPickerOpen(false)}
          />
        )}
      </div>
    );
  } else {
    // reveal-wait | reveal
    content = (
      <main className="lobby page">
        {view === "reveal-wait" ? (
          <RevealWaitBar
            status={status}
            connDot={connDot}
            onOpenCodex={openCodex}
            t={t}
          />
        ) : (
          <div className="screen-bar">
            <span />
            <span className={`conn-dot ${connDot}`} title={`Связь: ${status}`} />
          </div>
        )}
        <section className={`lobby-wait reveal-wait ${view === "reveal" ? "revealed" : ""}`}>
          {view === "reveal" && revealed ? (
            <>
              <div className="eyebrow">АРМИИ РАСКРЫТЫ</div>
              <div className="reveal-armies">
                {(["white", "black"] as const).map((color) => (
                  <div key={color} className={`reveal-side ${color}`}>
                    <div className="eyebrow muted">{room?.players[color]?.name ?? t("game.opponent")}</div>
                    <div className="reveal-units">
                      {revealed[color].map((u, i) => (
                        <span key={`${u.square}-${i}`} title={`${u.type} · ${u.square}`}>
                          <Glyph type={u.type} color={color} detail="board" />
                        </span>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
              <h2>Партия начинается…</h2>
            </>
          ) : (
            <>
              <span className="spinner big" aria-hidden="true" />
              <div className="eyebrow">ARMY SUBMITTED</div>
              <h2>Ждём армию соперника</h2>
              <p className="lobby-note">
                Раскрытие произойдёт, когда обе стороны отправят армии (или когда
                истечёт таймер — тогда возьмём пресет).
              </p>
            </>
          )}
        </section>
      </main>
    );
  }

  return (
    <>
      {content}
      {codexOpen && view !== "reveal" && (
        <CodexDialog
          onClose={() => setCodexOpen(false)}
          onPick={
            canPickInCodex
              ? (id) => {
                  const next = addUnitToArmy(myArmy, id, myColor, limit);
                  if (next) setMyArmy(next);
                }
              : undefined
          }
          getPickStatus={
            canPickInCodex
              ? (id) => getArmyPickStatus(myArmy, id, myColor, limit)
              : undefined
          }
        />
      )}
    </>
  );
}

/** Очистка сессии при выходе из лобби в меню. */
export function leaveLobby(client: ArsenalClient): void {
  client.close();
  clearOnlineSession();
}