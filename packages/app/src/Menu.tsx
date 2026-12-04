import { useState } from "react";
import { BOT_LEVELS, BOT_LEVEL_ORDER } from "@arsenal/bot";
import type { BotLevel } from "@arsenal/bot";

/** Главный экран: игра с ботом, хотсит, настройки. */

type Props = {
  title: string;
  onBotGame: (level: BotLevel) => void;
  onHotseat: () => void;
  onOnline: () => void;
  onSettings: () => void;
};

export default function Menu({ title, onBotGame, onHotseat, onOnline, onSettings }: Props) {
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
