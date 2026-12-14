import { useState } from "react";
import { BOT_LEVELS, BOT_LEVEL_ORDER } from "@arsenal/bot";

/**
 * Режимы игры с ботом: три типа колоды по лимиту веса армии — 24 / 36 / 50.
 * Лимит выбирается отдельно от сложности бота и влияет на рекомендации пресетов.
 */
export type BotMode = "novice" | "expert" | "master";

export const BOT_MODE_ORDER: BotMode[] = ["novice", "expert", "master"];

export const BOT_MODES: Record<
  BotMode,
  { limit: WeightLimit; weightClass: WeightClass; sub: string; icon: string }
> = {
  novice: { limit: WEIGHT_LIMITS[0], weightClass: "light", sub: "bot_mode.noviceSub", icon: "❖" },
  expert: { limit: WEIGHT_LIMITS[1], weightClass: "medium", sub: "bot_mode.expertSub", icon: "✦" },
  master: { limit: WEIGHT_LIMITS[2], weightClass: "heavy", sub: "bot_mode.masterSub", icon: "✵" },
};

/** Рекомендуемый диапазон веса армии для режима (24 → 1–24, 36 → 25–36, 50 → 37–50). */
export function weightRangeForMode(mode: BotMode): WeightRange {
  return { ...WEIGHT_CLASS_RANGES[BOT_MODES[mode].weightClass] };
}
import type { BotLevel } from "@arsenal/bot";
import {
  WEIGHT_CLASS_RANGES,
  getWeightClassLabel,
  type WeightClass,
  type WeightRange,
  WEIGHT_CLASS_ORDER,
} from "./armyPresetsStore";
import {
  LEAGUES,
  calibrationGamesLeft,
  leagueProgress,
} from "@arsenal/rating";
import type { League } from "@arsenal/rating";
import type { Color } from "@arsenal/rules-engine";
import SeasonBanner from "./SeasonBanner";
import CodexDialog from "./CodexDialog";
import CodexIcon from "./CodexIcon";
import { useI18n } from "./i18n";
import { WEIGHT_LIMITS, type WeightLimit } from "./armyPresetsStore";
import {
  MAX_PRESETS,
  type ArmyPreset,
  ensureSelectedPreset,
  getSelectedPresetId,
  loadPresets,
  setSelectedPresetId,
} from "./armyPresetsStore";
import type { TParams } from "./i18n";
import type { SeasonBannerData } from "./SeasonBanner";

type Translate = (key: string, options?: TParams) => string;

/** Кнопка открытия справочника «Кодекс» в главном меню. */
export function MainMenuCodexButton({
  onClick,
  t,
}: {
  onClick: () => void;
  t: Translate;
}) {
  return (
    <button
      type="button"
      className="codex-open-btn"
      data-tutorial-target="menu-codex"
      data-testid="main-menu-codex-open"
      aria-label={t("codex.title")}
      title={t("codex.subtitle")}
      onClick={onClick}
    >
      <CodexIcon size={18} />
      <span>{t("codex.title")}</span>
    </button>
  );
}

/** Диалог Кодекса для главного меню: строго read-only (без onPick). */
export function MainMenuCodexDialog({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  if (!open) return null;
  return <CodexDialog onClose={onClose} />;
}

/** Главный экран: игра с ботом, хотсит, рейтинг, друзья, настройки. */

/** Карточка рейтинга в меню: лига, рейтинг, прогресс до следующей лиги. */
export interface RatingSummary {
  rating: number;
  ratedGamesCount: number;
  league: League | null;
}

type Props = {
  title: string;
  onBotGame: (level: BotLevel) => void;
  onHotseat: (weightLimit: WeightLimit) => void;
  onOnline: () => void;
  onSettings: () => void;
  /** Этап 5: рейтинговый режим. */
  onRated: () => void;
  onProfile: () => void;
  onLeaderboard: () => void;
  /** Этап 6: косметический магазин (только золото за игру). */
  onCollection: () => void;
  /** Экран «Мои армии» (пресеты-колоды). */
  onArmyPresets?: () => void;
  /** Выбранный пресет армии (null — стандартная). */
  selectedPresetId?: string | null;
  /** Колбэк выбора пресета (например, из быстрой модалки перед игрой). */
  onSelectPreset?: (id: string) => void;
  /** Режим бота выбран: сложность + лимит веса армии и рекомендуемый диапазон. */
  onBotMode?: (level: BotLevel, weightLimit: WeightLimit, weightRange: WeightRange) => void;
  /** Открыть «Мои армии» под конкретный лимит (рекомендации). */
  onOpenPresetsForMode?: (weightLimit: WeightLimit) => void;
  /** После выбора сложности открыть экран «Мои армии» (шаг 3). */
  onOpenPresetsAfterLevel?: (weightLimit: WeightLimit) => void;
  rating: RatingSummary | null;
  season: SeasonBannerData | null;
  /** Баланс «золота» для плашки в меню. */
  gold: number;
  /**
   * Живая онлайн-партия (игрок вышел в меню, но грейс ещё идёт).
   * Показываем баннер «У вас идёт партия» с возвратом.
   */
  liveGame?: { code: string; color: Color } | null;
  /** Вернуться в живую партию. */
  onResumeGame?: () => void;
  /** Покинуть партию окончательно (без сдачи). */
  onAbandonGame?: () => void;
  /** Идёт возврат: блокируем повторный клик. */
  resuming?: boolean;
};

/** Полоса прогресса до следующей лиги (или калибровки). */
export function LeagueMeter({ summary }: { summary: RatingSummary | null }) {
  const { t } = useI18n();
  if (!summary) {
    return (
      <div className="league-meter">
        <div className="league-meter-head">
          <span className="eyebrow muted">{t("menu.ratingLabel")}</span>
          <span className="lobby-note small-note">{t("menu.noData")}</span>
        </div>
      </div>
    );
  }
  const progress = leagueProgress(summary.rating, summary.ratedGamesCount);
  const calibrated = summary.ratedGamesCount >= 10;
  const info = calibrated && summary.league ? LEAGUES[summary.league] : null;
  const next = progress.nextLeague ? LEAGUES[progress.nextLeague] : null;
  return (
    <div className="league-meter" aria-label="Rating progress">
      <div className="league-meter-head">
        <span className="eyebrow muted">{t("menu.ratingLabel")}</span>
        <span className="league-meter-value" style={info ? { color: info.color } : undefined}>
          {info && summary.league
            ? `${info.icon} ${t(`league.${summary.league}`)}`
            : `◌ ${t("common.calibration")}`}{" "}
          <b>{Math.round(summary.rating)}</b>
        </span>
      </div>
      <div className="league-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress.progress * 100)}>
        <i style={{ width: `${Math.round(progress.progress * 100)}%`, background: info?.color ?? "#8b8d86" }} />
      </div>
      <div className="league-meter-foot lobby-note small-note">
        {!calibrated
          ? t("menu.calibrationLeft", {
              count: calibrationGamesLeft({ ratedGamesCount: summary.ratedGamesCount }),
            })
          : next && progress.nextLeague
            ? t("menu.toNext", {
                league: t(`league.${progress.nextLeague}`),
                count: progress.toNext,
              })
            : t("menu.maxLeague")}
      </div>
    </div>
  );
}

export default function Menu({
  title,
  onBotGame,
  onHotseat,
  onOnline,
  onSettings,
  onRated,
  onProfile,
  onLeaderboard,
  onCollection,
  onArmyPresets,
  selectedPresetId: selectedPresetIdProp = null,
  onSelectPreset,
  onBotMode,
  onOpenPresetsForMode,
  onOpenPresetsAfterLevel,
  rating,
  season,
  gold,
  liveGame = null,
  onResumeGame,
  onAbandonGame,
  resuming = false,
}: Props) {
  const { t, lang } = useI18n();
  const [picking, setPicking] = useState(false);
  // Выбор режима с ботом: сначала лимит веса, затем сложность.
  const [modePick, setModePick] = useState(false);
  const [hotseatModePick, setHotseatModePick] = useState(false);
  const [chosenMode, setChosenMode] = useState<BotMode | null>(null);
  const [codexOpen, setCodexOpen] = useState(false);
  // Колоды: список и текущий выбор (localStorage, ключ selectedPresetId).
  const [presets] = useState<ArmyPreset[]>(() => loadPresets());
  const [selectedPresetId, setLocalSelected] = useState<string | null>(
    () => selectedPresetIdProp ?? getSelectedPresetId(),
  );
  const choosePreset = (id: string): void => {
    setSelectedPresetId(id);
    setLocalSelected(id);
    onSelectPreset?.(id);
  };

  /**
   * Вход в ОНЛАЙН-режим («Игра с друзьями», «Рейтинг»).
   *
   * Запоминаем последний выбранный пресет (он же стартовая армия лобби), но
   * НЕ показываем быстрый выбор колоды: в сети армия собирается в фазе армии
   * с лимитом комнаты, и выбор до лобби — лишний шаг. Раньше клик открывал
   * модалку «Пресеты армий» перед лобби.
   */
  const enterMode = (presetId: string | null, run: () => void): void => {
    choosePreset(presetId ?? ensureSelectedPreset().id);
    run();
  };

  return (
    <main className="main-menu page">
      {/*
        Живая партия: игрок вышел в меню, но сервер держит 60-секундный грейс.
        Раньше вернуться было нечем — сессия стиралась, а экран не знал о партии.
      */}
      {liveGame && (
        <section className="resume-banner" data-testid="resume-banner" role="status">
          <span className={`conn-dot ${liveGame.color === "white" ? "green" : "yellow"}`} />
          <div className="resume-copy">
            <strong>{t("online.liveGameTitle")}</strong>
            <span className="resume-room">
              {t("online.liveGameRoom", { code: liveGame.code })}
            </span>
            <small>{t("online.liveGameHint")}</small>
          </div>
          <button
            className="primary"
            data-testid="resume-game"
            disabled={resuming}
            onClick={onResumeGame}
          >
            {resuming ? t("online.resuming") : t("online.resumeGame")} <span>↗</span>
          </button>
          <button
            className="text-button"
            data-testid="abandon-game"
            disabled={resuming}
            onClick={onAbandonGame}
          >
            {t("online.abandonGame")}
          </button>
        </section>
      )}
      <section className="menu-hero">
        <div className="eyebrow">{t("menu.eyebrow")}</div>
        <h1>
          {t("menu.headline1")}
          <br />
          <em>{t("menu.headline2")}</em>
        </h1>
        <p>{t("menu.intro")}</p>
        <div className="menu-title">
          <span className="eyebrow muted">{t("menu.titleLabel")}</span>
          <b>{title}</b>
        </div>
        <div className="menu-wallet" aria-label={`Золото: ${gold}`}>
          <span aria-hidden="true">◉</span> <b>{gold}</b>
          <small>{t("menu.walletHint")}</small>
        </div>
        <div className="menu-rating">
          <LeagueMeter summary={rating} />
          <div className="menu-rating-links">
            <button type="button" className="menu-card menu-rating-card" data-testid="menu-profile" onClick={onProfile}>
              <span className="menu-icon" aria-hidden="true">👤</span>
              <span className="menu-copy"><strong>{t("menu.profile").replace(/\s*→\s*$/, "")}</strong></span>
              <span className="menu-arrow" aria-hidden="true">↗</span>
            </button>
            <button type="button" className="menu-card menu-rating-card" data-testid="menu-leaderboard" onClick={onLeaderboard}>
              <span className="menu-icon" aria-hidden="true">🏆</span>
              <span className="menu-copy"><strong>{t("menu.leaderboard").replace(/\s*→\s*$/, "")}</strong></span>
              <span className="menu-arrow" aria-hidden="true">↗</span>
            </button>
          </div>
        </div>
        <SeasonBanner season={season} />
      </section>

      <section className="menu-actions" aria-label={t("menu.modes")}>
        {/* Бот: сразу шаг 1 — режим. Армию выбираем только на шаге 3. */}
        <button className="menu-card featured" data-tutorial-target="menu-bot" onClick={() => setModePick(true)}>
          <span className="menu-icon" aria-hidden="true">
            ✳
          </span>
          <span className="menu-copy">
            <strong>{t("menu.bot")}</strong>
            <small>{t("menu.botSub")}</small>
          </span>
          <span className="menu-arrow" aria-hidden="true">
            ↗
          </span>
        </button>

        <button className="menu-card" data-tutorial-target="menu-hotseat" onClick={() => setHotseatModePick(true)}>
          <span className="menu-icon" aria-hidden="true">
            ⇄
          </span>
          <span className="menu-copy">
            <strong>{t("menu.hotseat")}</strong>
            <small>{t("menu.hotseatSub")}</small>
          </span>
          <span className="menu-arrow" aria-hidden="true">
            ↗
          </span>
        </button>

        <button className="menu-card" data-tutorial-target="menu-online" onClick={() => enterMode(selectedPresetId, onOnline)}>
          <span className="menu-icon" aria-hidden="true">
            ⚡
          </span>
          <span className="menu-copy">
            <strong>{t("menu.friends")}</strong>
            <small>{t("menu.friendsSub")}</small>
          </span>
          <span className="menu-arrow" aria-hidden="true">
            ↗
          </span>
        </button>

        <button className="menu-card rated-card" data-tutorial-target="menu-rated" onClick={() => enterMode(selectedPresetId, onRated)}>
          <span className="menu-icon" aria-hidden="true">
            ✦
          </span>
          <span className="menu-copy">
            <strong>{t("menu.rated")}</strong>
            <small>{t("menu.ratedSub")}</small>
          </span>
          <span className="menu-arrow" aria-hidden="true">
            ↗
          </span>
        </button>

        <button className="menu-card collection-card" data-tutorial-target="menu-collection" onClick={onCollection}>
          <span className="menu-icon" aria-hidden="true">
            🧰
          </span>
          <span className="menu-copy">
            <strong>{t("menu.collection")}</strong>
            <small>{t("menu.collectionSub")}</small>
          </span>
          <span className="menu-arrow" aria-hidden="true">
            ↗
          </span>
        </button>

        <div className="menu-secondary-row">
          <button className="menu-card" data-tutorial-target="menu-settings" onClick={onSettings}>
            <span className="menu-icon" aria-hidden="true">
              ⚙
            </span>
            <span className="menu-copy">
              <strong>{t("menu.settings")}</strong>
              <small>{t("menu.settingsSub")}</small>
            </span>
            <span className="menu-arrow" aria-hidden="true">
              ↗
            </span>
          </button>

          {onArmyPresets && (
            <button
              className="menu-card"
              data-testid="menu-army-presets"
              onClick={onArmyPresets}
              title={t("army_presets.menuSub")}
            >
              <span className="menu-icon" aria-hidden="true">
                ⛨
              </span>
              <span className="menu-copy">
                <strong>{t("army_presets.title")}</strong>
                <small>
                  {presets.length > 0
                    ? t("army_presets.presetsCount", { count: presets.length, max: MAX_PRESETS })
                    : t("army_presets.menuSub")}
                </small>
              </span>
              <span className="menu-arrow" aria-hidden="true">
                ↗
              </span>
            </button>
          )}

          <MainMenuCodexButton onClick={() => setCodexOpen(true)} t={t} />
        </div>
      </section>

      {hotseatModePick && (
        <div className="overlay" role="dialog" aria-modal="true" aria-labelledby="hotseat-mode-title">
          <div className="modal bot-mode-modal hotseat-mode-modal" data-testid="hotseat-mode-modal">
            <div className="modal-symbol" aria-hidden="true">⛨</div>
            <div className="eyebrow">{t("menu.hotseat")}</div>
            <h2 id="hotseat-mode-title">{t("hotseat_mode.title")}</h2>
            <p>{t("hotseat_mode.subtitle")}</p>
            <div className="bot-modes">
              {WEIGHT_CLASS_ORDER.map((weightClass, index) => {
                const limit = WEIGHT_LIMITS[index]!;
                const min = weightClass === "light" ? 0 : WEIGHT_CLASS_RANGES[weightClass].min;
                return (
                  <button type="button" key={weightClass} className={`bot-mode-card hotseat-mode-card class-${weightClass}`}
                    data-testid={`hotseat-mode-${weightClass}`} data-weight-limit={limit}
                    onClick={() => { setHotseatModePick(false); onHotseat(limit); }}>
                    <span className="bot-mode-icon" aria-hidden="true">{["❖", "✦", "✵"][index]}</span>
                    <span className="bot-mode-copy"><strong>{t(`hotseat_mode.${weightClass}`)}</strong>
                      <small>{t("hotseat_mode.range", { min, max: limit })}</small></span>
                    <span className="bot-mode-limit">{limit}</span>
                  </button>
                );
              })}
            </div>
            <button type="button" className="cancel-turn" data-testid="hotseat-mode-cancel" onClick={() => setHotseatModePick(false)}>{t("common.cancel")}</button>
          </div>
        </div>
      )}
      {modePick && (
        <div className="overlay" role="dialog" aria-modal="true" aria-label={t("bot_mode.title")}>
          <div className="modal bot-mode-modal" data-testid="bot-mode-modal">
            <div className="modal-symbol">⛨</div>
            <div className="eyebrow">{t("bot_mode.title")}</div>
            <h2>{t("bot_mode.select")}</h2>
            <p>{t("bot_mode.subtitle")}</p>
            <div className="bot-modes">
              {BOT_MODE_ORDER.map((mode) => {
                const profile = BOT_MODES[mode];
                return (
                  <button
                    key={mode}
                    type="button"
                    className="bot-mode-card"
                    data-testid={`bot-mode-${mode}`}
                    data-weight-limit={profile.limit}
                    onClick={() => {
                      setModePick(false);
                      setChosenMode(mode);
                      setPicking(true);
                    }}
                  >
                    <span className="bot-mode-icon" aria-hidden="true">
                      {profile.icon}
                    </span>
                    <span className="bot-mode-copy">
                      <strong>{t(`bot_mode.${mode}`)}</strong>
                      <small>{t(profile.sub)}</small>
                      <small
                        className={`bot-mode-class class-${profile.weightClass}`}
                        data-testid={`bot-weight-class-${mode}`}
                        data-weight-class={profile.weightClass}
                      >
                        {t("bot_mode.classBadge", {
                          label: getWeightClassLabel(profile.weightClass, lang),
                          min: WEIGHT_CLASS_RANGES[profile.weightClass].min,
                          max: WEIGHT_CLASS_RANGES[profile.weightClass].max,
                        })}
                      </small>
                    </span>
                    <span className="bot-mode-limit" aria-label={t("bot_mode.weightHint", { limit: profile.limit })}>
                      {t("bot_mode.weightBadge", { limit: profile.limit })}
                    </span>
                  </button>
                );
              })}
            </div>
            <button type="button" className="cancel-turn" onClick={() => setModePick(false)}>
              {t("common.cancel")}
            </button>
          </div>
        </div>
      )}
      {picking && (
        <div className="overlay" role="dialog" aria-modal="true" aria-label={t("menu.chooseDifficulty")}>
          <div className="modal bot-modal">
            <div className="eyebrow">{t("menu.chooseDifficulty")}</div>
            <h2>{t("menu.againstWhom")}</h2>
            <div className="bot-levels">
              {BOT_LEVEL_ORDER.map((level) => {
                const profile = BOT_LEVELS[level];
                return (
                  <button
                    key={level}
                    className="bot-level-card"
                    onClick={() => {
                      // Шаг 2 → шаг 3: сложность выбрана, открываем «Мои армии»
                      // с рекомендациями под выбранный режим.
                      const mode: BotMode = chosenMode ?? "master";
                      const limit: WeightLimit = BOT_MODES[mode].limit;
                      const range = weightRangeForMode(mode);
                      setPicking(false);
                      setChosenMode(null);
                      if (onBotMode || onOpenPresetsAfterLevel) {
                        onBotMode?.(level, limit, range);
                        onOpenPresetsAfterLevel?.(limit);
                      } else {
                        // Совместимость: без новых колбэков стартуем сразу.
                        onBotGame(level);
                      }
                    }}
                  >
                    <span className={`bot-level-icon difficulty-${profile.difficulty}`} aria-hidden="true">
                      {profile.icon}
                    </span>
                    <span className="bot-level-copy">
                      <strong>{t(`bot.${level}.name`)}</strong>
                      <small>{t(`bot.${level}.description`)}</small>
                      <span className="bot-difficulty" aria-label={t("menu.difficulty", { n: profile.difficulty })}>
                        {Array.from({ length: 5 }, (_, dot) => (
                          <i key={dot} className={dot < profile.difficulty ? "on" : ""} />
                        ))}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
            <button className="cancel-turn" onClick={() => { setPicking(false); setChosenMode(null); }}>
              {t("common.cancel")}
            </button>
          </div>
        </div>
      )}
      <MainMenuCodexDialog open={codexOpen} onClose={() => setCodexOpen(false)} />
    </main>
  );
}
