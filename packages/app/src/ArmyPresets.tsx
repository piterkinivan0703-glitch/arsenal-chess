import { useEffect, useRef, useState } from "react";
import { defaultCatalog } from "@arsenal/catalog";
import type { Color } from "@arsenal/rules-engine";
import Glyph from "./Glyph";
import { useI18n } from "./i18n";
import {
  MAX_PRESETS,
  PRESET_NAME_MAX,
  type ArmyPreset,
  deletePreset,
  getDefaultPreset,
  loadPresets,
  normalizeName,
  setSelectedPresetId,
  updatePreset,
} from "./armyPresetsStore";

/**
 * Экран «Мои армии»: сетка пресетов-колод (до 10), выбор, переименование,
 * удаление и запуск Builder. Стандартную армию нельзя удалить, а её
 * редактирование создаёт копию.
 */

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
  /** Весовая база для подписи «26/50» (вес по каталогу не зависит от лимита). */
  weightLimit?: number;
}

const weightOf = (type: string): number =>
  defaultCatalog.pieces.find((piece) => piece.type === type)?.weight ?? 0;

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
  onSelect,
  onEdit,
  onDelete,
  onRename,
}: {
  preset: ArmyPreset;
  selected: boolean;
  side?: Color;
  weightLimit?: number;
  onSelect: () => void;
  onEdit: () => void;
  onDelete: () => void;
  onRename: (name: string) => void;
}) {
  const { t } = useI18n();
  const weight = presetWeight(preset);
  const count = preset.pieces.length;
  const piecesLabel =
    count === 1 ? t("army_presets.pieces_one", { count }) : t("army_presets.pieces", { count });

  return (
    <article
      className={`preset-card${selected ? " selected" : ""}${preset.isDefault ? " standard" : ""}`}
      data-testid="army-preset-card"
      data-preset-id={preset.id}
      aria-label={`${preset.name}${preset.isDefault ? ` · ${t("army_presets.standard")}` : ""}`}
    >
      <header className="preset-card-head">
        {preset.isDefault ? (
          <span className="preset-name static">{preset.name}</span>
        ) : (
          <EditableName preset={preset} onRename={onRename} />
        )}
        <span className="preset-badges">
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
        {preset.stats && (
          <div>
            <dt>⚔</dt>
            <dd>{t("army_presets.stats", { wins: preset.stats.wins, losses: preset.stats.losses })}</dd>
          </div>
        )}
      </dl>

      <div className="preset-actions">
        <button type="button" className="primary preset-select" onClick={onSelect}>
          {t("army_presets.select")}
        </button>
        <button type="button" className="text-button preset-edit" onClick={onEdit}>
          {t("army_presets.edit")}
        </button>
        <button
          type="button"
          className="text-button danger preset-delete"
          disabled={preset.isDefault}
          title={preset.isDefault ? t("army_presets.standard") : t("army_presets.delete")}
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
}: ArmyPresetsProps) {
  const { t } = useI18n();
  const [selected, setSelected] = useState<string | null>(selectedPresetId);
  const [confirming, setConfirming] = useState<ArmyPreset | null>(null);

  // Стартовый список — из localStorage (ленивый инициализатор, без setState
  // в рендере: SSR и тесты сразу видят карточки).
  const [presets, setPresets] = useState<ArmyPreset[]>(() => loadPresets());

  const atLimit = presets.length >= MAX_PRESETS;
  const chosenId = selected ?? getDefaultPreset(presets).id;

  const handleSelect = (preset: ArmyPreset): void => {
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
    if (preset.isDefault) return;
    if (confirming?.id === preset.id) {
      if (deletePreset(preset.id)) {
        const next = presets.filter((item) => item.id !== preset.id);
        setPresets(next);
        if (chosenId === preset.id) setSelected(getDefaultPreset(next).id);
      }
      setConfirming(null);
      return;
    }
    setConfirming(preset);
  };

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
        <p className="army-presets-empty">{t("army_presets.empty")}</p>
      ) : (
        <section className="army-presets-grid" aria-label={t("army_presets.title")}>
          {presets.map((preset) => (
            <PresetCard
              key={preset.id}
              preset={preset}
              side={side}
              weightLimit={weightLimit}
              selected={preset.id === chosenId}
              onSelect={() => handleSelect(preset)}
              onEdit={() => handleEdit(preset)}
              onDelete={() => handleDelete(preset)}
              onRename={(name) => handleRename(preset, name)}
            />
          ))}
        </section>
      )}

      {confirming && !confirming.isDefault && (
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
  const { t } = useI18n();
  return (
    <div className="overlay" role="dialog" aria-modal="true" aria-label={title ?? t("army_presets.chooseArmy")}>
      <div className="modal preset-picker-modal">
        <div className="modal-symbol">⛨</div>
        <div className="eyebrow">{t("army_presets.quickTitle")}</div>
        <h2>{title ?? t("army_presets.chooseArmy")}</h2>
        <p>{hint ?? t("army_presets.quickHint")}</p>
        {locked && lockedNote && <div className="lobby-error bar">{lockedNote}</div>}
        <div className="preset-picker-list">
          {presets.map((preset) => {
            const weight = presetWeight(preset);
            return (
              <button
                key={preset.id}
                type="button"
                className={`preset-picker-card${preset.id === selectedPresetId ? " active" : ""}`}
                data-testid="preset-picker-card"
                data-preset-id={preset.id}
                disabled={locked}
                onClick={() => onPick(preset)}
              >
                <span className="preset-picker-head">
                  <strong>{preset.name}</strong>
                  {preset.isDefault && <span className="preset-badge standard">{t("army_presets.standard")}</span>}
                </span>
                <PresetPreview preset={preset} side={side} />
                <span className="preset-picker-meta">
                  {t("army_presets.weight", { weight, limit: weightLimit })} ·{" "}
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
