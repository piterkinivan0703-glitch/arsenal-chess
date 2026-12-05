import { useState } from "react";
import { BOT_LEVELS, BOT_LEVEL_ORDER } from "@arsenal/bot";
import type { BotLevel } from "@arsenal/bot";
import {
  LEAGUES,
  calibrationGamesLeft,
  leagueProgress,
} from "@arsenal/rating";
import type { League } from "@arsenal/rating";
import SeasonBanner from "./SeasonBanner";
import type { SeasonBannerData } from "./SeasonBanner";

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
  onHotseat: () => void;
  onOnline: () => void;
  onSettings: () => void;
  /** Этап 5: рейтинговый режим. */
  onRated: () => void;
  onProfile: () => void;
  onLeaderboard: () => void;
  /** Этап 6: косметический магазин (только золото за игру). */
  onCollection: () => void;
  rating: RatingSummary | null;
  season: SeasonBannerData | null;
  /** Баланс «золота» для плашки в меню. */
  gold: number;
};

/** Полоса прогресса до следующей лиги (или калибровки). */
export function LeagueMeter({ summary }: { summary: RatingSummary | null }) {
  if (!summary) {
    return (
      <div className="league-meter">
        <div className="league-meter-head">
          <span className="eyebrow muted">ВАШ РЕЙТИНГ</span>
          <span className="lobby-note small-note">нет данных</span>
        </div>
      </div>
    );
  }
  const progress = leagueProgress(summary.rating, summary.ratedGamesCount);
  const calibrated = summary.ratedGamesCount >= 10;
  const info = calibrated && summary.league ? LEAGUES[summary.league] : null;
  const next = progress.nextLeague ? LEAGUES[progress.nextLeague] : null;
  return (
    <div className="league-meter" aria-label="Прогресс рейтинга">
      <div className="league-meter-head">
        <span className="eyebrow muted">ВАШ РЕЙТИНГ</span>
        <span className="league-meter-value" style={info ? { color: info.color } : undefined}>
          {info ? `${info.icon} ${info.name}` : "◌ Калибровка"} <b>{Math.round(summary.rating)}</b>
        </span>
      </div>
      <div className="league-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress.progress * 100)}>
        <i style={{ width: `${Math.round(progress.progress * 100)}%`, background: info?.color ?? "#8b8d86" }} />
      </div>
      <div className="league-meter-foot lobby-note small-note">
        {!calibrated
          ? `Калибровка: ещё ${calibrationGamesLeft({ ratedGamesCount: summary.ratedGamesCount })} из 10 партий`
          : next
            ? `До ${next.name}: ${progress.toNext} ${progress.toNext === 1 ? "очко" : "рейтинга"}`
            : "Максимальная лига сезона"}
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
  rating,
  season,
  gold,
}: Props) {
  const [picking, setPicking] = useState(false);

  return (
    <main className="main-menu page">
      <section className="menu-hero">
        <div className="eyebrow">ШАХМАТЫ-КОНСТРУКТОР · АРСЕНАЛ</div>
        <h1>
          Соберите армию.
          <br />
          <em>Переиграйте правила.</em>
        </h1>
        <p>
          Мана, кулдауны, заморозка и дыхание дракона. Выберите противника и
          проверьте свою тактику.
        </p>
        <div className="menu-title">
          <span className="eyebrow muted">ВАШ ТИТУЛ</span>
          <b>{title}</b>
        </div>
        <div className="menu-wallet" aria-label={`Золото: ${gold}`}>
          <span aria-hidden="true">◉</span> <b>{gold}</b>
          <small>золота · только за игру</small>
        </div>
        <div className="menu-rating">
          <LeagueMeter summary={rating} />
          <div className="menu-rating-links">
            <button className="text-button" onClick={onProfile}>
              Профиль и история →
            </button>
            <button className="text-button" onClick={onLeaderboard}>
              Лидерборд →
            </button>
          </div>
        </div>
        <SeasonBanner season={season} />
      </section>

      <section className="menu-actions" aria-label="Режимы игры">
        <button className="menu-card featured" onClick={() => setPicking(true)}>
          <span className="menu-icon" aria-hidden="true">
            ✳
          </span>
          <span className="menu-copy">
            <strong>Игра с ботом</strong>
            <small>5 уровней: от новичка до гроссмейстера</small>
          </span>
          <span className="menu-arrow" aria-hidden="true">
            ↗
          </span>
        </button>

        <button className="menu-card" onClick={onHotseat}>
          <span className="menu-icon" aria-hidden="true">
            ⇄
          </span>
          <span className="menu-copy">
            <strong>Хотсит</strong>
            <small>Два игрока за одним устройством</small>
          </span>
          <span className="menu-arrow" aria-hidden="true">
            ↗
          </span>
        </button>

        <button className="menu-card" onClick={onOnline}>
          <span className="menu-icon" aria-hidden="true">
            ⚡
          </span>
          <span className="menu-copy">
            <strong>Игра с друзьями</strong>
            <small>Комната по коду или быстрый матч</small>
          </span>
          <span className="menu-arrow" aria-hidden="true">
            ↗
          </span>
        </button>

        <button className="menu-card rated-card" onClick={onRated}>
          <span className="menu-icon" aria-hidden="true">
            ✦
          </span>
          <span className="menu-copy">
            <strong>Рейтинг</strong>
            <small>Glicko-2, лиги и место в сезоне · 5+3</small>
          </span>
          <span className="menu-arrow" aria-hidden="true">
            ↗
          </span>
        </button>

        <button className="menu-card collection-card" onClick={onCollection}>
          <span className="menu-icon" aria-hidden="true">
            🧰
          </span>
          <span className="menu-copy">
            <strong>Коллекция</strong>
            <small>Скины за золото · без влияния на игру</small>
          </span>
          <span className="menu-arrow" aria-hidden="true">
            ↗
          </span>
        </button>

        <button className="menu-card" onClick={onSettings}>
          <span className="menu-icon" aria-hidden="true">
            ⚙
          </span>
          <span className="menu-copy">
            <strong>Настройки</strong>
            <small>Звук, титул и повторное обучение</small>
          </span>
          <span className="menu-arrow" aria-hidden="true">
            ↗
          </span>
        </button>
      </section>

      {picking && (
        <div className="overlay" role="dialog" aria-modal="true" aria-label="Выбор уровня бота">
          <div className="modal bot-modal">
            <div className="eyebrow">ВЫБЕРИТЕ СЛОЖНОСТЬ</div>
            <h2>Против кого играем?</h2>
            <div className="bot-levels">
              {BOT_LEVEL_ORDER.map((level) => {
                const profile = BOT_LEVELS[level];
                return (
                  <button
                    key={level}
                    className="bot-level-card"
                    onClick={() => {
                      setPicking(false);
                      onBotGame(level);
                    }}
                  >
                    <span className={`bot-level-icon difficulty-${profile.difficulty}`} aria-hidden="true">
                      {profile.icon}
                    </span>
                    <span className="bot-level-copy">
                      <strong>{profile.name}</strong>
                      <small>{profile.description}</small>
                      <span className="bot-difficulty" aria-label={`Сложность ${profile.difficulty} из 5`}>
                        {Array.from({ length: 5 }, (_, dot) => (
                          <i key={dot} className={dot < profile.difficulty ? "on" : ""} />
                        ))}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
            <button className="cancel-turn" onClick={() => setPicking(false)}>
              Отмена
            </button>
          </div>
        </div>
      )}
    </main>
  );
}
