import { useEffect, useReducer, useRef } from 'react';
import type { Dispatch, MouseEvent as ReactMouseEvent } from 'react';
import {
  ENCYCLOPEDIA_ROLES,
  attackPatternOf,
  defaultCatalog,
  encyclopediaEntries,
  getEntry,
} from '@arsenal/catalog';
import type { EncyclopediaEntry, EncyclopediaRole, PatternOffset } from '@arsenal/catalog';
import { effectiveMovement } from '@arsenal/rules-engine';
import Glyph from './Glyph';
import BookIcon from './CodexIcon';
import { PREVIEW_HALF, buildAbilityPreview, previewPhases } from './abilityPreview';
import type { AbilityPreview } from './abilityPreview';
import { useI18n } from './i18n';
import type { TParams } from './i18n';

export type Translate = (key: string, options?: TParams) => string;

/** Доступность добавления фигуры в армию из Кодекса. */
export type PickAvailability = 'ok' | 'already' | 'limit';
export type RoleFilter = EncyclopediaRole | 'all';

export interface EncyclopediaProps {
  onClose: () => void;
  /** Если передан — в карточке фигуры показывается кнопка «Добавить в армию». */
  onPick?: (figureId: string) => void;
  /** Если передан — сразу открывает карточку этой фигуры (например, клик по доске). */
  initialId?: string;
  /** Ограничения текущей армии: уже добавлена / достигнут лимит / можно добавить. */
  getPickStatus?: (figureId: string) => PickAvailability;
}

export interface CodexState {
  role: RoleFilter;
  query: string;
  selectedId: string | null;
}

export type CodexAction =
  | { type: 'setRole'; role: RoleFilter }
  | { type: 'setQuery'; query: string }
  | { type: 'open'; id: string }
  | { type: 'closeDetail' }
  | { type: 'resetFilters' };

export function initCodexState(initialId?: string): CodexState {
  return {
    role: 'all',
    query: '',
    selectedId: initialId && getEntry(initialId) ? initialId : null,
  };
}

export function codexReducer(state: CodexState, action: CodexAction): CodexState {
  switch (action.type) {
    case 'setRole':
      return { ...state, role: action.role };
    case 'setQuery':
      return { ...state, query: action.query };
    case 'open':
      return getEntry(action.id) ? { ...state, selectedId: action.id } : state;
    case 'closeDetail':
      return { ...state, selectedId: null };
    case 'resetFilters':
      return { ...state, role: 'all', query: '' };
    default:
      return state;
  }
}

/** Фильтрация по роли и регистронезависимому поиску по названию (и эпитету/id). */
export function filterEntries(
  entries: EncyclopediaEntry[],
  role: RoleFilter,
  query: string,
): EncyclopediaEntry[] {
  const q = query.trim().toLowerCase();
  return entries.filter((entry) => {
    if (role !== 'all' && entry.role !== role) return false;
    if (!q) return true;
    return (
      entry.name.toLowerCase().includes(q) ||
      entry.epithet.toLowerCase().includes(q) ||
      entry.id.toLowerCase().includes(q)
    );
  });
}

export interface DiagramCell {
  dx: number;
  dy: number;
  center: boolean;
  move: boolean;
  initial: boolean;
  attack: boolean;
  lit: boolean;
}

const offsetKey = ([dx, dy]: PatternOffset): string => `${dx},${dy}`;

/** Матрица 5×5 сверху вниз: строка 0 = dy +2 (вперёд для Янтаря), центр [0,0]. */
export function buildMovementGrid(entry: EncyclopediaEntry): DiagramCell[] {
  const moves = new Set(entry.movementPattern.map(offsetKey));
  const initials = new Set((entry.initialMovePattern ?? []).map(offsetKey));
  // Отдельный attackPattern остаётся приоритетным (пешка), но иначе атаки
  // совпадают с ходами ТОЛЬКО у фигур, которые вообще берут обычным ходом.
  // Запрет взятия, если он есть у фигуры, учитывается через каталог.
  const attacks = new Set(
    entry.attackPattern ? entry.attackPattern.map(offsetKey) : capturesByMove(entry.id) ? entry.movementPattern.map(offsetKey) : [],
  );
  const cells: DiagramCell[] = [];
  for (let row = 0; row < 5; row++) {
    const dy = 2 - row;
    for (let col = 0; col < 5; col++) {
      const dx = col - 2;
      const center = dx === 0 && dy === 0;
      const key = `${dx},${dy}`;
      const move = !center && moves.has(key);
      const initial = !center && initials.has(key);
      const attack = !center && attacks.has(key);
      cells.push({ dx, dy, center, move, initial, attack, lit: move || initial || attack });
    }
  }
  return cells;
}

/** Нужна ли подсказка о направлении (паттерн несимметричен сверху/снизу). */
export function isDirectional(entry: EncyclopediaEntry): boolean {
  const all = [
    ...entry.movementPattern,
    ...(entry.initialMovePattern ?? []),
    ...attackPatternOf(entry),
  ];
  return all.some(([dx, dy]) => dy !== 0 && !all.some(([ox, oy]) => ox === dx && oy === -dy));
}

export interface EscapeHandlers {
  detailOpen: boolean;
  closeDetail: () => void;
  onClose: () => void;
}

export interface CodexKeyEvent {
  key: string;
  preventDefault: () => void;
  stopPropagation: () => void;
  stopImmediatePropagation?: () => void;
}

/** Escape: сначала закрывает карточку фигуры, затем — сам Кодекс. */
export function handleCodexEscape(
  event: CodexKeyEvent,
  handlers: EscapeHandlers,
): void {
  if (event.key !== 'Escape') return;
  event.preventDefault();
  event.stopPropagation();
  event.stopImmediatePropagation?.();
  if (handlers.detailOpen) handlers.closeDetail();
  else handlers.onClose();
}

/** Блокировка игровых хоткеев (M/U/Enter/Escape) пока открыт Кодекс. */
export function handleCodexKeyDown(
  event: CodexKeyEvent,
  handlers: EscapeHandlers,
): void {
  if (event.key === 'Escape') {
    handleCodexEscape(event, handlers);
    return;
  }
  const key = event.key.toLowerCase();
  if (key === 'm' || key === 'u' || event.key === 'Enter') {
    event.stopPropagation();
    event.stopImmediatePropagation?.();
  }
}

/** Закрытие по клику на подложку (только если клик пришёлся мимо панели). */
export function isBackdropClick(
  event: Pick<ReactMouseEvent, 'target' | 'currentTarget'>,
): boolean {
  return event.target === event.currentTarget;
}

export function pickButtonKey(status: PickAvailability): string {
  if (status === 'already') return 'codex.already_in_army';
  if (status === 'limit') return 'codex.max_reached';
  return 'codex.add_to_army';
}

function pieceWeight(id: string): number {
  return defaultCatalog.pieces.find((p) => p.type === id)?.weight ?? 0;
}

/**
 * Берёт ли фигура обычным ходом (movement.cannotCapture из каталога).
 * У фигур без запрета в мини-сетке показаны и ходы, и взятия.
 */
/** Запись каталога (для фаз и способностей фигуры). */
function catalogPiece(id: string) {
  return defaultCatalog.pieces.find((p) => p.type === id);
}

function capturesByMove(id: string): boolean {
  return defaultCatalog.pieces.find((p) => p.type === id)?.movement.cannotCapture !== true;
}

/** Компактные UI-иконки (глифы самих фигур берутся только из Glyph.tsx). */
function ManaIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M12 2 20 12 12 22 4 12Z" />
    </svg>
  );
}

function CooldownIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
      <circle cx="12" cy="13" r="8" />
      <path d="M12 9v4l3 2M9 2h6" />
    </svg>
  );
}

function BoltIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M13 2 4 14h7l-1 8 9-12h-7Z" />
    </svg>
  );
}

export interface ViewProps extends EncyclopediaProps {
  t: Translate;
  state: CodexState;
  dispatch: Dispatch<CodexAction>;
  entries: EncyclopediaEntry[];
}

/** Чистое представление без хуков: удобно рендерить и тестировать переходы состояния. */
export function EncyclopediaView({
  t,
  state,
  dispatch,
  entries,
  onClose,
  onPick,
  getPickStatus,
}: ViewProps) {
  const visible = filterEntries(entries, state.role, state.query);
  const selected = state.selectedId ? getEntry(state.selectedId) : undefined;

  return (
    <div
      className="codex-overlay"
      data-testid="codex-overlay"
      onClick={(e) => {
        if (isBackdropClick(e)) onClose();
      }}
    >
      <section
        className="codex-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="codex-title"
        aria-hidden={Boolean(selected) || undefined}
        data-testid="codex-panel"
      >
        <div className="codex-sheet-handle" aria-hidden="true" />
        <header className="codex-header">
          <div className="codex-heading">
            <span className="codex-book-mark" aria-hidden="true">
              <BookIcon size={22} />
            </span>
            <div>
              <h2 id="codex-title">{t('codex.title')}</h2>
              <p className="codex-subtitle">{t('codex.subtitle')}</p>
            </div>
          </div>
          <button
            type="button"
            className="codex-close"
            aria-label={t('codex.close')}
            data-testid="codex-close"
            onClick={onClose}
          >
            ×
          </button>
        </header>

        <div className="codex-toolbar">
          <div className="codex-chips" role="group" aria-label={t('codex.title')}>
            <button
              type="button"
              className={`codex-chip${state.role === 'all' ? ' active' : ''}`}
              aria-pressed={state.role === 'all'}
              data-testid="codex-role-all"
              onClick={() => dispatch({ type: 'setRole', role: 'all' })}
            >
              {t('codex.all_roles')}
              <span className="codex-chip-count">{entries.length}</span>
            </button>
            {ENCYCLOPEDIA_ROLES.map((role) => (
              <button
                key={role}
                type="button"
                className={`codex-chip role-${role}${state.role === role ? ' active' : ''}`}
                aria-pressed={state.role === role}
                data-testid={`codex-role-${role}`}
                onClick={() => dispatch({ type: 'setRole', role })}
              >
                <i className="codex-role-dot" aria-hidden="true" />
                {t(`codex.roles.${role}`)}
              </button>
            ))}
          </div>
          <input
            type="search"
            className="codex-search"
            value={state.query}
            aria-label={t('codex.search_label')}
            placeholder={t('codex.search_placeholder')}
            data-testid="codex-search"
            onChange={(e) => dispatch({ type: 'setQuery', query: e.target.value })}
          />
        </div>

        {visible.length > 0 ? (
          <div className="codex-grid" data-testid="codex-grid">
            {visible.map((entry) => {
              const status = onPick && getPickStatus ? getPickStatus(entry.id) : 'ok';
              const inArmy = Boolean(onPick) && status !== 'ok';
              return (
                <button
                  key={entry.id}
                  type="button"
                  className={`codex-card role-${entry.role}${inArmy ? ' in-army' : ''}`}
                  data-testid={`codex-card-${entry.id}`}
                  onClick={() => dispatch({ type: 'open', id: entry.id })}
                >
                  <span className="codex-card-stripe" aria-hidden="true" />
                  <span className="codex-card-top">
                    <Glyph type={entry.id} detail="full" />
                    {entry.phases && entry.phases.length > 0 && (
                      <span className="codex-phase-dots" data-testid={`codex-phase-dots-${entry.id}`}>
                        {entry.phases.map((phase) => (
                          <i key={phase.phase} className={phase.phase === 1 ? 'on' : ''} />
                        ))}
                      </span>
                    )}
                    <span className="codex-weight" title={`${t('codex.weight')} ${pieceWeight(entry.id)}`}>
                      <b>{pieceWeight(entry.id)}</b>
                      <small>{t('codex.weight')}</small>
                    </span>
                  </span>
                  <strong className="codex-card-name">{['commander','rook','bishop','queen'].includes(entry.id) ? t(`piece.${entry.id}`) : entry.name}</strong>
                  <span className="codex-card-epithet">{t(`pieceTagline.${entry.id}`)}</span>
                  <span className="codex-card-foot">
                    <span className={`codex-role-tag role-${entry.role}`}>{t(`codex.roles.${entry.role}`)}</span>
                    {entry.ability ? (
                      <span className="codex-card-stats">
                        <span
                          className="codex-mini-stat mana"
                          title={`${t('codex.mana_cost')}: ${entry.ability.manaCost}`}
                          aria-label={`${t('codex.mana_cost')}: ${entry.ability.manaCost}`}
                        >
                          <ManaIcon /> {entry.ability.manaCost}
                        </span>
                        <span
                          className="codex-mini-stat cd"
                          title={`${t('codex.cooldown')}: ${entry.ability.cooldown}`}
                          aria-label={`${t('codex.cooldown')}: ${entry.ability.cooldown}`}
                        >
                          <CooldownIcon /> {entry.ability.cooldown}
                        </span>
                        {entry.ability.threat && (
                          <span
                            className="codex-mini-stat threat"
                            title={t('codex.threat')}
                            aria-label={t('codex.threat')}
                          >
                            <BoltIcon />
                          </span>
                        )}
                      </span>
                    ) : (
                      <span className="codex-card-stats" />
                    )}
                  </span>
                </button>
              );
            })}
          </div>
        ) : (
          <div className="codex-empty" data-testid="codex-empty">
            <p>{t('codex.no_results')}</p>
            <button
              type="button"
              className="codex-chip"
              onClick={() => dispatch({ type: 'resetFilters' })}
            >
              {t('codex.reset_filters')}
            </button>
          </div>
        )}
      </section>

      {selected && (
        <EntryDetail
          t={t}
          entry={selected}
          onBack={() => dispatch({ type: 'closeDetail' })}
          onPick={onPick}
          pickStatus={onPick && getPickStatus ? getPickStatus(selected.id) : 'ok'}
        />
      )}
    </div>
  );
}

export interface PreviewCell {
  dx: number;
  dy: number;
  center: boolean;
  kind?: 'ability' | 'ally' | 'self';
}

/** Матрица превью (2·PREVIEW_HALF+1)² — та же раскладка, что у сетки движения. */
export function previewCells(preview: AbilityPreview, _id?: string): PreviewCell[] {
  const cells: PreviewCell[] = [];
  // self-способность: маркер стоит на клетке самой фигуры (центр), поэтому
  // клетка с портретом получает ещё и значок «на себя».
  const selfOnCenter = preview.cells.some((cell) => cell.dx === 0 && cell.dy === 0);
  for (let row = 0; row <= PREVIEW_HALF * 2; row++) {
    const dy = PREVIEW_HALF - row;
    for (let col = 0; col <= PREVIEW_HALF * 2; col++) {
      const dx = col - PREVIEW_HALF;
      const center = dx === 0 && dy === 0;
      const match = preview.cells.find((cell) => cell.dx === dx && cell.dy === dy);
      cells.push({ dx, dy, center, kind: center && !selfOnCenter ? undefined : match?.kind });
    }
  }
  return cells;
}

/** Подпись-примечание к превью: что именно делает эта геометрия. */
export function previewNoteKey(preview: AbilityPreview): { key: string; params?: TParams } {
  const { ability } = preview;
  switch (ability.target) {
    case 'enemyOrthogonalExact':
      return { key: 'codex.ability_note_exact' };
    case 'enemyLine':
      return { key: 'codex.ability_note_line' };
    case 'breath':
      return { key: 'codex.ability_note_breath' };
    case 'allyRadius':
      return { key: 'codex.ability_note_ally' };
    case 'enemyRadius':
      return { key: 'codex.ability_note_radius', params: { n: ability.radius ?? 2 } };
    case 'self':
      return { key: 'codex.ability_note_self' };
  }
}

function previewNote(t: Translate, preview: AbilityPreview): string {
  const note = previewNoteKey(preview);
  return t(note.key, note.params);
}

function AbilityDiagram({ t, entry, phase, preview }: { t: Translate; entry: EncyclopediaEntry; phase: number; preview: AbilityPreview }) {
  return (
    <div
      className="codex-ability-preview"
      data-testid={`codex-ability-preview-${entry.id}-${phase}`}
      data-phase={phase}
    >
      {entry.id !== 'egg' && entry.phases && entry.phases.length > 0 && (
        <p className="codex-preview-phase">
          {t('codex.ability_note_phase', {
            n: phase,
            name: entry.phases.find((item) => item.phase === phase)?.name ?? t('codex.ability'),
          })}
          {' · '}
          <strong>{preview.ability.name}</strong>
        </p>
      )}
      <div
        className="codex-diagram codex-ability-diagram"
        data-testid={`codex-ability-diagram-${entry.id}-${phase}`}
        data-grid={`${PREVIEW_HALF * 2 + 1}x${PREVIEW_HALF * 2 + 1}`}
      >
        {previewCells(preview, entry.id).map((cell) => (
          <span
            key={`${cell.dx},${cell.dy}`}
            data-row={PREVIEW_HALF - cell.dy}
            data-col={cell.dx + PREVIEW_HALF}
            className={[
              'codex-grid-cell',
              cell.center ? 'is-center' : '',
              cell.kind === 'ability' ? 'codex-ability-cell' : '',
              cell.kind === 'ally' ? 'codex-ally-cell' : '',
              cell.kind === 'self' ? 'codex-self-cell' : '',
            ]
              .filter(Boolean)
              .join(' ')}
            data-cell={`${cell.dx},${cell.dy}`}
            data-kind={cell.kind ?? undefined}
            aria-hidden="true"
          >
            {cell.center && <Glyph type={entry.id === 'egg' && phase === 3 ? 'dragon' : entry.id} phase={phase} small detail="full" />}
            {!cell.center && cell.kind === 'self' && <i className="codex-self-icon">✧</i>}
          </span>
        ))}
      </div>
      <div className="codex-legend">
        {preview.cells.some((cell) => cell.kind === 'ability') && (
          <span>
            <i className="codex-ability-swatch" /> {t('codex.legend_ability')}
          </span>
        )}
        {preview.cells.some((cell) => cell.kind === 'ally') && (
          <span>
            <i className="codex-ability-swatch ally" /> {t('codex.legend_ally')}
          </span>
        )}
        {preview.cells.some((cell) => cell.kind === 'self') && (
          <span>
            <i className="codex-self-swatch">✧</i> {t('codex.legend_self')}
          </span>
        )}
      </div>
      <p className="codex-preview-note">{previewNote(t, preview)}</p>
    </div>
  );
}


function MovementDiagram({ entry, grid, t, phase = 1, half = 2, testId = 'codex-diagram' }: { entry: EncyclopediaEntry; grid: DiagramCell[]; t: Translate; phase?: number; half?: number; testId?: string }) {
  return <>
  <div className={half === 3 ? "codex-diagram codex-phase-move-diagram" : "codex-diagram"} data-testid={testId} data-grid={half === 3 ? "7x7" : undefined}>
    {grid.map((cell) => {
      const key = `${cell.dx},${cell.dy}`;
      const cls = [
        'codex-grid-cell',
        cell.center ? 'is-center' : '',
        cell.lit ? 'is-lit' : '',
        cell.move ? 'is-move' : '',
        cell.initial ? 'is-initial' : '',
        cell.attack ? 'is-attack' : '',
      ]
        .filter(Boolean)
        .join(' ');
      return (
        <span key={key} className={cls} data-cell={key} aria-hidden="true">
          {cell.center && <Glyph type={entry.id === 'egg' && phase === 3 ? 'dragon' : entry.id} phase={phase} small detail="full" />}
          {!cell.center && cell.attack && <i className="codex-ring" />}
          {!cell.center && cell.move && <i className="codex-dot" />}
          {!cell.center && cell.initial && <i className="codex-dot initial" />}
        </span>
      );
    })}
  </div>
  <div className="codex-legend">
    {grid.some((cell) => cell.move) && (
      <span>
        <i className="codex-dot" /> {t('codex.legend_move')}
      </span>
    )}
    {grid.some((cell) => cell.initial) && (
      <span>
        <i className="codex-dot initial" /> {t('codex.legend_initial')}
      </span>
    )}
    {/* Кольца показываем только если сетка их реально нарисовала:
        при запрете взятия паттерн хода не рисуется как атака. */}
    {grid.some((cell) => cell.attack) && (
      <span>
        <i className="codex-ring" /> {t('codex.legend_attack')}
      </span>
    )}
  </div>
  </>;
}


/** Геометрия фаз яйца берётся из того же каталога и effectiveMovement, что и движок. */
export function eggPhaseMovementGrid(phase: number): DiagramCell[] {
  const movement = effectiveMovement(defaultCatalog, { type: 'egg', phase });
  const cells: DiagramCell[] = [];
  for (let dy = 3; dy >= -3; dy--) for (let dx = -3; dx <= 3; dx++) {
    const center = dx === 0 && dy === 0;
    const distance = Math.max(Math.abs(dx), Math.abs(dy));
    const orthogonal = dx === 0 || dy === 0;
    const diagonal = Math.abs(dx) === Math.abs(dy);
    const move = !center && (movement?.kind === 'verticalOrSide' ? orthogonal && distance === 1 : movement?.kind === 'queenSlide' ? (orthogonal || diagonal) && distance <= (movement.maxDistance ?? 7) : false);
    const attack = move && movement?.cannotCapture !== true;
    cells.push({ dx, dy, center, move, initial: false, attack, lit: move || attack });
  }
  return cells;
}

function EggPhases({ t, entry, previews }: { t: Translate; entry: EncyclopediaEntry; previews: { phase: number; preview: AbilityPreview }[] }) {
  return <section className="codex-block codex-phases-block" aria-label={t('egg.phase')}>
    <ol className="codex-phases" data-testid="codex-phases">
      {entry.phases?.map((phase) => {
        const item = previews.find((p) => p.phase === phase.phase);
        const text = phase.phase === 1 ? entry.ability : phase.phase === 3 ? getEntry('dragon')?.ability : null;
        return <li key={phase.phase} className="codex-phase" data-testid={`codex-phase-${phase.phase}`} data-phase={phase.phase}>
          <h3><span className="codex-phase-badge">{t('egg.phase')} {phase.phase}</span><strong className="codex-phase-name">{phase.name}</strong></h3>
          <div data-testid={`codex-phase-movement-${phase.phase}`}>
            <h4 className="codex-block-title">{t('codex.movement')}</h4>
            <p className="codex-block-text">{t(`codex.egg_move_${phase.phase}`)}</p>
            <MovementDiagram t={t} entry={entry} grid={eggPhaseMovementGrid(phase.phase)} phase={phase.phase} half={3} testId={`codex-movement-diagram-egg-${phase.phase}`} />
          </div>
          {item && <div className="codex-ability-block" data-testid={`codex-phase-ability-${phase.phase}`}>
            <h4 className="codex-block-title">{t('codex.ability')}</h4>
            <div className="codex-ability-head"><strong>{item.preview.ability.name}</strong></div>
            <div className="codex-ability-meta"><span className="codex-mini-stat mana"><ManaIcon /> {t('codex.mana_cost')}: <b>{item.preview.ability.cost}</b></span><span className="codex-mini-stat cd"><CooldownIcon /> {t('codex.cooldown')}: <b>{item.preview.ability.cooldown}</b></span></div>
            <p className="codex-block-text">{text?.description ?? t('codex.egg_transform_description')}</p>
            <p className="codex-range"><span>{t('codex.range')}:</span> {text?.range ?? t('codex.egg_transform_range')}</p>
            <h4 className="codex-block-title">{t('codex.ability_preview')}</h4>
            <AbilityDiagram t={t} entry={entry} phase={phase.phase} preview={item.preview} />
          </div>}
        </li>;
      })}
    </ol>
  </section>;
}

function EntryDetail({
  t,
  entry,
  onBack,
  onPick,
  pickStatus,
}: {
  t: Translate;
  entry: EncyclopediaEntry;
  onBack: () => void;
  onPick?: (figureId: string) => void;
  pickStatus: PickAvailability;
}) {
  const grid = buildMovementGrid(entry);
  const ability = entry.ability;
  /*
   * Превью «Действие способности» строится по фазе: у яйца фаза 1 — «Пробуждение»,
   * фаза 2 — «Превращение», фаза 3 — унаследованное «Дыхание» дракона.
   * Геометрия — из abilityGeometry (см. abilityPreview), не дублируется.
   */
  const previews = previewPhases(catalogPiece(entry.id))
    .map((phase) => ({ phase, preview: buildAbilityPreview(entry.id, phase) }))
    .filter((item): item is { phase: number; preview: AbilityPreview } => item.preview !== null);
  const passive = entry.passive;

  return (
    <div
      className="codex-detail-overlay"
      data-testid="codex-detail-overlay"
      onClick={(e) => {
        if (isBackdropClick(e)) onBack();
      }}
    >
      <article
        className={`codex-detail-panel role-${entry.role}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby="codex-detail-title"
        data-testid="codex-detail"
        data-piece={entry.id}
      >
        <div className="codex-sheet-handle" aria-hidden="true" />
        <header className="codex-detail-header">
          <span className="codex-card-stripe" aria-hidden="true" />
          <div className="codex-detail-glyph">
            <Glyph type={entry.id} detail="full" />
          </div>
          <div className="codex-detail-title">
            <span className={`codex-role-tag role-${entry.role}`}>{t(`codex.roles.${entry.role}`)}</span>
            <h2 id="codex-detail-title">{['commander','rook','bishop','queen'].includes(entry.id) ? t(`piece.${entry.id}`) : entry.name}</h2>
            <p className="codex-card-epithet">{t(`pieceTagline.${entry.id}`)}</p>
          </div>
          <div className="codex-detail-side">
            <span className="codex-weight big" title={`${t('codex.weight')} ${pieceWeight(entry.id)}`}>
              <b>{pieceWeight(entry.id)}</b>
              <small>{t('codex.weight')}</small>
            </span>
            <button
              type="button"
              className="codex-close"
              aria-label={t('codex.close')}
              data-testid="codex-detail-close"
              onClick={onBack}
            >
              ×
            </button>
          </div>
        </header>

        <div className="codex-detail-body">
          {entry.lore && <p className="codex-lore">{entry.lore}</p>}

          {entry.id === 'egg' ? <EggPhases t={t} entry={entry} previews={previews} /> : <>
          <section className="codex-block" aria-label={t('codex.movement')}>
            <h3 className="codex-block-title">{t('codex.movement')}</h3>
            <p className="codex-block-text">{entry.movement}</p>
            <MovementDiagram entry={entry} grid={grid} t={t} />
            {isDirectional(entry) && <p className="codex-orientation">{t('codex.orientation')}</p>}
          </section>

          {ability && (
            <section className="codex-block codex-ability-block" aria-label={t('codex.ability')}>
              <h3 className="codex-block-title">{t('codex.ability')}</h3>
              <div className="codex-ability-head">
                <strong>{ability.name}</strong>
                {ability.threat && (
                  <span className="codex-threat-badge" data-testid="codex-threat" title={t('codex.threat')}>
                    <BoltIcon /> {t('codex.threat')}
                  </span>
                )}
              </div>
              <div className="codex-ability-meta">
                <span className="codex-mini-stat mana">
                  <ManaIcon /> {t('codex.mana_cost')}: <b>{ability.manaCost}</b>
                </span>
                <span className="codex-mini-stat cd">
                  <CooldownIcon /> {t('codex.cooldown')}: <b>{ability.cooldown}</b>
                </span>
              </div>
              <p className="codex-block-text">{ability.description}</p>
              <p className="codex-range">
                <span>{t('codex.range')}:</span> {ability.range}
              </p>
            </section>
          )}

          {previews.length > 0 && (
            <section className="codex-block codex-ability-preview-block" aria-label={t('codex.ability_preview')}>
              <h3 className="codex-block-title">{t('codex.ability_preview')}</h3>
              {previews.map(({ phase, preview }) => <AbilityDiagram key={phase} t={t} entry={entry} phase={phase} preview={preview} />)}
            </section>
          )}

          </>}

          {passive && (
            <section className="codex-block" aria-label={t('codex.passive')}>
              <h3 className="codex-block-title">{t('codex.passive')}</h3>
              <strong className="codex-sub-name">{passive.name}</strong>
              <p className="codex-block-text">{passive.description}</p>
            </section>
          )}

          {entry.id !== 'egg' && entry.phases && entry.phases.length > 0 && (
            <section className="codex-block codex-phases-block" aria-label={t('egg.phase')}>
              <h3 className="codex-block-title">{t('egg.phase')}</h3>
              <ol className="codex-phases" data-testid="codex-phases">
                {entry.phases.map((phase) => (
                  <li
                    key={phase.phase}
                    className="codex-phase"
                    data-testid={`codex-phase-${phase.phase}`}
                    data-phase={phase.phase}
                  >
                    <span className="codex-phase-badge">{t('egg.phase')} {phase.phase}</span>
                    <strong className="codex-phase-name">{phase.name}</strong>
                    <p className="codex-block-text">{phase.movement}</p>
                  </li>
                ))}
              </ol>
            </section>
          )}

          <section className="codex-block" aria-label={t('codex.tips')}>
            <h3 className="codex-block-title">{t('codex.tips')}</h3>
            <ul className="codex-tips">
              {entry.tips.map((tip) => (
                <li key={tip}>{tip}</li>
              ))}
            </ul>
          </section>
        </div>

        <footer className="codex-detail-footer">
          <button type="button" className="codex-back" data-testid="codex-back" onClick={onBack}>
            ← {t('codex.back')}
          </button>
          {onPick && (
            <button
              type="button"
              className="primary codex-add"
              data-testid="codex-add"
              disabled={pickStatus !== 'ok'}
              onClick={() => onPick(entry.id)}
            >
              {t(pickButtonKey(pickStatus))}
            </button>
          )}
        </footer>
      </article>
    </div>
  );
}

/** Экран/модалка «Кодекс». Подключается лениво через CodexDialog (React.lazy + Suspense). */
export default function Encyclopedia(props: EncyclopediaProps) {
  const { t } = useI18n();
  const [state, dispatch] = useReducer(codexReducer, props.initialId, initCodexState);
  const { onClose, initialId } = props;
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const detailOpen = state.selectedId !== null;

  useEffect(() => {
    if (initialId && getEntry(initialId)) dispatch({ type: 'open', id: initialId });
  }, [initialId]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onKeyDown = (event: KeyboardEvent) => {
      handleCodexKeyDown(event, {
        detailOpen,
        closeDetail: () => dispatch({ type: 'closeDetail' }),
        onClose: () => closeRef.current(),
      });
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [detailOpen]);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previous;
    };
  }, []);

  return (
    <EncyclopediaView
      {...props}
      t={t}
      state={state}
      dispatch={dispatch}
      entries={encyclopediaEntries}
    />
  );
}
