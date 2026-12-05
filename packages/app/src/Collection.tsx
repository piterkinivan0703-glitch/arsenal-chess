import { useState } from 'react';
import {
  COSMETIC_ITEMS,
  DAILY_BONUS_GOLD,
  itemsOfType,
  utcDay,
} from '@arsenal/cosmetics';
import type {
  CosmeticAccount,
  CosmeticItem,
  CosmeticType,
} from '@arsenal/cosmetics';
import Glyph from './Glyph';

/**
 * «Коллекция» — косметический магазин (этап 6).
 *
 * Только внешний вид: доски, фигуры, эффекты взятия и наборы эмодзи.
 * Валюта — «золото», которое нельзя купить за деньги: +10 за победу,
 * +3 за поражение, +20 за ежедневный вход.
 */

type Props = {
  account: CosmeticAccount;
  onBack: () => void;
  onBuy: (item: CosmeticItem) => void;
  onEquip: (item: CosmeticItem) => void;
  onUnequip: (type: CosmeticType) => void;
  onClaimDaily: () => void;
};

type Tab = {
  type: CosmeticType;
  label: string;
  icon: string;
  hint: string;
};

const TABS: Tab[] = [
  { type: 'board_skin', label: 'Доски', icon: '▦', hint: 'Цвета полей в партии' },
  { type: 'figure_skin', label: 'Фигуры', icon: '✦', hint: 'Глифы фигур' },
  { type: 'capture_effect', label: 'Эффекты', icon: '💥', hint: 'Анимация взятия' },
  { type: 'emoji_pack', label: 'Эмодзи', icon: '🙂', hint: 'Реакции в коллекции' },
];

const RARITY: Record<CosmeticItem['rarity'], { label: string; className: string }> = {
  common: { label: 'Обычный', className: 'rarity-common' },
  rare: { label: 'Редкий', className: 'rarity-rare' },
  epic: { label: 'Эпический', className: 'rarity-epic' },
  legendary: { label: 'Легендарный', className: 'rarity-legendary' },
};

function BoardPreview({ item }: { item: CosmeticItem }) {
  const palette = item.board;
  if (!palette) return null;
  return (
    <span className="board-preview" aria-hidden="true" style={{ borderColor: palette.border }}>
      {Array.from({ length: 16 }, (_, i) => {
        const dark = (Math.floor(i / 4) + (i % 4)) % 2 === 1;
        return (
          <i
            key={i}
            style={{
              background: dark ? palette.dark : palette.light,
              boxShadow:
                i === 5 || i === 10 ? `inset 0 0 0 2px ${palette.accent}` : undefined,
            }}
          />
        );
      })}
      <b style={{ color: palette.accent }}>♟</b>
    </span>
  );
}

function EffectPreview({ item }: { item: CosmeticItem }) {
  return (
    <span className={`effect-preview effect-${item.effect ?? 'particles'}`} aria-hidden="true">
      <i />
    </span>
  );
}

function EmojiPreview({ item }: { item: CosmeticItem }) {
  return (
    <span className="emoji-preview" aria-hidden="true">
      {(item.emojis ?? []).map((emoji) => (
        <span key={emoji}>{emoji}</span>
      ))}
    </span>
  );
}

function Preview({ item }: { item: CosmeticItem }) {
  switch (item.type) {
    case 'board_skin':
      return <BoardPreview item={item} />;
    case 'figure_skin':
      return (
        <span className="figure-preview" aria-hidden="true">
          <Glyph type="commander" skin={item.figures} />
          <Glyph type="knight" color="black" skin={item.figures} />
        </span>
      );
    case 'capture_effect':
      return <EffectPreview item={item} />;
    case 'emoji_pack':
      return <EmojiPreview item={item} />;
  }
}

export default function Collection({
  account,
  onBack,
  onBuy,
  onEquip,
  onUnequip,
  onClaimDaily,
}: Props) {
  const [tab, setTab] = useState<CosmeticType>('board_skin');
  const items = itemsOfType(tab);
  const dailyReady = account.lastDailyBonus !== utcDay();

  return (
    <main className="collection-page page">
      <div className="game-heading">
        <div>
          <div className="eyebrow">КОЛЛЕКЦИЯ · ТОЛЬКО КОСМЕТИКА</div>
          <h1>
            Стиль <em>без преимуществ.</em>
          </h1>
        </div>
        <button className="text-button" onClick={onBack} aria-label="Вернуться в меню">
          ← В меню
        </button>
      </div>

      <section className="wallet-bar" aria-label="Кошелёк">
        <div className="wallet-balance">
          <span className="wallet-coin" aria-hidden="true">
            ◉
          </span>
          <span>
            <small>ЗОЛОТО</small>
            <b>{account.gold}</b>
          </span>
        </div>
        <p className="wallet-note">
          Золото нельзя купить за деньги: +10 за победу, +3 за поражение, +20 за
          ежедневный вход. Косметика не влияет на геймплей.
        </p>
        <button
          type="button"
          className="primary wallet-daily"
          onClick={onClaimDaily}
          disabled={!dailyReady}
          aria-label={dailyReady ? 'Получить ежедневный бонус 20 золота' : 'Бонус на сегодня уже получен'}
        >
          {dailyReady ? `Забрать +${DAILY_BONUS_GOLD} ◉` : 'Бонус получен ✓'}
        </button>
      </section>

      <div className="collection-tabs" role="tablist" aria-label="Типы косметики">
        {TABS.map((entry) => (
          <button
            key={entry.type}
            type="button"
            role="tab"
            aria-selected={tab === entry.type}
            aria-controls={`cosmetic-panel-${entry.type}`}
            className={tab === entry.type ? 'active' : ''}
            onClick={() => setTab(entry.type)}
          >
            <span aria-hidden="true">{entry.icon}</span>
            {entry.label}
            <small>{itemsOfType(entry.type).length}</small>
          </button>
        ))}
      </div>

      <section
        className="cosmetic-grid"
        id={`cosmetic-panel-${tab}`}
        role="tabpanel"
        aria-label={TABS.find((entry) => entry.type === tab)?.label}
      >
        {items.map((item) => {
          const owned = account.owned.includes(item.id);
          const equipped = account.equipped[item.type] === item.id;
          const rarity = RARITY[item.rarity];
          const affordable = account.gold >= item.price;
          return (
            <article
              key={item.id}
              data-cosmetic-id={item.id}
              className={`cosmetic-card ${rarity.className}${owned ? ' owned' : ''}${equipped ? ' equipped' : ''}`}
            >
              <div className="cosmetic-preview">
                <Preview item={item} />
              </div>
              <div className="cosmetic-body">
                <span className={`cosmetic-rarity ${rarity.className}`}>{rarity.label}</span>
                <strong className="cosmetic-name">{item.name}</strong>
                <small className="cosmetic-description">{item.description}</small>
                <div className="cosmetic-foot">
                  {equipped ? (
                    <>
                      <span className="cosmetic-status">Экипировано ✓</span>
                      <button
                        type="button"
                        className="text-button"
                        onClick={() => onUnequip(item.type)}
                        aria-label={`Снять ${item.name}`}
                      >
                        Снять
                      </button>
                    </>
                  ) : owned ? (
                    <button
                      type="button"
                      className="primary cosmetic-action"
                      onClick={() => onEquip(item)}
                      aria-label={`Экипировать ${item.name}`}
                    >
                      Экипировать <span>↗</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="primary cosmetic-action"
                      onClick={() => onBuy(item)}
                      disabled={!affordable}
                      aria-label={
                        affordable
                          ? `Купить ${item.name} за ${item.price} золота`
                          : `Недостаточно золота для покупки ${item.name}`
                      }
                    >
                      ◉ {item.price} <span>{affordable ? 'Купить' : 'Мало золота'}</span>
                    </button>
                  )}
                </div>
              </div>
            </article>
          );
        })}
      </section>

      <p className="collection-footnote">
        Всего предметов в каталоге: {COSMETIC_ITEMS.length}. Новые наборы появятся в
        следующих сезонах — их тоже можно будет получить только за игру.
      </p>
    </main>
  );
}
