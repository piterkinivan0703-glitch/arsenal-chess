import { Suspense, lazy, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { applyInstantEggCast, previewCasts, applyTurn, canFinishWithSelfCasts, createGame, enumerateLegalTurns, resign } from '@arsenal/rules-engine';
import type { Armies, ArmyUnit, Cast, Color, GameEvent, GameState, Move, Turn } from '@arsenal/rules-engine';
import { BOT_LEVELS } from '@arsenal/bot';
import type { BotLevel, BotMove } from '@arsenal/bot';
import Builder from './Builder';
import type { BuilderSource } from './Builder';
import Game from './Game';
import Menu from './Menu';
import OnlineGame from './OnlineGame';
import RoomLobby, { leaveLobby } from './RoomLobby';
import type { OnlineGameMeta } from './RoomLobby';
import RatedLobby from './RatedLobby';
// Тяжёлые экраны грузятся по требованию: доска и партия остаются в основном бандле.
const Profile = lazy(() => import('./Profile'));
const Leaderboard = lazy(() => import('./Leaderboard'));
import Settings from './Settings';
import Collection from './Collection';
import Legal from './Legal';
import type { LegalKind } from './Legal';
import { clearCosmeticAccount, loadCosmeticAccount, saveCosmeticAccount } from './cosmeticsStore';
import { CosmeticsSync, queueBonus, queuePurchase } from './cosmeticsSync';
import { applySiteTheme, resolveStartupTheme, setSiteTheme } from './themeStore';
import { t, useI18n } from './i18n';
import { trackEvent } from './analytics';
import Tutorial from './Tutorial';
import type { BotWorkerRequest, BotWorkerResponse } from './bot.worker';
import { playEvents, setMuted, unlockAudio } from './audio';
import { hapticForGame } from './native';
import { makePreset } from './data';
import { ArsenalClient } from './network';
import {
  ensurePlayerId,
  hasNickname,
  clearAccountData,
  readNickname,
  clearOnlineSession,
  readOnlineSession,
  writeNickname,
} from './storage';
import type { OnlineSessionData } from './storage';
import type { ProfileMsgLike } from './Profile';
import type { LeaderboardEntryView, ServerMessage } from './network';
import { ROOM_GONE_CODES } from './network';
import type { SeasonBannerData } from './SeasonBanner';
import type { League } from '@arsenal/rating';
import {
  awardGameGold,
  claimDailyBonus,
  equipItem,
  gameCosmetics,
  unequipItem,
} from '@arsenal/cosmetics';
import type { CosmeticAccount, CosmeticItem, CosmeticType } from '@arsenal/cosmetics';
import { DEFAULT_TITLE, TACTICIAN_TITLE, TITLE_KEY, TUTORIAL_KEY, isTutorialCompleted, readTitle, writeFlag } from './storage';
import ArmyPresets from './ArmyPresets';
import {
  clampPiecesToLimit,
  clampPiecesToLimitPieces,
  ensureSelectedPreset,
  findPreset,
  getSelectedPresetId,
  loadPresets,
  DEFAULT_WEIGHT_LIMIT,
  MAX_PRESETS,
  normalizeWeightLimit,
  presetArmyForLimit,
  piecesToArmy,
  savePiecesToPreset,
  createPresetFromPieces,
  setSelectedPresetId,
} from './armyPresetsStore';
import { defaultCatalog } from '@arsenal/catalog';

type Screen =
  | 'menu'
  | 'builder'
  | 'game'
  | 'online'
  | 'settings'
  | 'tutorial'
  /** Этап 5: рейтинговый режим, профиль, лидерборд. */
  | 'rated'
  | 'profile'
  | 'leaderboard'
  /** Этап 6: косметический магазин и правовые страницы. */
  | 'collection'
  | 'privacy'
  | 'terms'
  /** Пресеты армий («Мои армии», колоды). */
  | 'presets';
type Mode = 'hotseat' | 'bot' | 'online';

type State = {
  screen: Screen;
  mode: Mode;
  botLevel: BotLevel | null;
  online: OnlineGameMeta | null;
  title: string;
  armies: Armies;
  limit: number;
  side: Color;
  game: GameState | null;
  pending: Cast[];
  move: Move | null;
  selected: string | null;
  targeting: boolean;
  events: GameEvent[];
  handoff: boolean;
  handoffPending: boolean;
  passEnabled: boolean;
  mute: boolean;
  error: string | null;
  toast: string | null;
  captures: number;
  casts: number;
  previous: GameState | null;
  /** Этап 5: сводка рейтинга игрока (меню/лобби) и сезон (баннер). */
  ratingSummary: { rating: number; ratedGamesCount: number; league: League | null } | null;
  season: SeasonBannerData | null;
  /** Профиль, открытый из лидерборда (иначе — свой). */
  viewedProfileId: string | null;
  /** Лимит веса выбранного режима (24/36/50) — для рекомендаций пресетов. */
  /**
   * Лимит выбранного режима бота (24/36/50) — только он включает рекомендации
   * на экране «Мои армии». `null` — обычный экран без режима.
   */
  modeWeightLimit: number | null;
  /** Сложность бота, выбранная на шаге 2: экран армий выбирает пресет под неё. */
  pendingBotLevel: BotLevel | null;
  /** Пресеты армий: выбранная колода и draft для Builder «создать новую». */
  selectedPresetId: string | null;
  builderPresetId: string | null;
  builderEmptyArmy: boolean;
  /**
   * Контекст входа в Билдер: от него зависит кнопка «Играть».
   * `bot-lobby` — пришли из лобби бота (старт боя с ботом, колода сохраняется),
   * `deck-edit` — «Мои армии» из меню (кнопки старта нет),
   * `hotseat`   — локальная партия (прежнее поведение).
   */
  builderSource: BuilderSource;
};

type Action =
  | { type: 'screen'; value: Screen }
  | { type: 'side'; value: Color }
  | { type: 'limit'; value: number }
  | { type: 'army'; color: Color; value: ArmyUnit[] }
  | { type: 'start' }
  | { type: 'botStart'; level: BotLevel }
  /** «Горячий стул»: в Builder сразу подставляется выбранная колода. */
  | { type: 'hotseatStart'; weightLimit: number }
  | { type: 'onlineStart'; meta: OnlineGameMeta }
  | { type: 'rematch' }
  | { type: 'exit' }
  | { type: 'select'; value: string | null }
  | { type: 'target'; value: boolean }
  | { type: 'cast'; value: Cast }
  | { type: 'instantEggCast'; value: Cast }
  | { type: 'remove'; index: number }
  | { type: 'move'; value: Move }
  | { type: 'clear' }
  | { type: 'commit' }
  | { type: 'continue' }
  | { type: 'handoff' }
  | { type: 'pass' }
  | { type: 'mute' }
  | { type: 'escape' }
  | { type: 'botTurn'; turn: Turn | null }
  | { type: 'resign'; color: Color }
  | { type: 'toast'; value: string | null }
  | { type: 'title'; value: string }
  | { type: 'ratingSummary'; value: { rating: number; ratedGamesCount: number; league: League | null } | null }
  | { type: 'season'; value: SeasonBannerData | null }
  | { type: 'viewProfile'; value: string | null }
  /** Выбрать пресет армии (persist) и по желанию запустить действие. */
  | { type: 'selectPreset'; id: string }
  /** Открыть Builder с пресетом (id) или с пустой армией (null + empty). */
  | { type: 'editPreset'; id: string | null; empty?: boolean; weightLimit?: number; source?: BuilderSource }
  /** «Сохранить в пресет» из Builder: пишет состав и возвращает к списку. */
  | { type: 'savePresetPieces'; pieces: Array<{ id: string; position: string }>; name?: string }
  /** «Сохранить как новый» из Builder: создаёт пресет и возвращает к списку. */
  | { type: 'createPresetPieces'; pieces: Array<{ id: string; position: string }>; name: string }
  /** Выбран режим с ботом (лимит веса) — запоминаем для рекомендаций. */
  | { type: 'setModeWeightLimit'; value: number }
  /** Открыть «Мои армии» под лимит режима. */
  | { type: 'presetsForMode'; value: number }
  /** Шаг 2 пройден: сложность + режим запомнены, открываем выбор армии. */
  | { type: 'botLevelChosen'; level: BotLevel; weightLimit: number };

const BOT_COLOR: Color = 'black';
const weightOf = (type: string): number =>
  defaultCatalog.pieces.find((piece) => piece.type === type)?.weight ?? 0;

const presetArmies = (): Armies => ({
  white: makePreset('Классика', 'white'),
  black: makePreset('Классика', 'black'),
});

/** Прямой заход на /privacy или /terms (требование сторов: публичный URL). */
function screenFromPath(): Screen | null {
  if (typeof window === 'undefined') return null;
  const path = window.location.pathname.replace(/\/+$/, '');
  if (path === '/privacy') return 'privacy';
  if (path === '/terms') return 'terms';
  return null;
}

export const initialAppState: State = {
  screen: screenFromPath() ?? (isTutorialCompleted() ? 'menu' : 'tutorial'),
  mode: 'hotseat',
  botLevel: null,
  title: readTitle(),
  armies: presetArmies(),
  limit: 24,
  side: 'white',
  online: null,
  game: null,
  pending: [],
  move: null,
  selected: null,
  targeting: false,
  events: [],
  handoff: false,
  handoffPending: false,
  passEnabled: false,
  mute: false,
  error: null,
  toast: null,
  captures: 0,
  casts: 0,
  previous: null,
  ratingSummary: null,
  season: null,
  viewedProfileId: null,
  modeWeightLimit: 50,
  pendingBotLevel: null,
  selectedPresetId: getSelectedPresetId(),
  builderPresetId: null,
  builderEmptyArmy: false,
  builderSource: 'hotseat',
};

const freshGameFields = {
  pending: [] as Cast[],
  move: null as Move | null,
  selected: null as string | null,
  targeting: false,
  events: [] as GameEvent[],
  handoff: false,
  handoffPending: false,
  error: null as string | null,
  captures: 0,
  casts: 0,
  previous: null as GameState | null,
};

function countEvents(events: GameEvent[], type: GameEvent['type']): number {
  return events.filter((event) => event.type === type).length;
}

export function appReducer(s: State, a: Action): State {
  if (s.handoffPending && !['handoff', 'pass', 'mute', 'exit', 'screen'].includes(a.type)) return s;
  switch (a.type) {
    case 'screen': {
      // Уход с экрана сборки бота отменяет отложенный старт партии.
      // «Мои армии» из меню/Builder — нейтральный экран без режима:
      // рекомендации включаются только при выборе режима бота.
      const modeWeightLimit = a.value === 'presets' ? null : s.modeWeightLimit;
      return {
        ...s,
        screen: a.value,
        // Opening a new lobby must not remount stale game metadata. Resume uses onlineStart.
        online: s.screen === 'menu' && (a.value === 'online' || a.value === 'rated') ? null : s.online,
        modeWeightLimit,
        pendingBotLevel: a.value === 'presets' ? s.pendingBotLevel : null,
        error: null,
      };
    }
    case 'selectPreset': {
      setSelectedPresetId(a.id);
      return { ...s, selectedPresetId: a.id };
    }
    case 'editPreset': {
      /*
       * Контекст входа. «Мои армии» могут открыть из лобби бота (pendingBotLevel
       * уже выбран) — тогда правка колоды должна вернуть в бой с ботом, а не
       * в хотсит. Из главного меню режима нет — это чистая правка пресета.
       */
      const entrySource: BuilderSource =
        a.source ?? (s.pendingBotLevel ? 'bot-lobby' : 'deck-edit');
      if (a.empty) {
        // «Создать новую»: пустая армия своей стороны. Лимит режима
        // (если пришли из рекомендаций) сразу подставляется в Builder;
        // без режима стартовый лимит — 50 (мастер), чтобы можно было
        // собрать и сохранить армию любой тяжести.
        const createLimit =
          a.weightLimit === undefined ? DEFAULT_WEIGHT_LIMIT : normalizeWeightLimit(a.weightLimit);
        return {
          ...s,
          screen: 'builder',
          builderPresetId: null,
          builderEmptyArmy: true,
          builderSource: entrySource,
          modeWeightLimit: createLimit,
          limit: createLimit,
          armies: { ...s.armies, [s.side]: [] },
          error: null,
        };
      }
      const preset = findPreset(a.id, loadPresets());
      if (!preset) return { ...s, error: null };
      // Builder открывается под лимит режима (если он известен) и сразу с этим
      // лимитом в переключателе — иначе армия под 36/50 блокировалась бы на 24.
      const editLimit = normalizeWeightLimit(a.weightLimit ?? s.modeWeightLimit);
      const fitted = clampPiecesToLimit(preset, editLimit, weightOf);
      return {
        ...s,
        screen: 'builder',
        /*
         * `pendingBotLevel` НЕ сбрасываем: он — носитель контекста лобби.
         * Сброс здесь приводил к тому, что «Играть» после правки колоды
         * уходила в хотсит вместо боя с выбранным ботом.
         */
        builderPresetId: preset.id,
        builderEmptyArmy: false,
        builderSource: entrySource,
        selectedPresetId: preset.id,
        limit: editLimit,
        modeWeightLimit: editLimit,
        armies: { ...s.armies, [s.side]: piecesToArmy(fitted.pieces) },
        error: null,
      };
    }
    case 'setModeWeightLimit':
      return { ...s, modeWeightLimit: normalizeWeightLimit(a.value) };
    case 'presetsForMode':
      return {
        ...s,
        screen: 'presets',
        modeWeightLimit: normalizeWeightLimit(a.value),
        pendingBotLevel: null,
        error: null,
      };
    case 'botLevelChosen':
      // Шаг 3: сначала выбираем армию под режим, потом стартуем партию.
      return {
        ...s,
        screen: 'presets',
        modeWeightLimit: normalizeWeightLimit(a.weightLimit),
        pendingBotLevel: a.level,
        error: null,
      };
    case 'savePresetPieces': {
      if (!s.builderPresetId) return s;
      const saved = savePiecesToPreset(s.builderPresetId, a.pieces, a.name, s.limit);
      if (!saved) return s;
      /*
       * Лобби-контекст: «Сохранить в пресет» — это промежуточный шаг правки
       * колоды перед боем. Возврат на «Мои армии» с сохранённым pendingBotLevel
       * оставляет кнопку «Выбрать» стартующей бой с ботом (и с обновлённой
       * колодой), а не просто закрывает экран в меню.
       */
      const inLobby = s.builderSource === 'bot-lobby' || s.builderSource === 'online-lobby';
      return {
        ...s,
        screen: 'presets',
        modeWeightLimit: inLobby ? s.modeWeightLimit : null,
        selectedPresetId: saved.preset.id,
        builderPresetId: saved.preset.id,
        toast: t('army_presets.saved'),
        error: null,
      };
    }
    case 'createPresetPieces': {
      const created = createPresetFromPieces(a.name, a.pieces, s.limit);
      if (!created) {
        return { ...s, toast: `Достигнут лимит (${MAX_PRESETS})` };
      }
      return {
        ...s,
        screen: 'presets',
        modeWeightLimit: null,
        selectedPresetId: created.preset.id,
        builderPresetId: created.preset.id,
        builderEmptyArmy: false,
        toast: t('army_presets.savedAsNew'),
        error: null,
      };
    }
    case 'side':
      return { ...s, side: a.value };
    case 'limit': {
      // Переключатель «Лимит режима» в Builder: это и лимит партии, и лимит
      // режима для пресета. Армии урезаем до нового лимита, чтобы состав
      // оставался валидным (24 → средняя/тяжёлая армия теряет лишние фигуры).
      const value = normalizeWeightLimit(a.value);
      if (s.screen === 'builder' && s.builderSource === 'hotseat') {
        return s; // Лимит хотсита зафиксирован выбором режима.
      }
      const fit = (units: ArmyUnit[]): ArmyUnit[] => {
        const pieces = units.map((unit) => ({ id: unit.type, position: unit.square }));
        return piecesToArmy(clampPiecesToLimitPieces(pieces, value, weightOf));
      };
      return {
        ...s,
        limit: value,
        modeWeightLimit: value,
        armies: { white: fit(s.armies.white), black: fit(s.armies.black) },
      };
    }
    case 'army':
      return { ...s, armies: { ...s.armies, [a.color]: a.value } };
    case 'start': {
      /*
       * Лобби бота: кнопка «Играть» в Билдере не должна уводить в хотсит.
       * Расстановка уже записана в колоду (Builder), поэтому стартуем тем же
       * путём, что и «Выбрать» в «Моих армиях» — `botStart` с выбранной
       * сложностью. Бот возьмёт СВЕЖИЙ пресет из хранилища.
       */
      if (s.builderSource === 'bot-lobby' && s.pendingBotLevel) {
        return appReducer(s, { type: 'botStart', level: s.pendingBotLevel });
      }
      try {
        const game = createGame(s.armies, { weightLimit: s.limit });
        return {
          ...s,
          screen: 'game',
          mode: 'hotseat',
          botLevel: null,
          game,
          ...freshGameFields,
          passEnabled: false,
        };
      } catch (error) {
        return { ...s, error: error instanceof Error ? error.message : 'Не удалось начать партию' };
      }
    }
    case 'hotseatStart': {
      const limit = normalizeWeightLimit(a.weightLimit);
      return {
        ...s,
        screen: 'builder',
        mode: 'hotseat',
        botLevel: null,
        builderSource: 'hotseat',
        builderPresetId: null,
        builderEmptyArmy: false,
        side: 'white',
        limit,
        modeWeightLimit: limit,
        armies: { white: [], black: [] },
        error: null,
      };
    }
    case 'botStart': {
      // Бот: своя армия из пресета (если вес проходит лимит), иначе классика.
      const chosen = findPreset(s.selectedPresetId, loadPresets());
      const presetArmiesForBot = presetArmies();
      // Лимит режима, выбранного на шаге 1 (24/36/50).
      const limit = normalizeWeightLimit(s.modeWeightLimit ?? DEFAULT_WEIGHT_LIMIT);
      const armies = chosen
        ? {
            white: presetArmyForLimit(chosen, limit, 'white', weightOf),
            black: presetArmiesForBot.black,
          }
        : presetArmiesForBot;
      try {
        const game = createGame(armies, { weightLimit: limit });
        return {
          ...s,
          screen: 'game',
          mode: 'bot',
          botLevel: a.level,
          armies,
          limit,
          side: 'white',
          pendingBotLevel: null,
          game,
          ...freshGameFields,
          passEnabled: false,
        };
      } catch (error) {
        return { ...s, error: error instanceof Error ? error.message : 'Не удалось начать партию' };
      }
    }
    case 'rematch': {
      if (s.mode === 'bot' && s.botLevel) return appReducer(s, { type: 'botStart', level: s.botLevel });
      try {
        return { ...s, game: createGame(s.armies, { weightLimit: s.limit }), ...freshGameFields };
      } catch (error) {
        return { ...s, error: error instanceof Error ? error.message : 'Не удалось начать реванш' };
      }
    }
    case 'onlineStart':
      return {
        ...s,
        screen: 'online',
        mode: 'online',
        botLevel: null,
        online: a.meta,
        game: null,
        ...freshGameFields,
      };
    case 'exit':
      return {
        ...s,
        screen: s.mode === 'bot' || s.mode === 'online' ? 'menu' : 'builder',
        game: null,
        /*
         * Мета онлайн-партии СОХРАНЯЕТСЯ: «Выйти» — это отключение с
         * 60-секундным грейсом, а не сдача. Пока сессия жива, в меню висит
         * баннер «У вас идёт партия» с возвратом. Стирает мету только явный
         * разрыв (кнопка «Покинуть») или game_over/ошибка комнаты.
         */
        ...freshGameFields,
      };
    case 'select':
      return { ...s, selected: a.value, targeting: false };
    case 'target':
      return { ...s, targeting: a.value };
    case 'instantEggCast': {
      if (!s.game || s.handoff || s.pending.length + (s.game.instantCasts?.length ?? 0) >= 2) return s;
      const result = applyInstantEggCast(s.game, a.value);
      if (!result.ok) return { ...s, error: result.error.message };
      if (!("state" in previewCasts(result.state, s.pending))) return { ...s, error: 'Способность несовместима с текущей сборкой хода' };
      return { ...s, game: result.state, previous: s.game, events: result.events, casts: s.casts + 1, move: null, targeting: false, error: null };
    }
    case 'cast':
      return { ...s, pending: [...s.pending, a.value], targeting: false, move: null, error: null };
    case 'remove':
      return { ...s, pending: s.pending.slice(0, a.index), move: null, targeting: false, error: null };
    case 'move':
      return { ...s, move: a.value, targeting: false, error: null };
    case 'clear':
      return { ...s, pending: [], move: null, selected: null, targeting: false, error: null };
    case 'commit': {
      if (!s.game || (!s.move && !canFinishWithSelfCasts(s.game, s.pending)) || s.handoff) return s;
      const result = applyTurn(s.game, { casts: s.pending, move: s.move });
      if (!result.ok) return { ...s, error: result.error.message };
      return {
        ...s,
        game: result.state,
        previous: s.game,
        events: result.events,
        pending: [],
        move: null,
        selected: null,
        targeting: false,
        error: null,
        handoffPending: s.mode === 'hotseat' && s.passEnabled && result.state.status === 'ongoing',
        captures: s.captures + countEvents(result.events, 'capture'),
        casts: s.casts + countEvents(result.events, 'cast'),
      };
    }
    case 'botTurn': {
      if (!s.game || s.mode !== 'bot') return s;
      if (!a.turn) {
        return { ...s, game: resign(s.game, BOT_COLOR), events: [], toast: 'Бот не нашёл ход и сдался' };
      }
      const result = applyTurn(s.game, a.turn);
      if (!result.ok) {
        return { ...s, game: resign(s.game, BOT_COLOR), events: [], toast: 'Бот сдался' };
      }
      return {
        ...s,
        game: result.state,
        previous: s.game,
        events: result.events,
        pending: [],
        move: null,
        selected: null,
        targeting: false,
        error: null,
        captures: s.captures + countEvents(result.events, 'capture'),
        casts: s.casts + countEvents(result.events, 'cast'),
      };
    }
    case 'resign':
      if (!s.game) return s;
      return { ...s, game: resign(s.game, a.color), events: [], toast: 'Партия завершена сдачей' };
    case 'continue':
      return { ...s, handoff: false };
    case 'handoff':
      return { ...s, handoff: true, handoffPending: false };
    case 'pass':
      return { ...s, passEnabled: !s.passEnabled, handoff: false, handoffPending: false };
    case 'mute':
      return { ...s, mute: !s.mute };
    case 'escape':
      return { ...s, selected: null, targeting: false };
    case 'toast':
      return { ...s, toast: a.value, error: a.value ? s.error : null };
    case 'title':
      return { ...s, title: a.value };
    case 'ratingSummary':
      return { ...s, ratingSummary: a.value };
    case 'season':
      return { ...s, season: a.value };
    case 'viewProfile':
      return { ...s, viewedProfileId: a.value, screen: 'profile' };
  }
}

export default function App() {
  const { t, lang } = useI18n();
  const [s, dispatch] = useReducer(appReducer, initialAppState);
  const screenRef=useRef(s); screenRef.current=s;

  // Единственный WebSocket-клиент на всё приложение: живёт между экранами,
  // переживает перезагрузку (сессия из storage → авто-reconnect по токену).
  const client = useMemo(() => {
    const saved = readOnlineSession();
    const instance = new ArsenalClient();
    /*
     * Сессия протухла: комната закрылась или TTL истёк, пока вкладка была
     * закрыта. Клиент сообщает об этом при reconnect — стираем сессию, чтобы
     * следующая попытка создать комнату не упёрлась в «Вы уже находитесь в
     * комнате» (SessionDO держал `binding` на несуществующую комнату).
     */
    instance.onSessionInvalid = () => {
      clearOnlineSession();
    };
    if (saved) {
      instance.setSession({ roomId: saved.roomId, token: saved.token, color: saved.color, code: saved.code });
      instance.connect();
    }
    return instance;
  }, []);
  const clientRef = useRef(client);
  /**
   * Живая сессия партии: пока она есть, в меню висит баннер «У вас идёт
   * партия» с кнопкой «Вернуться». Ставим из localStorage при старте (после
   * перезагрузки/выхода в меню) и снимаем после успешного возврата, явного
   * «Покинуть» или когда сервер сообщил, что партия закончилась.
   */
  const [liveSession, setLiveSession] = useState<OnlineSessionData | null>(() => readOnlineSession());
  /** Флаг «ждём ответ сервера на возврат» — блокирует повторные клики. */
  const [resuming, setResuming] = useState(false);
  /** Этап 5: стабильный рейтинговый id (localStorage), ник и сводка. */
  const playerIdRef = useRef<string>('');
  if (!playerIdRef.current) playerIdRef.current = ensurePlayerId();
  const playerId = playerIdRef.current;
  const nicknameRef = useRef<string>(readNickname());
  const [secondName,setSecondName] = useState('');

  // ——— Этап 6: золото и косметика (офлайн-прогресс + sync с сервером) ———
  const [cosmetics, setCosmetics] = useState<CosmeticAccount>(() => loadCosmeticAccount(playerId));
  const cosmeticsRef = useRef(cosmetics);
  cosmeticsRef.current = cosmetics;
  /**
   * Глобальная тема сайта синхронизирована с аккаунтом: экипированная
   * `site_theme` применяется к <html> и запоминается в localStorage
   * (мгновенный старт до загрузки аккаунта).
   */
  const persistCosmetics = (next: CosmeticAccount): void => {
    cosmeticsRef.current = next;
    saveCosmeticAccount(next);
    setCosmetics(next);
    setSiteTheme(next.equipped.site_theme ?? null);
  };
  const cosmeticSyncRef = useRef<CosmeticsSync | null>(null);
  if (!cosmeticSyncRef.current) cosmeticSyncRef.current = new CosmeticsSync(
    () => cosmeticsRef.current, persistCosmetics,
    (account, id) => client.syncCosmetics(account, id),
    () => client.getStatus() === 'open',
    () => dispatch({type:'toast',value: t('toasts.purchaseRetryFailed')}),
  );
  const applyCosmetics = (next: CosmeticAccount): void => {
    persistCosmetics(next);
    cosmeticSyncRef.current?.changed();
  };
  const applyGoldReward = (next: CosmeticAccount, id: string, amount: number): void => {
    const current = cosmeticsRef.current;
    applyCosmetics(queueBonus({...next,gold:current.gold}, id, amount));
  };

  useEffect(() => () => cosmeticSyncRef.current?.dispose(), []);

  // Старт: тема из localStorage (после аккаунта — с проверкой владения).
  useEffect(() => {
    // Аккаунт — источник истины: сохранённый ранее theme-key не должен
    // подменять выбор, отображаемый в Коллекции и Настройках.
    const equipped = cosmeticsRef.current.equipped.site_theme ?? null;
    if (equipped) {
      setSiteTheme(equipped);
      return;
    }
    applySiteTheme(resolveStartupTheme(cosmeticsRef.current.owned));
  }, []);

  /**
   * Глобальный слушатель возврата в партию.
   *
   * Раньше `reconnected` обрабатывали только внутренние экраны (Od, лобби):
   * при старте приложения и при возврате из меню сокет поднимался, сервер
   * присылал снимок, но слушать его было некому — экран оставался меню, и
   * вернуться в живую партию было нельзя.
   */
  useEffect(() => {
    const off = client.onMessage((msg: ServerMessage) => {
      if (msg.type === 'reconnected') {
        if ((screenRef.current.screen === 'online' || screenRef.current.screen === 'rated') && screenRef.current.online) return;
        /*
         * Партия, из которой игрок вышел, успела закончиться (например,
         * истёк 60-секундный грейс) — возвращаться некуда.
         */
        if (msg.gameOver || msg.phase === 'over' || !msg.state) {
          clearOnlineSession();
          setLiveSession(null);
          setResuming(false);
          if (msg.gameOver) {
            const lost = msg.gameOver.winner !== null && msg.gameOver.winner !== msg.color;
            dispatch({
              type: 'toast',
              value: lost
                ? t('online.disconnectLoss')
                : t('online.gameUnavailable'),
            });
          }
          return;
        }
        /*
         * Партия жива и идёт: поднимаем экран Od с восстановленным снимком.
         * Мета собирается из самого reconnected — сервер знает всё, что нужно.
         */
        if (msg.phase === 'playing') {
          clearOnlineSession();
          setLiveSession(null);
          setResuming(false);
          dispatch({
            type: 'onlineStart',
            meta: {
              roomId: msg.roomId,
              code: msg.code,
              token: client.getSession()?.token ?? readOnlineSession()?.token ?? '',
              color: msg.color,
              players: msg.players,
              timeControl: msg.timeControl,
              limit: msg.limit,
              mode: msg.mode ?? 'casual',
            },
          });
        }
        return;
      }
      // Дедлайн грейса истёк, пока игрок был в меню: сервер закрыл комнату.
      if (msg.type === 'error' && ROOM_GONE_CODES.has(msg.code)) {
        clearOnlineSession();
        setLiveSession(null);
        setResuming(false);
        dispatch({ type: 'toast', value: t('online.gameUnavailable') });
      }
    });
    return off;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client]);

  /*
   * Синхронизация баннера с хранилищем.
   *
   * Сессию пишет лобби (room_ready), а также сервер при реконнекте. Баннер
   * должен появляться и исчезать сам, без перезагрузки: читаем storage при
   * каждой смене экрана. Пока игрок на экране партии, баннер не нужен.
   */
  useEffect(() => {
    if (s.screen === 'online' || s.screen === 'rated') {
      setLiveSession(null);
      return;
    }
    setLiveSession(readOnlineSession());
  }, [s.screen]);

  /** Кнопка «Вернуться» в баннере: поднять сокет и попросить состояние. */
  const resumeGame = (): void => {
    if (resuming) return;
    setResuming(true);
    const saved = readOnlineSession();
    if (!saved) {
      setLiveSession(null);
      setResuming(false);
      return;
    }
    /*
     * Сессию НЕ чистим: сначала ждём ответ сервера. Если партия жива —
     * придёт `reconnected` со снимком и экран партии откроется; если грейс
     * истёк — `reconnected` с gameOver, и тогда сессию уберём (обработчик
     * onMessage ниже). `requestState` — для случая, когда сокет уже открыт
     * и reconnect-кадр не уйдёт повторно.
     */
    client.setSession({ roomId: saved.roomId, token: saved.token, color: saved.color, code: saved.code });
    client.connect();
    client.requestState();
    // Страховка: если сервер промолчал, не держим кнопку вечно в «Подключаемся…».
    window.setTimeout(() => setResuming(false), 10_000);
  };

  /** «Покинуть» в баннере: окончательно выйти, без сдачи и без грейса. */
  const abandonGame = (): void => {
    client.close();
    clearOnlineSession();
    setLiveSession(null);
    setResuming(false);
    dispatch({ type: 'toast', value: t('online.gameLeft') });
  };

  /**
   * Удаление аккаунта: сервер удаляет User + связанные данные, затем чистим
   * localStorage и перезагружаем приложение под новым игроком.
   */
  const deleteAccount = (): Promise<boolean> =>
    new Promise((resolve) => {
      let settled = false;
      let timer = 0;
      let offStatus: (() => void) | null = null;
      const offMessage = client.onMessage((msg) => {
        if (msg.type === 'account_deleted' && msg.playerId === playerId) finish(true);
        else if (msg.type === 'error') finish(false);
      });
      const cleanup = (): void => {
        offMessage();
        offStatus?.();
        window.clearTimeout(timer);
      };
      const finish = (ok: boolean): void => {
        if (settled) return;
        settled = true;
        cleanup();
        if (ok) {
          clearAccountData();
          clearCosmeticAccount();
          dispatch({ type: 'toast', value: t('toasts.accountDeleted') });
          window.setTimeout(() => window.location.reload(), 900);
        }
        resolve(ok);
      };
      const send = (): void => client.deleteAccount(playerId);
      if (client.getStatus() === 'open') send();
      else {
        offStatus = client.onStatus((status) => {
          if (status === 'open') send();
        });
        client.connect();
      }
      timer = window.setTimeout(() => finish(false), 6000);
    });

  // ——— Аналитика (этап 6): старт/конец партии и использование кастов ———
  const gameStartedRef = useRef(false);
  const lastGameStatusRef = useRef<string | null>(null);
  const pendingCountRef = useRef(0);

  useEffect(() => {
    const game = s.game;
    if (!game || (s.screen !== 'game' && s.screen !== 'online')) {
      gameStartedRef.current = false;
      lastGameStatusRef.current = null;
      return;
    }
    if (!gameStartedRef.current) {
      gameStartedRef.current = true;
      trackEvent('game_start', { mode: s.mode ?? 'unknown', limit: s.limit });
    }
    if (lastGameStatusRef.current === 'ongoing' && game.status !== 'ongoing') {
      trackEvent('game_end', {
        mode: s.mode ?? 'unknown',
        status: game.status,
        halfmoves: game.totalHalfmoves,
        captures: s.captures,
        casts: s.casts,
      });
    }
    lastGameStatusRef.current = game.status;
  }, [s.game, s.screen, s.mode, s.limit, s.captures, s.casts]);

  useEffect(() => {
    if (s.pending.length > pendingCountRef.current) {
      const cast = s.pending[s.pending.length - 1];
      const piece = cast ? s.game?.pieces.find((item) => item.id === cast.pieceId) : undefined;
      trackEvent('cast_used', {
        piece: piece?.type ?? 'unknown',
        castsInTurn: s.pending.length,
      });
    }
    pendingCountRef.current = s.pending.length;
  }, [s.pending, s.game]);

  const openLegal = (kind: LegalKind): void => {
    try {
      window.history.pushState({}, '', kind === 'privacy' ? '/privacy' : '/terms');
    } catch {
      /* SPA без history API — страница всё равно откроется */
    }
    dispatch({ type: 'screen', value: kind });
  };

  const closeLegal = (): void => {
    try {
      window.history.replaceState({}, '', '/');
    } catch {
      /* игнорируем */
    }
    dispatch({ type: 'screen', value: 'settings' });
  };

  // Deep link: ?code=XXXXXX и /join/XXXXXX — авто-вход в комнату.
  const deepLinkCode = useMemo(() => {
    const fromQuery = new URLSearchParams(window.location.search).get('code');
    if (fromQuery && /^\d{6}$/.test(fromQuery)) return fromQuery;
    const m = window.location.pathname.match(/\/join\/(\d{6})/);
    return m ? m[1]! : null;
  }, []);

  // Свежее состояние для подписчиков (эффект подписки живёт один раз).
  const stateRef = useRef(s);
  stateRef.current = s;

  // Этап 5: подписка на сезон/профиль — сводка в меню и плашка сезона.
  useEffect(() => {
    const off = client.onMessage((msg) => {
      if (msg.type === 'season_state') {
        const prev = stateRef.current.season;
        dispatch({
          type: 'season',
          value: prev
            ? { ...prev, name: msg.season.name, endDate: msg.season.endDate }
            : {
                name: msg.season.name,
                endDate: msg.season.endDate,
                rating: null,
                ratedGamesCount: 0,
                league: null,
              },
        });
      } else if (msg.type === 'profile' && msg.playerId === playerId) {
        dispatch({
          type: 'ratingSummary',
          value: { rating: msg.rating, ratedGamesCount: msg.ratedGamesCount, league: msg.league },
        });
        dispatch({
          type: 'season',
          value: {
            name: msg.season.name,
            endDate: msg.season.endDate,
            rating: msg.rating,
            ratedGamesCount: msg.ratedGamesCount,
            league: msg.league,
          },
        });
      } else if (msg.type === 'cosmetics' && msg.playerId === playerId) {
        cosmeticSyncRef.current?.receive(msg);
      }
    });
    return off;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client]);

  // Этап 5: ник нужен для рейтинга; спрашиваем один раз и запоминаем.
  useEffect(() => {
    if (hasNickname()) {
      nicknameRef.current = readNickname();
      return;
    }
    const input = window.prompt('Как вас зовут в рейтинге?', 'Игрок');
    const nick = (input ?? '').trim().slice(0, 24) || 'Игрок';
    writeNickname(nick);
    nicknameRef.current = nick;
    client.requestProfile(playerId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (s.screen !== 'menu') return;
    // Свежая сводка рейтинга и сезон для меню.
    client.connect();
    const refresh = () => {
      client.requestProfile(playerId);
    };
    if (client.getStatus() === 'open') refresh();
    const off = client.onStatus((status) => {
      if (status === 'open') refresh();
    });
    return off;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s.screen, client, playerId]);

  useEffect(() => {
    const unlock = () => unlockAudio();
    window.addEventListener('pointerdown', unlock);
    window.addEventListener('keydown', unlock);
    return () => {
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
    };
  }, []);

  useEffect(() => {
    if (!s.handoffPending) return;
    const id = window.setTimeout(() => dispatch({ type: 'handoff' }), 700);
    return () => window.clearTimeout(id);
  }, [s.handoffPending]);

  useEffect(() => {
    setMuted(s.mute);
  }, [s.mute]);

  // Ежедневный бонус +20: один раз в UTC-день, в том числе офлайн.
  useEffect(() => {
    const result = claimDailyBonus(cosmeticsRef.current);
    if (result.amount > 0) {
      applyGoldReward(result.account, `__bonus:daily-${result.account.lastDailyBonus}`, result.amount);
      dispatch({ type: 'toast', value: t('toasts.dailyBonus', { amount: result.amount }) });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Синхронизация косметики при каждом подключении к серверу.
  useEffect(() => {
    const send = () => cosmeticSyncRef.current?.connected();
    if (client.getStatus() === 'open') send();
    const off = client.onStatus((status) => {
      if (status === 'open') send();
    });
    return off;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client]);

  // Награда за завершённую офлайн-партию (бот/хотсит): +10 / +3 / +5.
  const rewardedGameRef = useRef<GameState | null>(null);
  useEffect(() => {
    const game = s.game;
    if (!game || game.status === 'ongoing' || rewardedGameRef.current === game) return;
    rewardedGameRef.current = game;
    const myColor = s.mode === 'online' && s.online ? s.online.color : 'white';
    const outcome = game.winner === null ? 'draw' : game.winner === myColor ? 'win' : 'loss';
    const result = awardGameGold(cosmeticsRef.current, outcome);
    applyGoldReward(result.account, `__bonus:game-${crypto.randomUUID()}`, result.amount);
    dispatch({ type: 'toast', value: t('toasts.gameReward', { amount: result.amount }) });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s.game, s.mode, s.online]);

  useEffect(() => {
    if (s.events.length) playEvents(s.events, s.mute);
  }, [s.events, s.mute]);

  // Этап 6: тактильный отклик в нативной сборке (в браузере — no-op).
  useEffect(() => {
    if (!s.events.length) return;
    const ended = s.events.some((event) => event.type === 'gameEnd');
    hapticForGame(s.events, ended, ended ? s.game?.winner === 'white' : undefined);
  }, [s.events, s.game]);

  useEffect(() => {
    if (!s.toast) return;
    const id = window.setTimeout(() => dispatch({ type: 'toast', value: null }), 3600);
    return () => window.clearTimeout(id);
  }, [s.toast]);

  const botThinking =
    s.mode === 'bot' && !!s.game && s.game.status === 'ongoing' && s.game.turn === BOT_COLOR;

  // Ход бота считается в Web Worker: UI не фризит даже на гроссмейстере.
  useEffect(() => {
    if (s.screen !== 'game' || s.mode !== 'bot' || !s.game || !s.botLevel) return;
    if (s.game.status !== 'ongoing' || s.game.turn !== BOT_COLOR) return;
    const game = s.game;
    const level = s.botLevel;
    let worker: Worker | null = null;
    let finished = false;
    let watchdog = 0;

    const finish = (turn: BotMove | null) => {
      if (finished) return;
      finished = true;
      window.clearTimeout(watchdog);
      dispatch({ type: 'botTurn', turn });
    };
    const fallback = () => {
      const turns = enumerateLegalTurns(game, 1);
      finish(turns[0] ?? null);
    };

    try {
      worker = new Worker(new URL('./bot.worker.ts', import.meta.url), { type: 'module' });
      worker.onmessage = (event: MessageEvent<BotWorkerResponse>) => {
        const turn = event.data ?? null;
        worker?.terminate();
        worker = null;
        finish(turn);
      };
      worker.onerror = () => {
        worker?.terminate();
        worker = null;
        fallback();
      };
      const request: BotWorkerRequest = {
        state: game,
        level,
        timeLimitMs: BOT_LEVELS[level].timeLimitMs,
      };
      worker.postMessage(request);
    } catch {
      fallback();
    }

    watchdog = window.setTimeout(() => {
      worker?.terminate();
      worker = null;
      fallback();
    }, BOT_LEVELS[level].timeLimitMs + 5000);

    return () => {
      finished = true;
      window.clearTimeout(watchdog);
      worker?.terminate();
    };
  }, [s.screen, s.mode, s.game, s.botLevel]);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement) return;
      if (event.key.toLowerCase() === 'm') dispatch({ type: 'mute' });
      if (s.screen !== 'game' || !s.game || s.handoff) return;
      if (event.key === 'Escape') dispatch({ type: 'escape' });
      if (event.key.toLowerCase() === 'u') dispatch({ type: 'clear' });
      if (event.key === 'Enter' && (s.move || canFinishWithSelfCasts(s.game, s.pending))) {
        event.preventDefault();
        dispatch({ type: 'commit' });
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [s.screen, s.game, s.handoff, s.move, s.pending]);

  const completeTutorial = () => {
    writeFlag(TUTORIAL_KEY, 'true');
    writeFlag(TITLE_KEY, TACTICIAN_TITLE);
    dispatch({ type: 'title', value: TACTICIAN_TITLE });
    dispatch({ type: 'screen', value: 'menu' });
    dispatch({ type: 'toast', value: t('toasts.titleEarned', { title: TACTICIAN_TITLE }) });
  };

  const skipTutorial = () => {
    writeFlag(TUTORIAL_KEY, 'true');
    dispatch({ type: 'screen', value: 'menu' });
    dispatch({ type: 'toast', value: t('toasts.tutorialAvailable') });
  };

  const headerLabel =
    s.screen === 'game' && s.mode === 'bot'
      ? t('header.bot', { level: t(`bot.${s.botLevel ?? 'novice'}.name`).toUpperCase() })
      : s.screen === 'online'
        ? t('header.online', { code: s.online?.code ?? '' })
        : s.screen === 'tutorial'
          ? t('header.tutorial')
          : s.screen === 'menu'
            ? t('header.menu')
            : s.screen === 'collection'
              ? t('header.collection')
              : s.screen === 'settings'
                ? t('header.settings')
                : s.screen === 'profile'
                  ? t('header.profile')
                  : s.screen === 'leaderboard'
                    ? t('header.leaderboard')
                    : s.screen === 'privacy' || s.screen === 'terms'
                      ? t('header.settings')
                      : t('header.local');

  return (
    <>
      <header className="header">
        <div className="brand">
          <span>✳</span> АРСЕНАЛ <small> {t('app.tagline')}</small>
        </div>
        <div className="header-right">
          {headerLabel} <span className="online-dot" />
        </div>
      </header>

      {s.screen === 'menu' && (
        <Menu
          title={s.title || DEFAULT_TITLE}
          onBotGame={(level) => dispatch({ type: 'botStart', level })}
          onBotMode={(level, weightLimit) => {
            // Шаг 2 пройден: запоминаем режим и сложность, но партию не стартуем.
            dispatch({ type: 'botLevelChosen', level, weightLimit });
          }}
          onOpenPresetsForMode={(weightLimit) => dispatch({ type: 'presetsForMode', value: weightLimit })}
          liveGame={liveSession ? { code: liveSession.code, color: liveSession.color } : null}
          onResumeGame={resumeGame}
          onAbandonGame={abandonGame}
          resuming={resuming}
          onHotseat={(weightLimit) => dispatch({ type: 'hotseatStart', weightLimit })}
          onOnline={() => dispatch({ type: 'screen', value: 'online' })}
          onSettings={() => dispatch({ type: 'screen', value: 'settings' })}
          onRated={() => dispatch({ type: 'screen', value: 'rated' })}
          onProfile={() => {
            dispatch({ type: 'viewProfile', value: playerId });
          }}
          onLeaderboard={() => dispatch({ type: 'screen', value: 'leaderboard' })}
          onCollection={() => dispatch({ type: 'screen', value: 'collection' })}
          onArmyPresets={() => dispatch({ type: 'screen', value: 'presets' })}
          selectedPresetId={s.selectedPresetId}
          onSelectPreset={(id) => dispatch({ type: 'selectPreset', id })}
          rating={s.ratingSummary}
          season={s.season}
          gold={cosmetics.gold}
        />
      )}

      {s.screen === 'online' && !s.online && (
        <RoomLobby
          client={client}
          selectedPresetId={s.selectedPresetId}
          weightLimit={s.modeWeightLimit ?? DEFAULT_WEIGHT_LIMIT}
          initialCode={deepLinkCode}
          onExit={() => {
            /*
             * Корень бага «Вы уже находитесь в комнате»: сессия оставалась в
             * localStorage после выхода. При следующем входе клиент находил её,
             * слал `reconnect` несуществующей комнаты, а SessionDO видел живой
             * `binding` и отвечал ALREADY_IN_ROOM — создать новую комнату
             * становилось невозможно.
             *
             * `leaveLobby` закрывает соединение И чистит `arsenal.onlineSession`.
             */
            leaveLobby(client);
            dispatch({ type: 'screen', value: 'menu' });
          }}
          onOnlineGame={(meta) => dispatch({ type: 'onlineStart', meta })}
          onToast={(message) => dispatch({ type: 'toast', value: message })}
        />
      )}

      {s.screen === 'online' && s.online && (
        <OnlineGame
          client={client}
          meta={s.online}
          /*
           * «Выйти» из партии — отключение с грейсом, а не сдача и не разрыв
           * сессии. Detach уже сделан внутри OnlineGame (client.detach()),
           * поэтому здесь только возвращаемся в меню и оставляем сессию,
           * чтобы баннер «Вернуться» появился.
           */
          onExit={() => {
            dispatch({ type: 'exit' });
          }}
          onToast={(message) => dispatch({ type: 'toast', value: message })}
          cosmetics={gameCosmetics(cosmetics)}
          onGameEnd={(outcome) => {
            const result = awardGameGold(cosmeticsRef.current, outcome);
            applyGoldReward(result.account, `__bonus:game-${crypto.randomUUID()}`, result.amount);
            dispatch({ type: 'toast', value: t('toasts.gameReward', { amount: result.amount }) });
          }}
        />
      )}

      {s.screen === 'rated' && !s.online && (
        <RatedLobby
          client={client}
          playerId={playerId}
          summary={
            s.ratingSummary
              ? {
                  nickname: nicknameRef.current,
                  rating: s.ratingSummary.rating,
                  ratedGamesCount: s.ratingSummary.ratedGamesCount,
                  league: s.ratingSummary.league,
                }
              : null
          }
          onExit={() => dispatch({ type: 'screen', value: 'menu' })}
          onRatedGame={(meta) => dispatch({ type: 'onlineStart', meta })}
          onToast={(message) => dispatch({ type: 'toast', value: message })}
        />
      )}

      {s.screen === 'rated' && s.online && (
        <OnlineGame
          client={client}
          meta={s.online}
          onExit={() => {
            dispatch({ type: 'exit' });
            clientRef.current.close();
          }}
          onToast={(message) => dispatch({ type: 'toast', value: message })}
          cosmetics={gameCosmetics(cosmetics)}
          onGameEnd={(outcome) => {
            const result = awardGameGold(cosmeticsRef.current, outcome);
            applyGoldReward(result.account, `__bonus:game-${crypto.randomUUID()}`, result.amount);
            dispatch({ type: 'toast', value: t('toasts.gameReward', { amount: result.amount }) });
          }}
        />
      )}

      {s.screen === 'profile' && (
        <Suspense fallback={<div className="screen-loading" role="status">{t('common.loading')}</div>}>
          <Profile
            client={client}
            playerId={s.viewedProfileId ?? playerId}
            onExit={() => dispatch({ type: 'screen', value: 'menu' })}
            onLeaderboard={() => dispatch({ type: 'screen', value: 'leaderboard' })}
            onToast={(message) => dispatch({ type: 'toast', value: message })}
            // Локальные данные: показываются, пока сервер не ответил, и при ошибке сети.
            localNickname={nicknameRef.current || readNickname()}
            localTitle={s.title}
          />
        </Suspense>
      )}

      {s.screen === 'leaderboard' && (
        <Suspense fallback={<div className="screen-loading" role="status">{t('common.loading')}</div>}>
          <Leaderboard
            client={client}
            playerId={playerId}
            onExit={() => dispatch({ type: 'screen', value: 'menu' })}
            onProfile={(id) => dispatch({ type: 'viewProfile', value: id })}
            onToast={(message) => dispatch({ type: 'toast', value: message })}
          />
        </Suspense>
      )}

      {s.screen === 'builder' && (
        <>
          <div className="screen-bar">
            <button className="text-button" onClick={() => dispatch({ type: 'screen', value: 'menu' })}>
              ← В меню
            </button>
            <button
              className="text-button"
              data-testid="builder-back-presets"
              onClick={() => dispatch({ type: 'screen', value: 'presets' })}
            >
              Мои армии →
            </button>
          </div>
          <Builder
            armies={s.armies}
            sideNames={{white:nicknameRef.current,black:secondName.trim()||t('online.player2')}}
            secondName={secondName}
            onSecondName={setSecondName}
            limit={s.limit}
            side={s.side}
            presetId={s.builderPresetId ?? undefined}
            emptyArmy={s.builderEmptyArmy}
            entrySource={s.builderSource}
            hotseatPresetControls={s.builderSource === 'hotseat'}
            showLimitPanel
            setSide={(value) => dispatch({ type: 'side', value })}
            setLimit={(value) => dispatch({ type: 'limit', value })}
            setArmy={(color, value) => dispatch({ type: 'army', color, value })}
            start={() => dispatch({ type: 'start' })}
            // Сохранение колоды: редьюсер пишет в localStorage и ведёт к списку.
            onSavePreset={(pieces, name) => dispatch({ type: 'savePresetPieces', pieces, name })}
            onCreatePreset={(pieces, name) => dispatch({ type: 'createPresetPieces', pieces, name })}
          />
        </>
      )}

      {s.screen === 'game' && s.game && (
        <Game
          game={s.game}
          playerNames={{white:nicknameRef.current,black:s.mode==='bot'&&s.botLevel?`${t('online.bot')} · ${t(`bot.${s.botLevel}.name`)}`:secondName.trim()||t('online.player2')}}
          pending={s.pending}
          move={s.move}
          selected={s.selected}
          targeting={s.targeting}
          lastEvents={s.events}
          previous={s.previous}
          captures={s.captures}
          castCount={s.casts}
          handoff={s.handoff}
          passEnabled={s.passEnabled}
          select={(value) => dispatch({ type: 'select', value })}
          setTargeting={(value) => dispatch({ type: 'target', value })}
          addCast={(value) => dispatch({ type: 'cast', value })}
          playSelfCast={(value) => dispatch({ type: 'instantEggCast', value })}
          removeCast={(index) => dispatch({ type: 'remove', index })}
          chooseMove={(value) => dispatch({ type: 'move', value })}
          playMove={(value) => { dispatch({ type: 'move', value }); dispatch({ type: 'commit' }); }}
          clear={() => dispatch({ type: 'clear' })}
          commit={() => dispatch({ type: 'commit' })}
          continueTurn={() => dispatch({ type: 'continue' })}
          togglePass={() => dispatch({ type: 'pass' })}
          exit={() => dispatch({ type: 'exit' })}
          rematch={() => dispatch({ type: 'rematch' })}
          bot={
            s.mode === 'bot' && s.botLevel
              ? {
                  level: s.botLevel,
                  thinking: botThinking,
                  onResign: () => dispatch({ type: 'resign', color: 'white' }),
                }
              : null
          }
          exitLabel={s.mode === 'bot' ? t('common.backMenu') : t('game.exit')}
          cosmetics={gameCosmetics(cosmetics)}
        />
      )}

      {s.screen === 'collection' && (
        <Collection
          account={cosmetics}
          onBack={() => dispatch({ type: 'screen', value: 'menu' })}
          onBuy={(item) => {
            const next = queuePurchase(cosmeticsRef.current, item);
            if (next) {
              applyCosmetics(next);
            } else {
              dispatch({ type: 'toast', value: t('toasts.purchaseUnavailable') });
            }
          }}
          onEquip={(item) => {
            const result = equipItem(cosmeticsRef.current, item.id);
            if (result.ok) {
              applyCosmetics(result.account);
              dispatch({ type: 'toast', value: t('toasts.equipped', { name: lang === 'en' ? item.nameEn : item.name }) });
            } else {
              dispatch({ type: 'toast', value: result.message });
            }
          }}
          onUnequip={(type: CosmeticType) => {
            applyCosmetics(unequipItem(cosmeticsRef.current, type));
          }}
          onClaimDaily={() => {
            const result = claimDailyBonus(cosmeticsRef.current);
            if (result.amount > 0) {
              applyGoldReward(result.account, `__bonus:daily-${result.account.lastDailyBonus}`, result.amount);
              dispatch({ type: 'toast', value: t('toasts.dailyBonus', { amount: result.amount }) });
            } else {
              dispatch({ type: 'toast', value: t('toasts.dailyClaimed') });
            }
          }}
        />
      )}

      {s.screen === 'presets' && (
        <ArmyPresets
          selectedPresetId={s.selectedPresetId}
          side={s.side}
          recommendedWeightLimit={s.modeWeightLimit ?? undefined}
          onSelect={(preset) => {
            dispatch({ type: 'selectPreset', id: preset.id });
            // Шаг 3: армия выбрана — если сложность бота уже выбрана, стартуем.
            if (s.pendingBotLevel) {
              dispatch({ type: 'botStart', level: s.pendingBotLevel });
              return;
            }
            dispatch({ type: 'screen', value: 'menu' });
          }}
          onEdit={(preset) => dispatch({ type: 'editPreset', id: preset.id })}
          onCreate={(preset) =>
            // Черновик уже посчитан под лимит режима — передаём его в Builder.
            dispatch({ type: 'editPreset', id: null, empty: true, weightLimit: preset.weightLimit })
          }
          onBack={() => dispatch({ type: 'screen', value: 'menu' })}
        />
      )}

      {s.screen === 'settings' && (
        <Settings
          mute={s.mute}
          title={s.title || DEFAULT_TITLE}
          gold={cosmetics.gold}
          account={cosmetics}
          onPickTheme={(item) => {
            /*
             * Глобальная тема: бесплатные доступны сразу, платные — только
             * после покупки в «Коллекции» (кнопка заблокирована). Выбор
             * экипируется в аккаунт и применяется к <html> через themeStore.
             */
            const next = item
              ? equipItem(cosmeticsRef.current, item.id)
              : { ok: true as const, account: unequipItem(cosmeticsRef.current, 'site_theme') };
            if (next.ok) {
              applyCosmetics(next.account);
              dispatch({
                type: 'toast',
                value: t('toasts.themePicked', { name: item ? (lang === 'en' ? item.nameEn : item.name) : t('settings.themeDefault') }),
              });
            } else {
              dispatch({ type: 'toast', value: next.message });
            }
          }}
          toggleMute={() => dispatch({ type: 'mute' })}
          onBack={() => dispatch({ type: 'screen', value: 'menu' })}
          onReplayTutorial={() => dispatch({ type: 'screen', value: 'tutorial' })}
          onPrivacy={() => openLegal('privacy')}
          onTerms={() => openLegal('terms')}
          onDeleteAccount={deleteAccount}
        />
      )}

      {s.screen === 'tutorial' && <Tutorial onComplete={completeTutorial} onSkip={skipTutorial} />}

      {(s.screen === 'privacy' || s.screen === 'terms') && (
        <Legal kind={s.screen} onBack={closeLegal} />
      )}

      {s.error && (
        <div role="alert" className="toast" onClick={() => dispatch({ type: 'toast', value: null })}>
          {s.error}
        </div>
      )}
      {s.toast && (
        <div role="status" className="toast info" onClick={() => dispatch({ type: 'toast', value: null })}>
          {s.toast}
        </div>
      )}
    </>
  );
}
