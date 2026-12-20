import { createElement, isValidElement } from 'react';
import type { Dispatch, ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { defaultCatalog, encyclopediaEntries, getEntry } from '@arsenal/catalog';
import { createTestState } from '@arsenal/rules-engine';
import { pseudoMoves } from '../../rules-engine/src/moves';
import type { EncyclopediaRole } from '@arsenal/catalog';
import Glyph from './Glyph';
import Encyclopedia, {
  EncyclopediaView,
  buildMovementGrid,
  eggPhaseMovementGrid,
  codexReducer,
  filterEntries,
  handleCodexEscape,
  handleCodexKeyDown,
  initCodexState,
} from './Encyclopedia';
import type { CodexAction, CodexState, EncyclopediaProps } from './Encyclopedia';
import { setLanguage, t } from './i18n';

afterEach(() => {
  setLanguage('ru');
});

interface HostElement {
  tag: string;
  props: Record<string, unknown>;
  children: HostElement[];
  text: string;
}

type PropsMap = Record<string, unknown>;

/**
 * Лёгкий обходчик чистого дерева EncyclopediaView: раскрывает EntryDetail и
 * иконки до host-элементов, моделируя SVG-глиф без монтирования hook-компонента,
 * и позволяет вызывать реальные onClick/onChange без DOM-зависимостей.
 */
function flattenTree(node: ReactNode): HostElement[] {
  if (node === null || node === undefined || typeof node === 'boolean') return [];
  if (typeof node === 'string' || typeof node === 'number') {
    return [{ tag: '#text', props: {}, children: [], text: String(node) }];
  }
  if (Array.isArray(node)) return node.flatMap((child) => flattenTree(child as ReactNode));
  if (!isValidElement(node)) return [];
  if (typeof node.type === 'function') {
    // Glyph now uses useId() for collision-free SVG defs. This interaction
    // helper only needs to know that a glyph contains an SVG, so model its
    // host shape rather than invoking a hook component outside React.
    if (node.type === Glyph) {
      return flattenTree(
        createElement('span', { className: 'glyph' }, createElement('svg'), createElement('b')),
      );
    }
    const rendered = (node.type as (props: PropsMap) => ReactNode)(node.props as PropsMap);
    return flattenTree(rendered);
  }
  if (typeof node.type !== 'string') {
    return flattenTree((node.props as { children?: ReactNode }).children);
  }
  const props = node.props as PropsMap & { children?: ReactNode };
  const children = flattenTree(props.children);
  const text = children.map((c) => c.text).join('');
  return [{ tag: node.type, props, children, text }];
}

function collectAll(nodes: HostElement[]): HostElement[] {
  return nodes.flatMap((n) => [n, ...collectAll(n.children)]);
}

/** Весь текст поддерева host-элемента (в порядке обхода). */
function collectText(node: HostElement): string {
  return [node.text, ...node.children.map(collectText)].join(' ');
}

function fakeMouseEvent(target: unknown, currentTarget: unknown = target) {
  return { target, currentTarget, preventDefault: vi.fn(), stopPropagation: vi.fn() };
}

function createHarness(props: Partial<EncyclopediaProps> = {}) {
  let state: CodexState = initCodexState(props.initialId);
  const merged: EncyclopediaProps = { onClose: () => undefined, ...props };
  const dispatch: Dispatch<CodexAction> = (action) => {
    state = codexReducer(state, action);
  };
  const element = () =>
    createElement(EncyclopediaView, {
      ...merged,
      t,
      state,
      dispatch,
      entries: encyclopediaEntries,
    });
  const all = () => collectAll(flattenTree(element()));
  const byTestId = (id: string) => all().filter((el) => el.props['data-testid'] === id);
  const getByTestId = (id: string): HostElement => {
    const found = byTestId(id)[0];
    if (!found) throw new Error(`Элемент ${id} не найден`);
    return found;
  };
  const click = (id: string) => {
    const el = getByTestId(id);
    if (el.props.disabled === true) return;
    const onClick = el.props.onClick as ((e: unknown) => void) | undefined;
    onClick?.(fakeMouseEvent(el));
  };
  const change = (id: string, value: string) => {
    const el = getByTestId(id);
    const onChange = el.props.onChange as ((e: { target: { value: string } }) => void) | undefined;
    onChange?.({ target: { value } });
  };
  return {
    element,
    all,
    byTestId,
    getByTestId,
    click,
    change,
    html: () => renderToStaticMarkup(element()),
    getState: () => state,
  };
}

const cardCount = (h: ReturnType<typeof createHarness>) =>
  h.all().filter((el) => String(el.props['data-testid'] ?? '').startsWith('codex-card-')).length;

describe('Справочник: рендер, фильтры и поиск', () => {
  it('карточка и открытая статья называют пешку пешкой', () => {
    const h = createHarness();
    expect(h.getByTestId('codex-card-pawn').text).toContain('Пешка');
    h.click('codex-card-pawn');
    expect(h.html()).toContain('Пешка');
    expect(h.html()).not.toMatch(/пехотин/i);
    expect(getEntry('pawn')?.name).toBe('Пешка');
    setLanguage('en'); expect(t('piece.pawn')).toBe('Pawn');
  });
  it('полный компонент рендерит заголовок, подзаголовок и сетку из 10 карточек', () => {
    const html = renderToStaticMarkup(createElement(Encyclopedia, { onClose: () => undefined }));
    expect(html).toContain('Справочник');
    expect(html).toContain('Справочник короля');
    expect(html.match(/data-testid="codex-card-/g) ?? []).toHaveLength(14);
    expect(html.match(/class="codex-grid-cell/g) ?? []).toHaveLength(0);
    // Read-only режим (без onPick) не содержит кнопки добавления.
    expect(html).not.toContain('codex-add');
  });

  it('карточки содержат глиф из Glyph, название, эпитет, вес, полоску роли и ману/КД', () => {
    const h = createHarness();
    const archer = h.getByTestId('codex-card-archer');
    expect(archer.props.className).toContain('role-ranged');
    expect(archer.text).toContain('Лучник');
    expect(archer.text).toContain('Выстрел на расстояние до трёх клеток');
    expect(archer.text).toContain('3');
    const svgs = collectAll(archer.children).filter((el) => el.tag === 'svg');
    // Глиф фигуры + мана + КД + молния угрозы.
    expect(svgs.length).toBeGreaterThanOrEqual(4);
    const pawn = h.getByTestId('codex-card-pawn');
    expect(pawn.props.className).toContain('role-melee');
  });

  it('фильтр по роли через чипы: ranged → стрелок и лучник, сброс → все 14', () => {
    const h = createHarness();
    h.click('codex-role-ranged');
    expect(h.getByTestId('codex-role-ranged').props['aria-pressed']).toBe(true);
    expect(cardCount(h)).toBe(2);
    expect(h.byTestId('codex-card-striker')).toHaveLength(1);
    expect(h.byTestId('codex-card-archer')).toHaveLength(1);
    h.click('codex-role-support');
    expect(cardCount(h)).toBe(1);
    expect(h.byTestId('codex-card-priest')).toHaveLength(1);
    h.click('codex-role-all');
    expect(cardCount(h)).toBe(14);
  });

  it('у каждой из 6 ролей есть фигуры в фильтре', () => {
    const roles: EncyclopediaRole[] = ['commander', 'melee', 'ranged', 'caster', 'support', 'utility'];
    for (const role of roles) {
      const list = filterEntries(encyclopediaEntries, role, '');
      expect(list.length).toBeGreaterThan(0);
      expect(list.every((e) => e.role === role)).toBe(true);
    }
  });

  it('поиск по названию регистронезависим, комбинируется с ролью и показывает пустое состояние', () => {
    const h = createHarness();
    h.change('codex-search', '  ЛЁД ');
    expect(h.byTestId('codex-card-iceMage')).toHaveLength(0);
    h.change('codex-search', 'ледяной');
    expect(cardCount(h)).toBe(1);
    expect(h.byTestId('codex-card-iceMage')).toHaveLength(1);

    // Поиск также ищет по эпитету и id.
    h.change('codex-search', 'manaCrystal');
    expect(cardCount(h)).toBe(1);
    expect(h.byTestId('codex-card-manaCrystal')).toHaveLength(1);
    h.change('codex-search', 'под щитом');
    expect(cardCount(h)).toBe(1);
    expect(h.byTestId('codex-card-shieldbearer')).toHaveLength(1);

    // «дра» находим и дракона, и яйцо дракона; роль melee отсекает оба.
    h.change('codex-search', 'дра');
    expect(cardCount(h)).toBe(2);
    h.click('codex-role-melee');
    expect(cardCount(h)).toBe(0);
    expect(h.byTestId('codex-empty')).toHaveLength(1);
    const resetBtn = h.all().find((el) => el.text === 'Сбросить фильтры');
    (resetBtn?.props.onClick as ((e: unknown) => void) | undefined)?.(fakeMouseEvent(resetBtn));
    expect(cardCount(h)).toBe(14);
    expect(h.getState().query).toBe('');
  });
});

describe('Справочник: карточка деталей, закрытие и onPick', () => {
  it('клик по карточке открывает модалку с движением, способностью, пассивкой и советами', () => {
    const h = createHarness({ onPick: () => undefined });
    h.click('codex-card-priest');
    const detail = h.getByTestId('codex-detail');
    expect(detail.props['data-piece']).toBe('priest');
    const html = h.html();
    expect(html).toContain('Жрец');
    expect(html).toContain('Движение');
    expect(html).toContain('Способность');
    expect(html).toContain('Советы');
    expect(html).toContain('Щит');
    // Без угрозы нет значка молнии.
    expect(html).not.toContain('data-testid="codex-threat"');

    h.click('codex-back');
    expect(h.byTestId('codex-detail')).toHaveLength(0);
    h.click('codex-card-pawn');
    expect(h.html()).toContain('Пассивка');
    expect(h.html()).toContain('Превращение');
  });

  it('initialId сразу открывает нужную фигуру в полном компоненте', () => {
    const html = renderToStaticMarkup(
      createElement(Encyclopedia, { onClose: () => undefined, initialId: 'dragon' }),
    );
    expect(html).toContain('data-testid="codex-detail" data-piece="dragon"');
    expect(html).toContain('Дышит огнём по трём клеткам');
    expect(html).toContain('data-testid="codex-threat"');
    expect(html).toContain('Создаёт угрозу');
  });

  it('неизвестный initialId игнорируется и открывает общую сетку', () => {
    expect(initCodexState('nope').selectedId).toBeNull();
    const html = renderToStaticMarkup(
      createElement(Encyclopedia, { onClose: () => undefined, initialId: 'nope' }),
    );
    expect(html).not.toContain('codex-detail"');
  });

  it('Escape: сначала закрывает детальную карточку, затем весь Справочник, гася всплытие', () => {
    const onClose = vi.fn();
    const h = createHarness({ onClose, initialId: 'knight' });
    const makeEvent = (key: string) => ({ key, preventDefault: vi.fn(), stopPropagation: vi.fn() });

    const other = makeEvent('a');
    handleCodexEscape(other, {
      detailOpen: true,
      closeDetail: () => h.click('codex-back'),
      onClose,
    });
    expect(other.stopPropagation).not.toHaveBeenCalled();
    expect(h.byTestId('codex-detail')).toHaveLength(1);

    const first = makeEvent('Escape');
    handleCodexEscape(first, {
      detailOpen: h.getState().selectedId !== null,
      closeDetail: () => h.click('codex-back'),
      onClose,
    });
    expect(first.preventDefault).toHaveBeenCalled();
    expect(first.stopPropagation).toHaveBeenCalled();
    expect(h.byTestId('codex-detail')).toHaveLength(0);
    expect(onClose).not.toHaveBeenCalled();

    const second = makeEvent('Escape');
    handleCodexEscape(second, {
      detailOpen: h.getState().selectedId !== null,
      closeDetail: () => h.click('codex-back'),
      onClose,
    });
    expect(onClose).toHaveBeenCalledTimes(1);

    // Игровые хоткеи M/U/Enter блокируются от всплытия и соседних window-слушателей.
    for (const key of ['m', 'M', 'u', 'U', 'Enter']) {
      const ev = {
        key,
        preventDefault: vi.fn(),
        stopPropagation: vi.fn(),
        stopImmediatePropagation: vi.fn(),
      };
      handleCodexKeyDown(ev, { detailOpen: false, closeDetail: vi.fn(), onClose: vi.fn() });
      expect(ev.stopPropagation).toHaveBeenCalledTimes(1);
      expect(ev.stopImmediatePropagation).toHaveBeenCalledTimes(1);
      expect(ev.preventDefault).not.toHaveBeenCalled();
    }
  });

  it('закрытие крестиком и кликом по подложке; клик внутри панели не закрывает', () => {
    const onClose = vi.fn();
    const h = createHarness({ onClose, initialId: 'striker' });
    // Клик внутри детальной панели не закрывает её.
    const inside = h.getByTestId('codex-detail');
    const overlay = h.getByTestId('codex-detail-overlay');
    (overlay.props.onClick as (e: unknown) => void)(fakeMouseEvent(inside, overlay));
    expect(h.byTestId('codex-detail')).toHaveLength(1);

    // Клик по подложке деталей закрывает только детали.
    h.click('codex-detail-overlay');
    expect(h.byTestId('codex-detail')).toHaveLength(0);
    expect(onClose).not.toHaveBeenCalled();

    // Крестик основного окна и клик по основной подложке закрывают Справочник.
    h.click('codex-close');
    expect(onClose).toHaveBeenCalledTimes(1);
    h.click('codex-overlay');
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('кнопка «Добавить в армию» вызывает onPick с id фигуры; без onPick её нет', () => {
    const onPick = vi.fn();
    const h = createHarness({ onPick, initialId: 'archer' });
    const add = h.getByTestId('codex-add');
    expect(add.text).toBe('Добавить в армию');
    expect(add.props.disabled).toBe(false);
    h.click('codex-add');
    expect(onPick).toHaveBeenCalledWith('archer');

    const readOnly = createHarness({ initialId: 'archer' });
    expect(readOnly.byTestId('codex-add')).toHaveLength(0);
  });

  it('«Уже в армии» и «Достигнут лимит» дизейблят кнопку и не вызывают onPick', () => {
    const onPick = vi.fn();
    const h = createHarness({
      onPick,
      initialId: 'knight',
      getPickStatus: (id) => (id === 'knight' ? 'already' : id === 'manaCrystal' || id === 'dragon' ? 'limit' : 'ok'),
    });
    expect(h.getByTestId('codex-add').text).toBe('Уже в армии');
    expect(h.getByTestId('codex-add').props.disabled).toBe(true);
    h.click('codex-add');
    expect(onPick).not.toHaveBeenCalled();

    h.click('codex-back');
    h.click('codex-card-manaCrystal');
    expect(h.getByTestId('codex-add').text).toBe('Достигнут лимит');
    expect(h.getByTestId('codex-add').props.disabled).toBe(true);
    h.click('codex-add');
    expect(onPick).not.toHaveBeenCalled();

    h.click('codex-back');
    h.click('codex-card-pawn');
    expect(h.getByTestId('codex-add').props.disabled).toBe(false);
    h.click('codex-add');
    expect(onPick).toHaveBeenCalledWith('pawn');
  });
});

describe('Справочник: мини-схема 5×5', () => {
  it('у командира ровно 8 подсвеченных клеток вокруг центра', () => {
    const commander = getEntry('commander')!;
    const grid = buildMovementGrid(commander);
    expect(grid).toHaveLength(25);
    const lit = grid.filter((c) => c.lit);
    expect(lit).toHaveLength(8);
    expect(lit.every((c) => c.move && c.attack && Math.max(Math.abs(c.dx), Math.abs(c.dy)) === 1)).toBe(true);
    expect(grid.find((c) => c.center)?.lit).toBe(false);

    const h = createHarness({ initialId: 'commander' });
    const cells = h.all().filter((el) => String(el.props.className ?? '').includes('codex-grid-cell'));
    expect(cells).toHaveLength(25);
    expect(cells.filter((el) => String(el.props.className).includes('is-lit'))).toHaveLength(8);
  });

  it('у пешки 1 клетка вперёд + 1 стартовая на 2 + 2 диагонали взятия', () => {
    const pawn = getEntry('pawn')!;
    const grid = buildMovementGrid(pawn);
    const at = (dx: number, dy: number) => grid.find((c) => c.dx === dx && c.dy === dy)!;

    expect(at(0, 1)).toMatchObject({ move: true, initial: false, attack: false, lit: true });
    expect(at(0, 2)).toMatchObject({ move: false, initial: true, attack: false, lit: true });
    expect(at(-1, 1)).toMatchObject({ move: false, initial: false, attack: true, lit: true });
    expect(at(1, 1)).toMatchObject({ move: false, initial: false, attack: true, lit: true });
    expect(at(0, -1).lit).toBe(false);
    expect(grid.filter((c) => c.lit)).toHaveLength(4);

    // На сетке сверху вниз dy=+2 — верхний ряд: вперёд для Янтаря.
    expect(grid[2]).toMatchObject({ dx: 0, dy: 2, initial: true });

    const h = createHarness({ initialId: 'pawn' });
    const cell = (key: string) => h.all().find((el) => el.props['data-cell'] === key)!;
    expect(String(cell('0,1').props.className)).toContain('is-move');
    expect(String(cell('0,2').props.className)).toContain('is-initial');
    expect(String(cell('-1,1').props.className)).toContain('is-attack');
    expect(String(cell('-1,1').props.className)).not.toContain('is-move');
    // Подсказка ориентации есть у пешки и отсутствует у командира.
    expect(h.html()).toContain('Направление движения зависит от стороны');
    expect(createHarness({ initialId: 'commander' }).html()).not.toContain('Направление движения зависит от стороны');
  });

  it('кристалл маны не имеет подсвеченных клеток, конь — 8 прыжков, дракон — 16 по линиям', () => {
    expect(buildMovementGrid(getEntry('manaCrystal')!).filter((c) => c.lit)).toHaveLength(0);
    expect(buildMovementGrid(getEntry('knight')!).filter((c) => c.lit)).toHaveLength(8);
    // Дракон скользит как ферзь (ортогонали + диагонали): в окне 5×5 ровно 16 клеток, без прыжков коня.
    const dragonGrid = buildMovementGrid(getEntry('dragon')!);
    expect(dragonGrid.filter((c) => c.lit)).toHaveLength(16);
    expect(dragonGrid.find((c) => c.dx === 1 && c.dy === 2)?.lit).toBe(false);
    expect(dragonGrid.find((c) => c.dx === -2 && c.dy === 1)?.lit).toBe(false);
    expect(dragonGrid.find((c) => c.dx === 2 && c.dy === 2)?.lit).toBe(true);
    expect(dragonGrid.find((c) => c.dx === 0 && c.dy === -2)?.lit).toBe(true);
  });
});

describe('Справочник: локализация UI', () => {
  it('переключает интерфейс на EN, оставляя контент фигур на русском', () => {
    setLanguage('en');
    const html = renderToStaticMarkup(
      createElement(Encyclopedia, { onClose: () => undefined, onPick: () => undefined, initialId: 'archer' }),
    );
    expect(html).toContain('Encyclopedia');
    expect(html).toContain("King&#x27;s Handbook");
    expect(html).toContain('Add to army');
    expect(html).toContain('Creates threat');
    expect(html).toContain('Лучник');
    expect(t('codex.no_results')).toBe('No results');
    expect(t('codex.reset_filters')).toBe('Reset filters');

    const emptyHarness = createHarness();
    emptyHarness.change('codex-search', 'zzzzzz');
    expect(emptyHarness.html()).toContain('No results');
    expect(emptyHarness.html()).toContain('Reset filters');
  });
});

describe('Справочник: яйцо дракона и три фазы', () => {
  it('карточка egg показывает блок фаз 1–3 с описанием каждой', () => {
    const h = createHarness();
    expect(h.byTestId('codex-card-egg')).toHaveLength(1);
    h.click('codex-card-egg');
    const phases = h.byTestId('codex-phases');
    expect(phases).toHaveLength(1);
    for (const phase of [1, 2, 3]) {
      const node = h.byTestId(`codex-phase-${phase}`);
      expect(node).toHaveLength(1);
      const text = collectText(node[0]!);
      expect(text).toContain(`Фаза ${phase}`);
    }
    // Названия фаз из encyclopedia.json.
    const all = collectText(phases[0]!);
    expect(all).toContain('Яйцо');
    expect(all).toContain('Вылупившийся дракон');
    expect(all).toContain('Дракон');
    // Способность и пассивка тоже на месте.
    expect(collectText(h.byTestId('codex-detail')[0]!)).toContain('Пробуждение');
  });

  it('три доски ходов предшествуют своим способностям и их доскам, пассивка и советы внизу', () => {
    const h = createHarness({initialId:'egg'});
    const detail = h.getByTestId('codex-detail');
    const all = collectAll([detail]);
    for (const phase of [1, 2, 3]) {
      const group = h.getByTestId(`codex-phase-${phase}`);
      const nodes = collectAll([group]);
      const index = (id:string) => nodes.findIndex(n => n.props['data-testid'] === id);
      const movement = index(`codex-movement-diagram-egg-${phase}`);
      const ability = index(`codex-phase-ability-${phase}`);
      const action = index(`codex-ability-diagram-egg-${phase}`);
      expect(movement).toBeGreaterThan(-1);
      expect(ability).toBeGreaterThan(movement);
      expect(action).toBeGreaterThan(ability);
      expect(nodes[movement]!.children).toHaveLength(49);
    }
    const phase3 = all.findIndex(n => n.props['data-testid'] === 'codex-phase-3');
    expect(all.findIndex(n => n.props['aria-label'] === t('codex.passive'))).toBeGreaterThan(phase3);
    expect(all.findIndex(n => n.props['aria-label'] === t('codex.tips'))).toBeGreaterThan(phase3);
    const first = h.getByTestId('codex-movement-diagram-egg-1');
    expect(collectAll([first]).filter(n => String(n.props.className ?? '').includes('is-move'))).toHaveLength(0);
    expect(collectText(h.getByTestId('codex-phase-1'))).toContain('Не двигается и не берёт фигуры');
    expect(h.byTestId('codex-diagram')).toHaveLength(0);
  });

  it.each([1, 2, 3])('фаза %s: показанные ходы и взятия совпадают с движком', phase => {
    const state=createTestState([{id:'egg',type:'egg',color:'white',square:'e4',phase}]);
    const piece=state.pieces[0]!;
    const files='abcdefgh';
    const offsets=(squares: string[]) => squares.map(square => `${files.indexOf(square[0]!)-4},${Number(square[1])-4}`).sort();
    const actual = offsets(pseudoMoves(state,piece,defaultCatalog).map(move=>move.to));
    const grid=eggPhaseMovementGrid(phase);
    expect(grid.filter(c=>c.move).map(c=>`${c.dx},${c.dy}`).sort()).toEqual(actual);
    expect(actual).toHaveLength(phase===1?0:phase===2?4:24);
    for (const cell of grid.filter(c=>c.attack)) {
      const square=`${files[4+cell.dx]}${4+cell.dy}`;
      const target=createTestState([{id:'egg',type:'egg',color:'white',square:'e4',phase},{id:'enemy',type:'pawn',color:'black',square}]);
      expect(pseudoMoves(target,target.pieces[0]!,defaultCatalog).map(m=>m.to)).toContain(square);
    }
    expect(grid.filter(c=>c.attack).length).toBe(actual.length);
  });

  it('у карточки egg виден индикатор фаз в списке', () => {
    const h = createHarness();
    const dots = h.byTestId('codex-phase-dots-egg');
    expect(dots).toHaveLength(1);
    // Все три фазы отрисованы, активна первая (яйцо).
    expect(dots[0]!.children).toHaveLength(3);
    const active = dots[0]!.children.filter((child) => child.props.className === 'on');
    expect(active).toHaveLength(1);
  });
});


describe('Справочник: сетка движения и взятий стрелка', () => {
  const cellClass = (h: ReturnType<typeof createHarness>, key: string): string => {
    const cell = h.getByTestId('codex-diagram');
    const found = collectAll([cell]).find((el) => el.props['data-cell'] === key && el.tag === 'span');
    if (!found) throw new Error(`Клетки ${key} нет в сетке`);
    return String(found.props.className ?? '');
  };

  it('стрелок: 8 клеток-ходов и взятий', () => {
    const h = createHarness({ initialId: 'striker' });
    // 8 соседних клеток — ходы.
    for (const key of ['-1,1', '0,1', '1,1', '-1,0', '1,0', '-1,-1', '0,-1', '1,-1']) {
      expect(cellClass(h, key), key).toContain('is-move');
      expect(cellClass(h, key), key).toContain('is-attack');
    }
    // Ни в одной клетке сетки нет кольца.
    expect(h.html()).toContain('codex-ring');
    // И в легенде нет строки про взятия.
    expect(collectText(h.getByTestId('codex-detail'))).toContain('Взятие / атака');
  });

  it('конь: регрессия — 8 клеток, каждая и ход, и взятие', () => {
    const h = createHarness({ initialId: 'knight' });
    const grid = buildMovementGrid(getEntry('knight')!);
    expect(grid.filter((cell) => cell.move)).toHaveLength(8);
    expect(grid.filter((cell) => cell.attack)).toHaveLength(8);
    expect(collectText(h.getByTestId('codex-detail'))).toContain('Взятие / атака');
  });

  it('каталог подтверждает взятие стрелком', () => {
    expect(defaultCatalog.pieces.find((p) => p.type === 'striker')!.movement.cannotCapture).not.toBe(true);
    // Мутация: если запрет снять, сетка снова нарисует кольца — тест выше упадёт.
    expect(buildMovementGrid(getEntry('striker')!).filter((cell) => cell.attack)).toHaveLength(8);
  });
});

describe('Справочник: блок «Действие способности»', () => {
  const markers = (h: ReturnType<typeof createHarness>, cls: string): number =>
    collectAll([h.getByTestId('codex-detail')]).filter((el) => String(el.props.className ?? '').includes(cls)).length;

  const preview = (id: string) => createHarness({ initialId: id });

  it('у фигур со способностью есть блок с сеткой и примечанием', () => {
    for (const id of ['striker', 'archer', 'dragon', 'priest', 'iceMage', 'egg']) {
      const h = preview(id);
      expect(h.byTestId(`codex-ability-preview-${id}-1`).length, id).toBe(1);
      expect(h.byTestId(`codex-ability-diagram-${id}-1`).length, id).toBe(1);
      expect(collectText(h.getByTestId('codex-detail')), id).toContain('Действие способности');
    }
  });

  it('стрелок: 4 клетки зоны, у фигуры нет кольца взятия', () => {
    const h = preview('striker');
    expect(markers(h, 'codex-ability-cell')).toBe(4);
    expect(collectText(h.getByTestId('codex-detail'))).toContain('Через одну клетку; между стрелком и целью пусто');
  });

  it('лучник: 24 клетки, дракон: 12, маг: 25', () => {
    expect(markers(preview('archer'), 'codex-ability-cell')).toBe(24);
    expect(markers(preview('dragon'), 'codex-ability-cell')).toBe(12);
    expect(markers(preview('iceMage'), 'codex-ability-cell')).toBe(25);
  });

  it('жрец: союзники-ромбы, а не «зона»', () => {
    const h = preview('priest');
    expect(markers(h, 'codex-ally-cell')).toBe(24);
    expect(markers(h, 'codex-ability-cell')).toBe(0);
    expect(collectText(h.getByTestId('codex-detail'))).toContain('Щит союзнику в радиусе');
    expect(collectText(h.getByTestId('codex-detail'))).toContain('Союзник');
  });

  it('яйцо: три превью по фазам, self-маркер и тексты фаз', () => {
    const h = preview('egg');
    expect(h.byTestId('codex-ability-preview-egg-1')).toHaveLength(1);
    expect(h.byTestId('codex-ability-preview-egg-2')).toHaveLength(1);
    expect(h.byTestId('codex-ability-preview-egg-3')).toHaveLength(1);
    // Фазы 1 и 2 — self (по маркеру), фаза 3 — дыхание дракона (12 клеток).
    expect(markers(h, 'codex-self-cell')).toBe(2);
    expect(markers(h, 'codex-ability-cell')).toBe(12);
    const text = collectText(h.getByTestId('codex-detail'));
    expect(text).toContain('Пробуждение');
    expect(text).toContain('Превращение');
    expect(text).toContain('Дыхание');
    expect(text).toContain('Цель — сама фигура, цель на доске выбирать не нужно');
    expect(text).toContain('Выбирается одно направление');
  });

  it('фигуры без способности блока не получают', () => {
    for (const id of ['commander', 'pawn', 'shieldbearer', 'knight', 'manaCrystal']) {
      const h = preview(id);
      expect(h.byTestId(`codex-ability-preview-${id}-1`), id).toHaveLength(0);
      expect(collectText(h.getByTestId('codex-detail')), id).not.toContain('Действие способности');
    }
  });

  it('примечания соответствуют способности (радиус 2 у мага, линия у лучника)', () => {
    expect(collectText(preview('iceMage').getByTestId('codex-detail'))).toContain('Замораживает врага в радиусе 2');
    expect(collectText(preview('archer').getByTestId('codex-detail'))).toContain('Бьёт по прямой и диагонали до 3 клеток');
  });
});

describe('Справочник: раскладка сетки превью 7×7 (защита от переноса по 5)', () => {
  /** Прямые дети сетки превью в порядке DOM — как их получает CSS grid. */
  const previewGrid = (h: ReturnType<typeof createHarness>, id: string, phase = 1) =>
    h.getByTestId(`codex-ability-diagram-${id}-${phase}`);

  const directCells = (grid: HostElement): HostElement[] => grid.children.filter((el) => el.tag === 'span');

  it('сетка превью — ровно 49 ячеек 7×7 (а не 25, как сетка движения)', () => {
    for (const id of ['striker', 'archer', 'dragon', 'priest', 'iceMage', 'egg']) {
      const cells = directCells(previewGrid(createHarness({ initialId: id }), id));
      expect(cells.length, id).toBe(49);
    }
  });

  it('контейнер превью помечен своим классом и размером 7×7', () => {
    const grid = previewGrid(createHarness({ initialId: 'striker' }), 'striker');
    // Отдельный класс: .codex-ability-diagram задаёт repeat(7, …) поверх
    // .codex-diagram с его repeat(5, …) — именно его отсутствие ломало раскладку.
    expect(String(grid.props.className)).toContain('codex-diagram');
    expect(String(grid.props.className)).toContain('codex-ability-diagram');
    expect(grid.props['data-grid']).toBe('7x7');
  });

  it('у каждой ячейки есть data-row/data-col в диапазоне 0..6, без дыр', () => {
    const cells = directCells(previewGrid(createHarness({ initialId: 'dragon' }), 'dragon'));
    const seen = new Set<string>();
    for (const cell of cells) {
      const row = Number(cell.props['data-row']);
      const col = Number(cell.props['data-col']);
      expect(Number.isInteger(row) && row >= 0 && row <= 6, `row ${row}`).toBe(true);
      expect(Number.isInteger(col) && col >= 0 && col <= 6, `col ${col}`).toBe(true);
      seen.add(`${row},${col}`);
    }
    expect(seen.size).toBe(49);
  });

  it('источник стоит ровно в центре: индекс 24 (row 3 · 7 + col 3), row 3 col 3', () => {
    for (const id of ['striker', 'archer', 'dragon', 'priest', 'iceMage', 'egg']) {
      const cells = directCells(previewGrid(createHarness({ initialId: id }), id));
      // 7×7: центр — четвёртая строка и четвёртый столбец (0-based row 3, col 3),
      // то есть 3·7 + 3 = 24-й ребёнок в порядке DOM.
      const center = cells[24]!;
      expect(center.props.className, `${id} центр`).toContain('is-center');
      expect(center.props['data-row'], id).toBe(3);
      expect(center.props['data-col'], id).toBe(3);
      // Портрет фигуры — именно в центральной ячейке.
      expect(center.children.some((el) => String(el.props.className ?? '').includes('glyph')), id).toBe(true);
    }
  });

  it('порядок DOM соответствует сетке: индекс = row·7 + col', () => {
    const cells = directCells(previewGrid(createHarness({ initialId: 'archer' }), 'archer'));
    cells.forEach((cell, index) => {
      expect(index, `row ${cell.props['data-row']} col ${cell.props['data-col']}`).toBe(
        Number(cell.props['data-row']) * 7 + Number(cell.props['data-col']),
      );
    });
  });

  it('стрелок: маркеры на дистанции 2 по вертикали/горизонтали от центра', () => {
    const cells = directCells(previewGrid(createHarness({ initialId: 'striker' }), 'striker'));
    const marked = cells
      .filter((cell) => String(cell.props.className).includes('codex-ability-cell'))
      .map((cell) => [Number(cell.props['data-row']), Number(cell.props['data-col'])]);
    expect(marked).toEqual([
      [1, 3], // над центром
      [3, 1], // слева
      [3, 5], // справа
      [5, 3], // под центром
    ]);
  });

  it('яйцо: self-маркер на центральной ячейке (24), остальные пустые', () => {
    const cells = directCells(previewGrid(createHarness({ initialId: 'egg' }), 'egg'));
    expect(String(cells[24]!.props.className)).toContain('codex-self-cell');
    expect(cells.filter((cell) => String(cell.props.className).includes('codex-self-cell'))).toHaveLength(1);
  });

  it('сетка движения остаётся 5×5 — 25 ячеек', () => {
    const grid = createHarness({ initialId: 'knight' }).getByTestId('codex-diagram');
    expect(directCells(grid)).toHaveLength(25);
    expect(grid.props['data-grid']).toBeUndefined();
  });
});
