import { useEffect, useRef, useState } from "react";
import { defaultCatalog } from "@arsenal/catalog";
import type { Color } from "@arsenal/rules-engine";
import Glyph from "./Glyph";
import { useI18n } from "./i18n";
import {
  DEFAULT_WEIGHT_LIMIT,
  MAX_PRESETS,
  PRESET_NAME_MAX,
  type ArmyPreset,
  deletePreset,
  getDefaultPreset,
  getWeightClassLabel,
  loadPresets,
  normalizeName,
  pieceWeightOf,
  recommendedWeightRange,
  setSelectedPresetId,
  updatePreset,
  weightClassOf,
} from "./armyPresetsStore";

/**
 * Экран «Мои армии»: сетка пресетов-колод (до MAX_PRESETS), выбор, переименование,
 * удаление и запуск Builder. Стандартную армию нельзя удалить, а её
 * редактирование создаёт копию.
 */

/** Подписи классов армий берутся из языка интерфейса. */
const CLASS_LABEL_LANG: Record<string, "ru" | "en"> = { ru: "ru", en: "en" };

export interface ArmyPresetsProps {
  /** Текущий выбранный пресет (для бейджа «Выбрана»). */
  selectedPresetId?: string | null;
  /** Выбрать пресет (по умолчанию сохраняет в localStorage и зовёт onBack). */
  onSelect?: (preset: ArmyPreset) => void;
  /** Редактировать пресет: открывает Builder с этой армией. */
  onEdit?: (preset: ArmyPreset) => void;
  /** Создать новую армию: открывает Builder с пустой армией. */
  onCreate?: (preset: ArmyPreset) => void;
  onBack?: () => void;
  side?: Color;
  /** Весовая база для подписи «вес/50» (вес по каталогу не зависит от лимита). */
  weightLimit?: number;
  /**
   * Лимит веса выбранного режима (24/36/50). Включает рекомендации:
   * бейдж «Рекомендуется», сортировку, фильтр и блокировку тяжёлых армий.
   */
  recommendedWeightLimit?: number;
  /**
   * Диапазон рекомендуемого веса для режима: 24 → 1–24, 36 → 25–36,
   * 50 → 37–50. Если не задан, выводится из `recommendedWeightLimit`.
   */
  recommendedWeightRange?: { min: number; max: number };
}

/** Диапазон рекомендуемого веса по лимиту режима (экспорт для App/тестов). */
export function recommendedRangeForLimit(limit: number): { min: number; max: number } {
  return recommendedWeightRange(limit);
}

const weightOf = pieceWeightOf;

export function presetWeight(preset: ArmyPreset): number {
  return preset.pieces.reduce((sum, piece) => sum + weightOf(piece.id), 0);
}

/** Сколько мини-глифов показывать в превью карточки. */
export const PREVIEW_GLYPHS = 6;

/** Первые 6 фигур (тяжёлые — первыми, чтобы превью было узнаваемым). */
export function previewPieces(preset: ArmyPreset): { shown: typeof preset.pieces; extra: number } {
  const sorted = [...preset.pieces].sort((a, b) => weightOf(b.id) - weightOf(a.id));
  return { shown: sorted.slice(0, PREVIEW_GLYPHS), extra: Math.max(0, sorted.length - PREVIEW_GLYPHS) };
}

/** Мини-превью: глифы фигур + «ещё +N». */
export function PresetPreview({ preset, side = "white" }: { preset: ArmyPreset; side?: Color }) {
  const { t } = useI18n();
  const { shown, extra } = previewPieces(preset);
  if (shown.length === 0) {
    return <span className="preset-preview empty">—</span>;
  }
  return (
    <span className="preset-preview" aria-hidden="true">
      {shown.map((piece, index) => (
        <span className="preset-mini" key={`${piece.id}-${piece.position}-${index}`}>
          <Glyph type={piece.id} color={side} detail="board" small />
        </span>
      ))}
      {extra > 0 && <span className="preset-more">{t("army_presets.more", { count: extra })}</span>}
    </span>
  );
}

/** Название, редактируемое по клику (max 20 символов). */
export function EditableName({
  preset,
  onRename,
}: {
  preset: ArmyPreset;
  onRename: (name: string) => void;
}) {
  const { t } = useI18n();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(preset.name);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!editing) setDraft(preset.name);
  }, [preset.name, editing]);

  useEffect(() => {
    if (editing) inputRef.current?.focus();
  }, [editing]);

  const commit = (): void => {
    const next = normalizeName(draft);
    setEditing(false);
    if (next !== preset.name) onRename(next);
    setDraft(next);
  };

  if (editing) {
    return (
      <input
        ref={inputRef}
        className="preset-name-input"
        aria-label={t("army_presets.rename")}
        value={draft}
        maxLength={PRESET_NAME_MAX}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === "Enter") commit();
          if (event.key === "Escape") {
            setDraft(preset.name);
            setEditing(false);
          }
        }}
      />
    );
  }

  return (
    <button
      type="button"
      className="preset-name"
      title={t("army_presets.rename")}
      aria-label={`${t("army_presets.rename")}: ${preset.name}`}
      onClick={() => setEditing(true)}
    >
      {preset.name}
      <span className="preset-pencil" aria-hidden="true">
        ✎
      </span>
    </button>
  );
}

/** Одна карточка пресета: превью, вес, фигуры, статистика и действия. */
export function PresetCard({
  preset,
  selected,
  side = "white",
  weightLimit = 50,
  recommendedWeightLimit,
  recommendedWeightRange: rangeProp,
  onSelect,
  onEdit,
  onDelete,
  onRename,
}: {
  preset: ArmyPreset;
  selected: boolean;
  side?: Color;
  weightLimit?: number;
  /** Лимит режима: пресеты с этим weightLimit помечаются «Рекомендуется». */
  recommendedWeightLimit?: number;
  /** Диапазон рекомендуемого веса режима (иначе выводится из лимита). */
  recommendedWeightRange?: { min: number; max: number };
  onSelect: () => void;
  onEdit: () => void;
  onDelete: () => void;
  onRename: (name: string) => void;
}) {
  const { t, lang } = useI18n();
  const weight = presetWeight(preset);
  const count = preset.pieces.length;
  const piecesLabel =
    count === 1 ? t("army_presets.pieces_one", { count }) : t("army_presets.pieces", { count });
  /*
   * Классификация под режим (только когда экран открыт под лимит):
   * — «Рекомендуется»: фактический вес армии внутри диапазона режима;
   * — «Подходит»: в пределах лимита, но вне рекомендуемого диапазона;
   * — «Слишком тяжёлая»: фактический вес больше лимита режима → блокировка.
   *
   * Доступность зависит ТОЛЬКО от фактического веса состава. `weightLimit`
   * пресета — метаданные «под какой лимит собиралась» и на блокировку не влияет.
   * Сравнение inclusive: армия весом ровно 24 доступна в режиме 24.
   */
  const range = rangeProp ?? (recommendedWeightLimit !== undefined ? recommendedRangeForLimit(recommendedWeightLimit) : null);
  const hasMode = recommendedWeightLimit !== undefined;
  // Перевес: только фактический вес армии больше лимита режима.
  const tooHeavy = hasMode && weight > recommendedWeightLimit;
  // «Рекомендуется»: вес армии попадает в диапазон режима (24 → 1–24, 36 → 25–36, 50 → 37–50).
  const recommended =
    hasMode && !tooHeavy && range !== null && weight >= range.min && weight <= range.max;
  // «Подходит»: в пределах лимита, но вне рекомендуемого диапазона.
  const suitable = hasMode && !recommended && !tooHeavy;
  // Класс — по фактическому весу армии (поле тоже выводится из веса).
  const weightClass = weight > 0 ? weightClassOf(weight) : (preset.weightClass ?? weightClassOf(preset.weightLimit));

  return (
    <article
      className={`preset-card${selected ? " selected" : ""}${preset.isDefault ? " standard" : ""}${
        recommended ? " recommended" : ""
      }${suitable ? " suitable" : ""}${tooHeavy ? " too-heavy" : ""}`}
      data-testid="army-preset-card"
      data-preset-id={preset.id}
      data-recommended={recommended ? "true" : undefined}
      data-suitable={suitable ? "true" : undefined}
      data-too-heavy={tooHeavy ? "true" : undefined}
      data-weight-class={weightClass}
      aria-label={`${preset.name}${preset.isDefault ? ` · ${t("army_presets.standard")}` : ""}`}
    >
      <header className="preset-card-head">
        {/* Стандартная армия — обычный пресет: имя тоже редактируется. */}
        <EditableName preset={preset} onRename={onRename} />
        <span className="preset-badges">
          {recommended && (
            <span className="preset-badge recommended" data-testid="preset-recommended-badge">
              {t("army_presets.recommended")}
            </span>
          )}
          {suitable && (
            <span className="preset-badge suitable" data-testid="preset-suitable-badge">
              {t("army_presets.suitable")}
            </span>
          )}
          <span
            className={`preset-badge weight-class ${weightClass}`}
            data-testid="preset-class-badge"
            data-weight-class={weightClass}
            title={t("army_presets.classBadge", { label: getWeightClassLabel(weightClass, lang) })}
          >
            {getWeightClassLabel(weightClass, lang)}
          </span>
          {preset.isDefault && <span className="preset-badge standard">{t("army_presets.standard")}</span>}
          {selected && <span className="preset-badge selected">{t("army_presets.selectedBadge")}</span>}
        </span>
      </header>

      <PresetPreview preset={preset} side={side} />

      <dl className="preset-meta">
        <div>
          <dt>{t("army_presets.weightLabel")}</dt>
          <dd className={weight > weightLimit ? "over" : undefined}>
            {t("army_presets.weight", { weight, limit: weightLimit })}
          </dd>
        </div>
        <div>
          <dt>◆</dt>
          <dd>{piecesLabel}</dd>
        </div>
        <div>
          <dt>{t("army_presets.buildLimit")}</dt>
          <dd data-testid="preset-weight-limit">{t("army_presets.weight", { weight: preset.weightLimit, limit: 50 })}</dd>
        </div>
        {preset.stats && (
          <div>
            <dt>⚔</dt>
            <dd>{t("army_presets.stats", { wins: preset.stats.wins, losses: preset.stats.losses })}</dd>
          </div>
        )}
      </dl>

      {hasMode && range && (
        <p className="preset-range-note" data-testid="preset-recommended-range">
          {t("army_presets.recommendedRange", { min: range.min, max: range.max })}
        </p>
      )}

      {tooHeavy && (
        <p className="preset-warning" role="alert" data-testid="preset-too-heavy">
          ⚠ {t("army_presets.tooHeavy")}
        </p>
      )}

      <div className="preset-actions">
        <button
          type="button"
          className={`primary preset-select${tooHeavy ? " blocked" : ""}`}
          data-testid="preset-select"
          disabled={tooHeavy}
          title={tooHeavy ? t("army_presets.tooHeavyBlocked") : undefined}
          onClick={onSelect}
        >
          {t("army_presets.select")}
        </button>
        <button type="button" className="text-button preset-edit" onClick={onEdit}>
          {t("army_presets.edit")}
        </button>
        <button
          type="button"
          className="text-button danger preset-delete"
          title={t("army_presets.delete")}
          onClick={onDelete}
        >
          {t("army_presets.delete")}
        </button>
      </div>
    </article>
  );
}

/** Экран целиком: заголовок, счётчик, сетка карточек и «Создать новую». */
export default function ArmyPresets({
  selectedPresetId = null,
  onSelect,
  onEdit,
  onCreate,
  onBack,
  side = "white",
  weightLimit = 50,
  recommendedWeightLimit,
  recommendedWeightRange: rangeProp,
}: ArmyPresetsProps) {
  const { t } = useI18n();
  const [selected, setSelected] = useState<string | null>(selectedPresetId);
  const [confirming, setConfirming] = useState<ArmyPreset | null>(null);
  /** «Показать только подходящие» — фильтр по лимиту режима. */
  const [onlyMatching, setOnlyMatching] = useState(false);
  /** Сообщение о заблокированном выборе слишком тяжёлой армии. */
  const [blockedToast, setBlockedToast] = useState<string | null>(null);

  // Стартовый список — из localStorage (ленивый инициализатор, без setState
  // в рендере: SSR и тесты сразу видят карточки).
  const [presets, setPresets] = useState<ArmyPreset[]>(() => loadPresets());

  const atLimit = presets.length >= MAX_PRESETS;
  const chosenId = selected ?? getDefaultPreset(presets).id;

  const hasMode = recommendedWeightLimit !== undefined;
  /** Рекомендуемый диапазон веса режима (24 → 1–24, 36 → 25–36, 50 → 37–50). */
  const range = rangeProp ?? (hasMode ? recommendedRangeForLimit(recommendedWeightLimit) : null);

  /**
   * Пресет тяжелее лимита режима — выбирать нельзя.
   * Только по фактическому весу: `weightLimit` пресета — метаданные сборки.
   */
  const isTooHeavy = (preset: ArmyPreset): boolean =>
    hasMode && presetWeight(preset) > recommendedWeightLimit;

  /** Вес армии попадает в рекомендуемый диапазон режима. */
  const isRecommended = (preset: ArmyPreset): boolean =>
    hasMode &&
    !isTooHeavy(preset) &&
    range !== null &&
    presetWeight(preset) >= range.min &&
    presetWeight(preset) <= range.max;

  /** Подходит, но не идеален: не тяжелее лимита, но вне рекомендуемого диапазона. */
  const isSuitable = (preset: ArmyPreset): boolean =>
    hasMode && !isRecommended(preset) && !isTooHeavy(preset);

  /**
   * Сортировка: рекомендуемые → подходящие → тяжёлые (disabled).
   * Внутри групп — стабильный порядок исходного списка.
   */
  const rank = (preset: ArmyPreset): number =>
    isTooHeavy(preset) ? 2 : isRecommended(preset) ? 0 : 1;
  const sortedPresets = hasMode
    ? [...presets].sort((a, b) => rank(a) - rank(b))
    : presets;
  // Фильтр «только подходящие»: рекомендуемые + подходящие, без тяжёлых.
  const visiblePresets =
    hasMode && onlyMatching ? sortedPresets.filter((preset) => !isTooHeavy(preset)) : sortedPresets;

  const handleSelect = (preset: ArmyPreset): void => {
    if (isTooHeavy(preset)) {
      setBlockedToast(t("army_presets.tooHeavyBlocked"));
      return;
    }
    setSelected(preset.id);
    setSelectedPresetId(preset.id);
    if (onSelect) onSelect(preset);
    else onBack?.();
  };

  const handleEdit = (preset: ArmyPreset): void => {
    onEdit?.(preset);
  };

  const handleRename = (preset: ArmyPreset, name: string): void => {
    updatePreset(preset.id, { name });
    setPresets((list) => list.map((item) => (item.id === preset.id ? { ...item, name: normalizeName(name) } : item)));
  };

  const handleDelete = (preset: ArmyPreset): void => {
    if (confirming?.id === preset.id) {
      if (deletePreset(preset.id)) {
        // Локальный список — без удалённой армии (включая стандарт).
        const next = presets.filter((item) => item.id !== preset.id);
        setPresets(next);
        if (chosenId === preset.id) setSelected(next[0]?.id ?? null);
      }
      setConfirming(null);
      return;
    }
    setConfirming(preset);
  };

  /** Лимит для новой армии: лимит открытого режима, иначе общий лимит экрана. */
  const createLimit =
    recommendedWeightLimit !== undefined
      ? recommendedWeightLimit
      : weightLimit ?? DEFAULT_WEIGHT_LIMIT;

  const handleCreate = (): void => {
    if (atLimit) return;
    // Черновик для Builder: в список попадёт после «Сохранить как новый».
    onCreate?.({
      id: "",
      name: t("army_presets.create"),
      pieces: [],
      createdAt: Date.now(),
      updatedAt: Date.now(),
      isDefault: false,
      weightLimit: createLimit,
      weightClass: weightClassOf(createLimit),
    });
  };

  return (
    <main className="army-presets page" data-testid="army-presets-screen">
      <div className="screen-bar">
        <button className="text-button" onClick={onBack}>
          {t("common.backMenu")}
        </button>
        <span className="lobby-note small-note">
          {t("army_presets.presetsCount", { count: presets.length, max: MAX_PRESETS })}
        </span>
      </div>

      <div className="intro army-presets-intro">
        <div>
          <div className="eyebrow">
            <span className="tiny-diamond">◆</span> АРСЕНАЛ <span className="slash">/</span> КОЛОДЫ
          </div>
          <h1>
            {t("army_presets.title")}
            <em>.</em>
          </h1>
          <p>{t("army_presets.subtitle", { max: MAX_PRESETS })}</p>
        </div>
        <div className="intro-mark">⛨</div>
      </div>

      <div className="army-presets-toolbar">
        {recommendedWeightLimit !== undefined && (
          <button
            type="button"
            className={`text-button army-presets-filter${onlyMatching ? " active" : ""}`}
            data-testid="army-presets-filter"
            aria-pressed={onlyMatching}
            onClick={() => setOnlyMatching((value) => !value)}
          >
            {onlyMatching ? t("army_presets.showAll") : t("army_presets.onlyMatching")}
          </button>
        )}
        <button
          type="button"
          className="primary army-presets-create"
          data-testid="army-preset-create"
          disabled={atLimit}
          onClick={handleCreate}
        >
          <span aria-hidden="true">＋</span>{" "}
          {atLimit ? t("army_presets.limit_reached", { max: MAX_PRESETS }) : t("army_presets.create")}
        </button>
      </div>

      {presets.length === 0 ? (
        /* Нет ни одной армии: подсказка + кнопка, ведущая в Builder. */
        <div className="army-presets-empty-state" data-testid="army-presets-empty">
          <div className="empty-mark" aria-hidden="true">⛨</div>
          <p className="army-presets-empty">{t("army_presets.empty")}</p>
          <button
            type="button"
            className="primary"
            data-testid="army-presets-empty-create"
            onClick={handleCreate}
          >
            <span aria-hidden="true">＋</span> {t("army_presets.emptyCreate")}
          </button>
        </div>
      ) : (
        <section className="army-presets-grid" aria-label={t("army_presets.title")}>
          {visiblePresets.length === 0 && (
            /* Армии есть, но ни одна не проходит по весу режима. */
            <div className="army-presets-empty-state" data-testid="army-presets-filtered-empty">
              <div className="empty-mark" aria-hidden="true">⚖</div>
              <p className="army-presets-empty">
                {t("army_presets.noMatching")}
                {recommendedWeightLimit !== undefined && (
                  <small className="empty-hint">
                    {t("army_presets.noMatchingHint", { limit: recommendedWeightLimit })}
                  </small>
                )}
              </p>
              <button
                type="button"
                className="primary"
                data-testid="army-presets-filtered-create"
                onClick={handleCreate}
              >
                <span aria-hidden="true">＋</span> {t("army_presets.emptyCreate")}
              </button>
            </div>
          )}
          {visiblePresets.map((preset) => (
            <PresetCard
              key={preset.id}
              preset={preset}
              side={side}
              weightLimit={weightLimit}
              recommendedWeightLimit={recommendedWeightLimit}
              recommendedWeightRange={range ?? undefined}
              selected={preset.id === chosenId}
              onSelect={() => handleSelect(preset)}
              onEdit={() => handleEdit(preset)}
              onDelete={() => handleDelete(preset)}
              onRename={(name) => handleRename(preset, name)}
            />
          ))}
        </section>
      )}

      {blockedToast && (
        <div className="tutorial-flash warn" role="alert" data-testid="preset-blocked-toast">
          {blockedToast}
        </div>
      )}

      {confirming && (
        <div className="overlay" role="alertdialog" aria-modal="true">
          <div className="modal">
            <div className="modal-symbol">⛨</div>
            <div className="eyebrow">{t("army_presets.delete")}</div>
            <h2>{t("army_presets.confirmDelete", { name: confirming.name })}</h2>
            <button
              type="button"
              className="primary danger-confirm"
              onClick={() => {
                handleDelete(confirming);
              }}
            >
              {t("army_presets.confirm")}
            </button>
            <button type="button" className="cancel-turn" onClick={() => setConfirming(null)}>
              {t("army_presets.cancel")}
            </button>
          </div>
        </div>
      )}
    </main>
  );
}

/**
 * Компактный выбор пресета (модалка «Сменить армию» в лобби и быстрый выбор
 * перед игрой). Клик по карточке выбирает пресет и закрывает модалку.
 */
export function PresetPicker({
  presets,
  selectedPresetId,
  side = "white",
  weightLimit = 50,
  recommendedWeightLimit,
  recommendedWeightRange: rangeProp,
  showTooHeavyReason = false,
  title,
  hint,
  locked = false,
  lockedNote,
  onPick,
  onClose,
  onOpenFullList,
  playWithLastLabel,
  onPlayWithLast,
}: {
  presets: ArmyPreset[];
  selectedPresetId?: string | null;
  side?: Color;
  weightLimit?: number;
  /** Лимит режима: подходящие пресеты получают бейдж «Рекомендуется». */
  recommendedWeightLimit?: number;
  /** Диапазон рекомендуемого веса режима (иначе выводится из лимита). */
  recommendedWeightRange?: { min: number; max: number };
  showTooHeavyReason?: boolean;
  title?: string;
  hint?: string;
  locked?: boolean;
  lockedNote?: string;
  onPick: (preset: ArmyPreset) => void;
  onClose: () => void;
  onOpenFullList?: () => void;
  playWithLastLabel?: string;
  onPlayWithLast?: () => void;
}) {
  const { t, lang } = useI18n();
  const range = rangeProp ?? (recommendedWeightLimit !== undefined ? recommendedRangeForLimit(recommendedWeightLimit) : null);
  return (
    <div className="overlay" role="dialog" aria-modal="true" aria-label={title ?? t("army_presets.chooseArmy")}>
      <div className="modal preset-picker-modal">
        <div className="modal-symbol">⛨</div>
        <div className="eyebrow">{t("army_presets.quickTitle")}</div>
        <h2>{title ?? t("army_presets.chooseArmy")}</h2>
        <p>{hint ?? t("army_presets.quickHint")}</p>
        {locked && lockedNote && <div className="lobby-error bar">{lockedNote}</div>}
        <div className="preset-picker-list">
          {presets.length === 0 && (
            <p className="army-presets-empty" data-testid="preset-picker-empty">
              {t("army_presets.empty")}
            </p>
          )}
          {presets.map((preset) => {
            const weight = presetWeight(preset);
            const hasMode = recommendedWeightLimit !== undefined;
            // Только фактический вес: лимит пресета не влияет на доступность.
            const tooHeavy = hasMode && weight > recommendedWeightLimit;
            const recommended =
              hasMode && !tooHeavy && range !== null && weight >= range.min && weight <= range.max;
            const suitable = hasMode && !recommended && !tooHeavy;
            const weightClass = weight > 0 ? weightClassOf(weight) : (preset.weightClass ?? weightClassOf(preset.weightLimit));
            return (
              <button
                key={preset.id}
                type="button"
                className={`preset-picker-card${preset.id === selectedPresetId ? " active" : ""}${
                  recommended ? " recommended" : ""
                }${suitable ? " suitable" : ""}${tooHeavy ? " too-heavy" : ""}`}
                data-testid="preset-picker-card"
                data-preset-id={preset.id}
                data-recommended={recommended ? "true" : undefined}
                data-suitable={suitable ? "true" : undefined}
                data-too-heavy={tooHeavy ? "true" : undefined}
                data-weight-class={weightClass}
                disabled={locked || tooHeavy}
                aria-disabled={showTooHeavyReason ? locked || tooHeavy : undefined}
                title={tooHeavy ? t(showTooHeavyReason ? "builder.hotseatPresetTooHeavy" : "army_presets.tooHeavyBlocked") : undefined}
                onClick={() => onPick(preset)}
              >
                <span className="preset-picker-head">
                  <strong>{preset.name}</strong>
                  <span className="preset-picker-badges">
                    {recommended && (
                      <span className="preset-badge recommended">{t("army_presets.recommended")}</span>
                    )}
                    {suitable && (
                      <span className="preset-badge suitable">{t("army_presets.suitable")}</span>
                    )}
                    <span className={`preset-badge weight-class ${weightClass}`}>
                      {getWeightClassLabel(weightClass, lang)}
                    </span>
                    {preset.isDefault && <span className="preset-badge standard">{t("army_presets.standard")}</span>}
                  </span>
                </span>
                {showTooHeavyReason && tooHeavy && <span className="hotseat-preset-too-heavy" data-testid="hotseat-preset-too-heavy">{t("builder.hotseatPresetTooHeavy")}</span>}
                <PresetPreview preset={preset} side={side} />
                <span className="preset-picker-meta">
                  {t("army_presets.weight", { weight, limit: weightLimit })} ·{" "}
                  {t("army_presets.buildLimit")} {preset.weightLimit} ·{" "}
                  {preset.pieces.length === 1
                    ? t("army_presets.pieces_one", { count: preset.pieces.length })
                    : t("army_presets.pieces", { count: preset.pieces.length })}
                </span>
              </button>
            );
          })}
        </div>
        <div className="preset-picker-actions">
          {onPlayWithLast && (
            <button type="button" className="primary" onClick={onPlayWithLast}>
              {playWithLastLabel ?? t("army_presets.playWithLast")}
            </button>
          )}
          {onOpenFullList && (
            <button type="button" className="text-button" onClick={onOpenFullList}>
              {t("army_presets.change")}
            </button>
          )}
          <button type="button" className="cancel-turn" onClick={onClose}>
            {t("army_presets.cancel")}
          </button>
        </div>
      </div>
    </div>
  );
}
