/**
 * Геометрия подсветки обучения «Арсенала».
 *
 * Все шаги адресуют цель единым атрибутом
 * `data-tutorial-target="<id>"` (старый `data-tutorial` читается как fallback).
 *
 * Рамка считается по `getBoundingClientRect()` САМОГО элемента-цели
 * (клетка доски, SVG-глиф фигуры, кнопка, панель) и расширяется на одинаковый
 * `pad` со всех сторон, поэтому центр рамки всегда совпадает с центром цели —
 * независимо от масштаба доски, скролла и вложенных трансформаций.
 * Никаких захардкоженных координат и замеров по родительскому контейнеру.
 */

/** Отступ рамки подсветки одинаковый со всех сторон (4–8px по ТЗ). */
export const TUTORIAL_PAD = 6;
/** Отступ кольца-метки на клетке/фигуре. */
export const TUTORIAL_MARK_PAD = 4;
/** Единый атрибут цели шага: `data-tutorial-target="piece-e4"`. */
export const TUTORIAL_TARGET_ATTR = "data-tutorial-target";
/** Легаси-атрибут целей (оставлен для «доски» и «конструктора»). */
export const TUTORIAL_LEGACY_ATTR = "data-tutorial";

const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;
const SQUARE_ID = /^[a-h][1-8]$/;

export interface Box {
  top: number;
  left: number;
  width: number;
  height: number;
}

export interface Size {
  width: number;
  height: number;
}

/** Любой DOMRect-подобный источник (включая DOMRect и его моки в тестах). */
export interface RectSource {
  top: number;
  left: number;
  width: number;
  height: number;
}

/** Минимум, который нужен от шага обучения для измерения. */
export interface TutorialStepTargets {
  /** Основная цель шага: всегда должна быть в DOM, пока шаг активен. */
  target: string;
  /** Цели, которые появляются после действия игрока (приоритетнее основной). */
  focus?: readonly string[];
  /**
   * Клетки-метки (кольца). Считаются ДИНАМИЧЕСКИ по текущей фазе шага:
   * `phaseMarks()` возвращает ходы фигуры (all-moves), диапазон способности
   * (range+target) или одну клетку (target-only). Пусто — колец нет.
   */
  marks?: readonly string[];
  /**
   * Отдельная «главная» клетка фазы: обводится ярче остальных меток
   * (цель способности на фоне фиолетового диапазона). Может отсутствовать
   * в `marks` — тогда добавляется к ним.
   */
  markSquare?: string | null;
  /** Прочие цели шага (панель маны/способностей, меню) — только самопроверка. */
  watches?: readonly string[];
}

export interface TutorialMark {
  id: string;
  box: Box;
  /** Цель фазы (range+target): кольцо ярче, чем у диапазона способности. */
  emphasis?: boolean;
}

export interface TutorialMeasurement {
  /** id цели, на которой стоит подсветка (null — цели нет в DOM/скрыта). */
  targetId: string | null;
  /** Цель частично/полностью скрыта скроллом родителя — её нужно подтянуть. */
  targetClipped: boolean;
  /** Есть ли элемент цели в DOM (даже если скрыт). */
  targetPresent: boolean;
  /** Прямоугольник самой цели без отступа. */
  target: Box | null;
  /** Прямоугольник подсветки: цель + одинаковый pad со всех сторон. */
  spotlight: Box | null;
  marks: TutorialMark[];
  hand: { left: number; top: number } | null;
  viewport: Size;
  /** Селектор основной цели — для DEV-предупреждения. */
  selector: string;
  /** Селекторы целей, которых нет в DOM (для DEV-предупреждений). */
  missing: string[];
}

export interface MeasureOptions {
  pad?: number;
  markPad?: number;
  /** Локальное начало координат оверлея (position:fixed + inset:0 → 0,0). */
  origin?: RectSource | null;
  viewport?: Size | null;
}

/* ── Чистая геометрия ─────────────────────────────────────────────────────── */

export const boxOfRect = (rect: RectSource): Box => ({
  top: rect.top,
  left: rect.left,
  width: rect.width,
  height: rect.height,
});

/** Расширяет прямоугольник на `amount` с КАЖДОЙ стороны (центр не смещается). */
export const paddedBox = (box: Box, amount: number): Box => ({
  top: box.top - amount,
  left: box.left - amount,
  width: box.width + amount * 2,
  height: box.height + amount * 2,
});

export const boxCenter = (box: Box): { x: number; y: number } => ({
  x: box.left + box.width / 2,
  y: box.top + box.height / 2,
});

/** Расстояние между центрами двух прямоугольников, px. */
export const centerDistance = (a: Box, b: Box): number => {
  const one = boxCenter(a);
  const two = boxCenter(b);
  return Math.hypot(one.x - two.x, one.y - two.y);
};

/** Полностью ли `inner` лежит внутри `outer` (с допуском на сглаживание). */
export const boxContains = (outer: Box, inner: Box, tolerance = 0.5): boolean =>
  inner.left + tolerance >= outer.left &&
  inner.top + tolerance >= outer.top &&
  inner.left + inner.width - tolerance <= outer.left + outer.width &&
  inner.top + inner.height - tolerance <= outer.top + outer.height;

/* ── Идентификаторы целей ─────────────────────────────────────────────────── */

/** `square-e4` — клетка доски (Game и Builder). */
export const squareTargetId = (square: string): string => `square-${square}`;
/** `piece-e4` — фигура (SVG-глиф) на клетке. */
export const pieceTargetId = (square: string): string => `piece-${square}`;

export const targetSelector = (id: string): string =>
  SAFE_ID.test(id) ? `[${TUTORIAL_TARGET_ATTR}="${id}"]` : "";

export const legacySelector = (id: string): string =>
  SAFE_ID.test(id) ? `[${TUTORIAL_LEGACY_ATTR}="${id}"]` : "";

const safeQuery = <T extends Element>(root: ParentNode, selector: string): T[] => {
  if (!selector) return [];
  try {
    return Array.from(root.querySelectorAll<T>(selector));
  } catch {
    return [];
  }
};

/* ── Поиск элементов-целей ────────────────────────────────────────────────── */

/** Все элементы-кандидаты для id: сначала новый атрибут, затем легаси. */
export function targetElements(root: ParentNode, id: string): Element[] {
  const found = [
    ...safeQuery(root, targetSelector(id)),
    ...safeQuery(root, legacySelector(id)),
  ];
  return found.filter((element, index) => found.indexOf(element) === index);
}

/** Элемент клетки: `data-tutorial-target="square-e4"` или `data-square="e4"`. */
export function squareElement(root: ParentNode, square: string): Element | null {
  if (!SQUARE_ID.test(square)) return null;
  return (
    targetElements(root, squareTargetId(square))[0] ??
    safeQuery(root, `[data-square="${square}"]`)[0] ??
    null
  );
}

const isDisabled = (element: Element): boolean => {
  if ((element as HTMLButtonElement).disabled === true) return true;
  if (element.getAttribute("disabled") !== null) return true;
  return element.getAttribute("aria-disabled") === "true";
};

const viewportSize = (view: Window | null): Size => ({
  width: view?.innerWidth ?? 0,
  height: view?.innerHeight ?? 0,
});

/**
 * Видимая часть элемента: собственный прямоугольник, усечённый вьюпортом и
 * всеми предками со скроллом/clip. `null` — элемент не виден (нет размера,
 * скрыт стилями, вытолкнут за пределы скролл-контейнера).
 */
export function visibleRectOf(element: Element): Box | null {
  const doc = element.ownerDocument;
  const view = doc?.defaultView ?? null;
  if (!doc) return null;
  const rect = element.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return null;

  const size = viewportSize(view);
  let left = rect.left;
  let top = rect.top;
  let right = rect.right;
  let bottom = rect.bottom;
  if (size.width > 0) {
    left = Math.max(left, 0);
    right = Math.min(right, size.width);
  }
  if (size.height > 0) {
    top = Math.max(top, 0);
    bottom = Math.min(bottom, size.height);
  }

  if (view) {
    for (let node = element.parentElement; node && node !== doc.body && node !== doc.documentElement; node = node.parentElement) {
      const style = view.getComputedStyle(node);
      const overflowX = style.overflowX || style.overflow;
      const overflowY = style.overflowY || style.overflow;
      const clipsX = !!overflowX && overflowX !== "visible";
      const clipsY = !!overflowY && overflowY !== "visible";
      if (!clipsX && !clipsY) continue;
      const box = node.getBoundingClientRect();
      if (clipsX) {
        left = Math.max(left, box.left);
        right = Math.min(right, box.right);
      }
      if (clipsY) {
        top = Math.max(top, box.top);
        bottom = Math.min(bottom, box.bottom);
      }
    }

    const style = view.getComputedStyle(element);
    if (style.display === "none" || style.visibility === "hidden") return null;
    if (style.opacity && Number(style.opacity) === 0) return null;
  }

  if (right - left <= 1 || bottom - top <= 1) return null;
  return { left, top, width: right - left, height: bottom - top };
}

export const isLayoutVisible = (element: Element): boolean => visibleRectOf(element) !== null;

/** Подтягивает цель в видимую область, если она уехала под скролл/за экран. */
export function scrollTargetIntoView(element: Element | null): boolean {
  if (!element) return false;
  const full = boxOfRect(element.getBoundingClientRect());
  const visible = visibleRectOf(element);
  const clipped = !!visible &&
    (Math.abs(visible.top - full.top) > 0.5 ||
      Math.abs(visible.left - full.left) > 0.5 ||
      Math.abs(visible.width - full.width) > 0.5 ||
      Math.abs(visible.height - full.height) > 0.5);
  if (!clipped) return false;
  const scrollIntoView = (element as HTMLElement).scrollIntoView;
  if (typeof scrollIntoView !== "function") return false;
  try {
    scrollIntoView.call(element, { block: "nearest", inline: "nearest" });
    return true;
  } catch {
    return false;
  }
}

/** Первый видимый элемент среди кандидатов; иначе — первый с ненулевым размером. */
export function findTargetElement(root: ParentNode, id: string): Element | null {
  const candidates = targetElements(root, id);
  for (const element of candidates) if (isLayoutVisible(element)) return element;
  return candidates.find((element) => {
    const rect = element.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }) ?? null;
}

/**
 * Итоговая цель шага: приоритет — `focus` (кнопка, которая появляется только
 * после действия игрока и доступна, т.е. не disabled), затем основная `target`.
 * Пока кнопка недоступна, подсветка остаётся на основной видимой цели — так у
 * неё ВСЕГДА есть видимая цель.
 */
export function resolveStepTarget(
  root: ParentNode,
  step: TutorialStepTargets,
): { id: string; element: Element } | null {
  for (const id of step.focus ?? []) {
    const ready = targetElements(root, id).find(
      (element) => !isDisabled(element) && isLayoutVisible(element),
    );
    if (ready) return { id, element: ready };
  }

  const primary = targetElements(root, step.target);
  const visible = primary.find((element) => isLayoutVisible(element));
  if (visible) return { id: step.target, element: visible };
  const sized = primary.find((element) => {
    const rect = element.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  });
  return sized ? { id: step.target, element: sized } : null;
}

/**
 * Элемент для кольца-метки на клетке: сама клетка (кликабельная кнопка), а не
 * её содержимое — кольцо одинаково читается и на пустой клетке, и на фигуре.
 * Точную подсветку по SVG-глифу даёт цель шага `piece-<клетка>`.
 */
export function highlightElement(root: ParentNode, square: string): Element | null {
  if (!SQUARE_ID.test(square)) return null;
  return squareElement(root, square);
}

/** Позиция руки-подсказки: нижний правый угол рамки, не выходя за экран. */
export function handPosition(
  spotlight: Box,
  viewport: Size,
): { left: number; top: number } {
  const maxLeft = Math.max(0, viewport.width - 70);
  const maxTop = Math.max(0, viewport.height - 120);
  return {
    left: Math.min(spotlight.left + spotlight.width - 26, maxLeft),
    top: Math.min(spotlight.top + spotlight.height - 34, maxTop),
  };
}

const rootDocument = (root: Document | HTMLElement): Document | null =>
  root.nodeType === 9 ? (root as Document) : (root as HTMLElement).ownerDocument;

/**
 * Полный замер шага: прямоугольник цели (по самому элементу), рамка подсветки,
 * кольца-метки на клетках/фигурах и позиция руки.
 */
export function measureTutorialStep(
  root: Document | HTMLElement,
  step: TutorialStepTargets,
  options: MeasureOptions = {},
): TutorialMeasurement {
  const doc = rootDocument(root);
  const view = doc?.defaultView ?? null;
  const viewport = options.viewport ?? viewportSize(view);
  const origin = options.origin ?? null;
  const pad = options.pad ?? TUTORIAL_PAD;
  const markPad = options.markPad ?? TUTORIAL_MARK_PAD;

  const toLocal = (box: Box): Box =>
    origin
      ? { top: box.top - origin.top, left: box.left - origin.left, width: box.width, height: box.height }
      : box;

  const resolved = doc ? resolveStepTarget(doc, step) : null;
  // Цель есть, но её «съел» скролл-контейнер (например, палитра каталога):
  // подсветку показываем по видимой части, а элемент подтягиваем в область.
  const fullRect = resolved ? boxOfRect(resolved.element.getBoundingClientRect()) : null;
  const clippedRect = resolved ? visibleRectOf(resolved.element) : null;
  const targetClipped = !!fullRect && !!clippedRect &&
    (Math.abs(clippedRect.top - fullRect.top) > 0.5 ||
      Math.abs(clippedRect.left - fullRect.left) > 0.5 ||
      Math.abs(clippedRect.width - fullRect.width) > 0.5 ||
      Math.abs(clippedRect.height - fullRect.height) > 0.5);
  // Полностью за кадром тоже считаем «подтянуть», даже если видимой части нет.
  const targetOffscreen = !!fullRect && !clippedRect;
  const all = doc ? [...(step.focus ?? []), step.target].flatMap((id) => targetElements(doc, id)) : [];
  const present = all.length > 0;
  const rawTarget = resolved ? (clippedRect ?? boxOfRect(resolved.element.getBoundingClientRect())) : null;
  const target = rawTarget ? toLocal(rawTarget) : null;
  // Рамка подсветки не выходит за экран: цель, наполовину уехавшую под скролл,
  // показываем по видимой части, иначе рука за краем.
  const spotlight = target ? paddedBox(clampBoxToViewport(target, viewport, pad), pad) : null;

  const marks: TutorialMark[] = [];
  if (doc) {
    // Ячейки фазы: ходы (all-moves), диапазон (range+target) или одна клетка.
    // Их отсутствие в DOM (фигура/клетка исчезла после каста) — норма: кольцо
    // просто не рисуется, поэтому подсветка гаснет автоматически.
    const cells = [...new Set([...(step.marks ?? []), ...(step.markSquare ? [step.markSquare] : [])])];
    for (const square of cells) {
      const element = highlightElement(doc, square);
      if (!element) continue;
      // Видимая часть клетки: у builder-доски и палитры есть скролл-контейнеры,
      // и кольцо по полному прямоугольнику уезжало за край экрана.
      const rect = visibleRectOf(element) ?? boxOfRect(element.getBoundingClientRect());
      if (rect.width <= 0 || rect.height <= 0) continue;
      marks.push({
        id: squareTargetId(square),
        box: paddedBox(toLocal(clampBoxToViewport(boxOfRect(rect), viewport, markPad)), markPad),
        emphasis: step.markSquare === square,
      });
    }
  }

  return {
    targetId: resolved?.id ?? null,
    targetClipped: targetClipped || targetOffscreen,
    targetPresent: present,
    target,
    spotlight,
    marks,
    hand: spotlight ? handPosition(spotlight, viewport) : null,
    viewport,
    selector: targetSelector(step.target),
    missing: doc
      ? [...(step.focus ?? []), step.target, ...(step.watches ?? [])]
          .filter((id) => targetElements(doc, id).length === 0)
          .map((id) => targetSelector(id))
      : [],
  };
}

/**
 * DEV-самопроверка целей шага по готовой разметке (SSR-строка или innerHTML):
 * цель обязана быть в DOM в момент шага. Возвращает id, которых нет.
 */
export function checkTutorialTargets(markup: string, step: TutorialStepTargets): string[] {
  // Альтернативы в focus — это одна и та же кнопка (новая/легаси id): достаточно
  // любой из них. Основная цель и watches обязаны присутствовать все.
  const focusPresent = (step.focus ?? []).length === 0 ||
    (step.focus ?? []).some((id) => !!targetSelector(id) && markup.includes(`${TUTORIAL_TARGET_ATTR}="${id}"`));
  const missing = [step.target, ...(step.watches ?? [])].filter((id) => {
    const selector = targetSelector(id);
    return !!selector && !markup.includes(`${TUTORIAL_TARGET_ATTR}="${id}"`);
  });
  return focusPresent ? missing : [...missing, "focus"];
}

/** Дублирует видимую часть за кадр, чтобы рамка не уезжала в отрицательные координаты. */
export const clampBoxToViewport = (box: Box, viewport: Size, pad: number): Box => {
  const width = Math.min(box.width, Math.max(0, viewport.width - pad * 2));
  const height = Math.min(box.height, Math.max(0, viewport.height - pad * 2));
  return {
    left: Math.min(Math.max(box.left, pad), Math.max(pad, viewport.width - width - pad)),
    top: Math.min(Math.max(box.top, pad), Math.max(pad, viewport.height - height - pad)),
    width,
    height,
  };
};

/** DEV-самопроверка: цель шага не найдена — предупреждение с номером и селектором. */
export function warnMissingTarget(
  stepNumber: number,
  targetId: string,
  selector: string,
): void {
  if (!import.meta.env?.DEV) return;
  console.warn(
    `[tutorial] Шаг ${stepNumber}: цель «${targetId}» не найдена в DOM (селектор ${selector || "—"}).`,
    "Проверьте, что элемент отрисован и имеет data-tutorial-target.",
  );
}
