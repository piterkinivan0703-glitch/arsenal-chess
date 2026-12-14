import { useState } from 'react';
import {
  COSMETIC_ITEMS,
  DAILY_BONUS_GOLD,
  isFreeItem,
  itemsOfType,
  utcDay,
} from '@arsenal/cosmetics';
import type {
  CosmeticAccount,
  CosmeticItem,
  CosmeticType,
} from '@arsenal/cosmetics';
import Glyph from './Glyph';
import PreviewModal, { figurePreviewFromItem } from './PreviewModal';
import { useI18n } from './i18n';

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
  labelKey: string;
  icon: string;
};

/**
 * Витрина магазина. `color_theme` (темы доски) намеренно НЕ вкладка:
 * это внутренняя категория, которая применяется к доске, если экипирована
 * (в «Настройках» или старым сохранением) — логика в Game/account не тронута.
 * Чтобы не было двух «Тем», в магазине остаётся одна вкладка `site_theme`.
 */
const TABS: Tab[] = [
  { type: 'board_skin', labelKey: 'collection.boards', icon: '▦' },
  { type: 'figure_skin', labelKey: 'collection.figures', icon: '✦' },
  { type: 'site_theme', labelKey: 'collection.themes', icon: '🖌️' },
  { type: 'capture_effect', labelKey: 'collection.effects', icon: '💥' },
  { type: 'emoji_pack', labelKey: 'collection.emoji', icon: '🙂' },
];

const RARITY_ORDER: Record<CosmeticItem['rarity'], number> = { common: 0, rare: 1, epic: 2, legendary: 3 };

/** Не меняем каталог: равная редкость сохраняет исходный порядок. */
export function sortByRarity(items: readonly CosmeticItem[]): CosmeticItem[] {
  return items.map((item, index) => ({ item, index }))
    .sort((a, b) => RARITY_ORDER[a.item.rarity] - RARITY_ORDER[b.item.rarity] || a.index - b.index)
    .map(entry => entry.item);
}

const RARITY: Record<CosmeticItem['rarity'], { labelKey: string; className: string }> = {
  common: { labelKey: 'collection.rarityCommon', className: 'rarity-common' },
  rare: { labelKey: 'collection.rarityRare', className: 'rarity-rare' },
  epic: { labelKey: 'collection.rarityEpic', className: 'rarity-epic' },
  legendary: { labelKey: 'collection.rarityLegendary', className: 'rarity-legendary' },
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

/** Предпросмотр цветовой темы: доска + два цвета армий. */
function ThemePreview({ item }: { item: CosmeticItem }) {
  const theme = item.theme;
  if (!theme) return null;
  return (
    <span className="theme-preview" aria-hidden="true">
      <span className="theme-board" style={{ borderColor: theme.border }}>
        {Array.from({ length: 16 }, (_, i) => {
          const dark = (Math.floor(i / 4) + (i % 4)) % 2 === 1;
          return (
            <i
              key={i}
              style={{
                background: dark ? theme.dark : theme.light,
                boxShadow: i === 5 ? `inset 0 0 0 2px ${theme.accent}` : undefined,
              }}
            />
          );
        })}
      </span>
      <span className="theme-sides">
        <i style={{ background: theme.amber }} />
        <i style={{ background: theme.cyan }} />
      </span>
    </span>
  );
}

/** Предпросмотр глобальной темы: мини-интерфейс с фоном, панелью и акцентом. */
function SiteThemePreview({ item }: { item: CosmeticItem }) {
  const theme = item.siteTheme;
  if (!theme) return null;
  return (
    <span
      className="site-theme-preview"
      aria-hidden="true"
      data-preview-theme={item.id}
      style={{ background: theme.bgPrimary, borderColor: theme.border }}
    >
      <i className="site-theme-bar" style={{ background: theme.bgSecondary, borderColor: theme.border }} />
      <i className="site-theme-text" style={{ background: theme.textPrimary }} />
      <i className="site-theme-text short" style={{ background: theme.textSecondary }} />
      <i className="site-theme-button" style={{ background: theme.accent }} />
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
          <Glyph type="commander" skin={item.figures} shapes={item.shapes} palette={item.figurePalette} />
          <Glyph type="knight" color="black" skin={item.figures} shapes={item.shapes} palette={item.figurePalette} />
        </span>
      );
    case 'color_theme':
      return <ThemePreview item={item} />;
    case 'site_theme':
      return <SiteThemePreview item={item} />;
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
  const { t, lang } = useI18n();
  const [tab, setTab] = useState<CosmeticType>('board_skin');
  const [previewItem, setPreviewItem] = useState<CosmeticItem | null>(null);
  const items = sortByRarity(itemsOfType(tab));
  const dailyReady = account.lastDailyBonus !== utcDay();

  return (
    <main className="collection-page page">
      <div className="game-heading">
        <div>
          <div className="eyebrow">{t("collection.eyebrow")}</div>
          <h1>
            {t("collection.headline1")} <em>{t("collection.headline2")}</em>
          </h1>
        </div>
        <button className="text-button" onClick={onBack} aria-label={t("common.backMenu")}>
          {t("common.backMenu")}
        </button>
      </div>

      <section className="wallet-bar" aria-label={t("settings.gold")}>
        <div className="wallet-balance">
          <span className="wallet-coin" aria-hidden="true">
            ◉
          </span>
          <span>
            <small>{t("collection.gold")}</small>
            <b>{account.gold}</b>
          </span>
        </div>
        <p className="wallet-note">{t("collection.note")}</p>
        <button
          type="button"
          className="primary wallet-daily"
          onClick={onClaimDaily}
          disabled={!dailyReady}
          aria-label={dailyReady ? t('collection.claimAria', { count: DAILY_BONUS_GOLD }) : t('collection.claimedAria')}
        >
          {dailyReady ? t('collection.claim', { count: DAILY_BONUS_GOLD }) : t('collection.claimed')}
        </button>
      </section>

      <div className="collection-tabs" role="tablist" aria-label={t("collection.tabs")}>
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
            {t(entry.labelKey)}
            <small>{itemsOfType(entry.type).length}</small>
          </button>
        ))}
      </div>

      <section
        className="cosmetic-grid"
        id={`cosmetic-panel-${tab}`}
        role="tabpanel"
        aria-label={t(TABS.find((entry) => entry.type === tab)?.labelKey ?? 'collection.tabs')}
      >
        {items.map((item) => {
          const free = isFreeItem(item);
          // Бесплатные темы доступны сразу: «куплены» = доступны.
          const owned = free || account.owned.includes(item.id);
          const equipped = account.equipped[item.type] === item.id;
          const rarity = RARITY[item.rarity];
          const rarityLabel = t(rarity.labelKey);
          const itemName = item.id === 'site-default' ? t('collection.siteDefault') : lang === 'en' ? item.nameEn : item.name;
          const itemDescription = lang === 'en' ? item.descriptionEn : item.description;
          const affordable = account.gold >= item.price;
          return (
            <article
              key={item.id}
              data-cosmetic-id={item.id}
              data-rarity={item.rarity}
              className={`cosmetic-card ${rarity.className}${owned ? ' owned' : ''}${equipped ? ' equipped' : ''}`}
            >
              <div className="cosmetic-preview">
                <Preview item={item} />
              </div>
              <div className="cosmetic-body">
                <span className={`cosmetic-rarity ${rarity.className}`}>{rarityLabel}</span>
                {free && <span className="cosmetic-free">{t("collection.free")}</span>}
                <strong className="cosmetic-name">{itemName}</strong>
                <small className="cosmetic-description">{itemDescription}</small>
                <div className="cosmetic-foot">
                  {(item.type === 'figure_skin' || item.type === 'site_theme') && <button type="button" className="cosmetic-preview-open" data-testid="collection-preview" aria-label={t('preview.item', {name: itemName})} onClick={() => setPreviewItem(item)}><span aria-hidden="true">◉</span> {t('preview.open')}</button>}
                  {equipped ? (
                    <>
                      <span className="cosmetic-status">{t("collection.equipped")}</span>
                      <button
                        type="button"
                        className="text-button"
                        onClick={() => onUnequip(item.type)}
                        aria-label={t("collection.unequipAria", { name: itemName })}
                      >
                        {t("collection.unequip")}
                      </button>
                    </>
                  ) : owned ? (
                    <button
                      type="button"
                      className="primary cosmetic-action"
                      onClick={() => onEquip(item)}
                      aria-label={t("collection.equipAria", { name: itemName })}
                    >
                      {t("collection.equip")} <span>↗</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="primary cosmetic-action"
                      onClick={() => onBuy(item)}
                      disabled={!affordable}
                      aria-label={
                        affordable
                          ? t('collection.buyAria', { name: itemName, price: item.price })
                          : t('collection.noGoldAria', { name: itemName })
                      }
                    >
                      ◉ {item.price} <span>{affordable ? t('collection.buy') : t('collection.notEnough')}</span>
                    </button>
                  )}
                </div>
              </div>
            </article>
          );
        })}
      </section>

      {previewItem && <PreviewModal title={lang === 'en' ? previewItem.nameEn : previewItem.name} figures={previewItem.type === 'figure_skin' ? figurePreviewFromItem(previewItem) : undefined} theme={previewItem.type === 'site_theme' ? previewItem.siteTheme : undefined} themeId={previewItem.id} onClose={() => setPreviewItem(null)} />}
      <p className="collection-footnote">
        {t("collection.footnote", { count: COSMETIC_ITEMS.length })}
      </p>
    </main>
  );
}
