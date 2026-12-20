import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { TutorialStep } from "./tutorialSteps";
import { useI18n } from "./i18n";
import {
  TUTORIAL_PAD,
  TUTORIAL_MARK_PAD,
  measureTutorialStep,
  scrollTargetIntoView,
  targetElements,
  warnMissingTarget,
} from "./tutorialHighlight";
import type { TutorialMeasurement } from "./tutorialHighlight";

/**
 * Оверлей обучения: затемнение с «вырезом» на целевом элементе,
 * анимированная рука-подсказка, прогресс из 8 точек, текст внизу экрана
 * и всегда доступная кнопка «Пропустить».
 *
 * Весь оверлей прозрачен для кликов (pointer-events: none) — доска под ним
 * остаётся интерактивной; кликабельна только кнопка «Пропустить».
 *
 * Геометрия: оверлей `position:fixed; inset:0`, поэтому начало координат —
 * левый верхний угол вьюпорта; прямоугольники берутся из
 * getBoundingClientRect() самого элемента-цели (см. tutorialHighlight.ts)
 * и пересчитываются при смене шага, ресайзе, скролле и перерисовке доски.
 */

type Props = {
  step: TutorialStep;
  index: number;
  total: number;
  /** Текущая фаза шага: подсветка и текст считаются по ней, а не по шагу. */
  phaseIndex?: number;
  /** Цель фазы, если это кнопка/карточка UI (иначе spotlight на step.target). */
  phaseTarget?: string | null;
  /** Клетки-метки фазы (ходы фигуры, диапазон способности, цель). */
  marks?: readonly string[];
  /** Главная клетка фазы — кольцо ярче (цель на фоне диапазона). */
  markSquare?: string | null;
  /** Режим текущей фазы: в all-moves кольцо на фигуре-источнике не рисуем. */
  phaseMode?: string | null;
  /** Текст фазы (перекрывает step.hint). */
  phaseHint?: string | null;
  /** Ошибка фазы: подсказка, как исправить (и шейк текущей цели). */
  phaseError?: string | null;
  builderStatus?: string | null;
  shakeKey: number;
  hintKey: number;
  onSkip: () => void;
};

const sameMeasurement = (a: TutorialMeasurement | null, b: TutorialMeasurement | null): boolean => {
  if (a === b) return true;
  if (!a || !b) return false;
  if (a.targetId !== b.targetId) return false;
  if (a.viewport.width !== b.viewport.width || a.viewport.height !== b.viewport.height) return false;
  const box = (one: { top: number; left: number; width: number; height: number } | null, two: { top: number; left: number; width: number; height: number } | null) =>
    one === two ||
    (!!one && !!two &&
      Math.abs(one.top - two.top) < 0.5 &&
      Math.abs(one.left - two.left) < 0.5 &&
      Math.abs(one.width - two.width) < 0.5 &&
      Math.abs(one.height - two.height) < 0.5);
  if (!box(a.target, b.target) || !box(a.spotlight, b.spotlight)) return false;
  if (a.marks.length !== b.marks.length) return false;
  return a.marks.every((mark, i) => mark.id === b.marks[i]?.id && box(mark.box, b.marks[i]?.box ?? null));
};

export default function TutorialOverlay({
  step,
  index,
  total,
  phaseIndex = 0,
  phaseTarget = null,
  marks = [],
  markSquare = null,
  phaseMode = null,
  phaseHint = null,
  phaseError = null,
  builderStatus = null,
  shakeKey,
  hintKey,
  onSkip,
}: Props) {
  const { t } = useI18n();
  // Тексты фаз заданы ключами i18n (tutorial.*) — переводим на лету.
  const text = (value: string | null): string | null =>
    value ? (value.startsWith("tutorial.") ? t(value) : value) : null;
  /*
   * Цель замера — цель ФАЗЫ: кнопка (cmd-*), карточка каталога (piece-card-*),
   * клетка (square-a2) или фигура (piece-e4). Для доски шага (builder-board)
   * остаётся step.target. Раньше клетки отбрасывались — и в конструкторе
   * спотлайт застревал на карточке лучника, хотя фаза уже ждала a2.
   */
  const phaseTargetResolved = ((): string => {
    const id = phaseTarget ?? "";
    if (!id) return step.target;
    if (id.startsWith("cmd-") || id.startsWith("piece-card-")) return id;
    if (id.startsWith("square-") || id.startsWith("piece-")) return id;
    return step.target;
  })();
  const activeTarget = phaseTargetResolved;
  // Каталожные шаги целиком используют CSS на DOM-целях, без геометрии.
  const cssTargetMode = !!step.builder || step.target.startsWith("piece-card-") || step.phases.some(phase => phase.target?.startsWith("piece-card-"));
  // Главная клетка фазы: если spotlight ушёл на UI-кнопку, цель всё равно
  // обводится ярким кольцом (emphasis) — игрок видит, КУДА ставить фигуру.
  /*
   * Яркая клетка фазы (emphasis-кольцо).
   *
   * 1) markSquare фазы (range+target) — приоритет;
   * 2) цель-клетка (square-a2 / piece-d4) — тогда spotlight уже стоит на ней,
   *    а кольцо дублирует её в списке меток и рисуется ярким;
   * 3) цель — карточка/кнопка, а у задания есть клетка: обводим клетку задания,
   *    чтобы во время drag&drop было видно, КУДА ставить.
   *
   * Для фаз с ходами (all-moves) spotlight стоит на доске, и лишнее кольцо на
   * клетке фигуры только мешало бы — поэтому там emphasis не включается.
   */
  const emphasisSquare =
    markSquare ??
    ((): string | null => {
      // В фазе «все ходы» цель piece-<клетка> — это ФИГУРА, чьи ходы показываем,
      // а не место для установки: яркое кольцо на ней не нужно.
      // Фазы с ходами — и обычные, и «только матующие»: цель piece-<клетка>
      // здесь означает ФИГУРУ, чьи ходы показываем, а не место установки.
      if (phaseMode === "all-moves" || phaseMode === "mate-moves") return null;
      const cellOfTarget = phaseTargetResolved.match(/^(?:square|piece)-([a-h][1-8])$/)?.[1];
      if (cellOfTarget) return cellOfTarget;
      const uiTarget = phaseTargetResolved.startsWith("cmd-") ||
        phaseTargetResolved.startsWith("piece-card-");
      return uiTarget ? (step.builder?.targetSquare ?? null) : null;
    })();
  // Шаг для замера: объединяем фазу с шагом (marks/markSquare — динамика фазы).
  const measured = useMemo(() => ({
    ...step,
    target: activeTarget,
    marks: emphasisSquare && !marks.includes(emphasisSquare) ? [...marks, emphasisSquare] : marks,
    markSquare: emphasisSquare,
  }), [step, activeTarget, marks, emphasisSquare]);
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const scrolledStepRef = useRef<number | null>(null);
  const [measurement, setMeasurement] = useState<TutorialMeasurement | null>(null);
  const [reduced, setReduced] = useState(false);
  const missingRef = useRef<string | null>(null);
  // Отложенное DEV-предупреждение «цель не найдена» (гасит транзитные кадры).
  const missingWarnTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(missingWarnTimer.current), []);

  useEffect(() => {
    const query = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    if (!query) return;
    setReduced(query.matches);
    const listener = (event: MediaQueryListEvent) => setReduced(event.matches);
    query.addEventListener("change", listener);
    return () => query.removeEventListener("change", listener);
  }, []);

  // Замер цели и клеток-подсветок. Пересчитываем при смене шага, скролле,
  // ресайзе, перерисовке доски и появлении/скрытии кнопок после действия.
  const measure = useCallback((allowScroll = false) => {
    const overlay = overlayRef.current;
    const origin = overlay?.getBoundingClientRect() ?? null;
    const next = measureTutorialStep(document, measured, {
      origin,
      viewport: { width: window.innerWidth, height: window.innerHeight },
    });
    // Считаем перекрытие самой видимой цели, а не увеличенной рамки:
    // касание отступа рамки не должно прятать карточку каталога.
    const obstacles = [...document.querySelectorAll('.header, .tutorial-skip, .tutorial-progress, .bottom-bar')];
    const overlapRatio = (box: {left:number; top:number; width:number; height:number}) => {
      const left = box.left + (origin?.left ?? 0), top = box.top + (origin?.top ?? 0);
      const area = box.width * box.height;
      if (area <= 0) return 0;
      return Math.max(0, ...obstacles.map(element => {
        const rect = element.getBoundingClientRect();
        const width = Math.max(0, Math.min(left + box.width, rect.right) - Math.max(left, rect.left));
        const height = Math.max(0, Math.min(top + box.height, rect.bottom) - Math.max(top, rect.top));
        return width * height / area;
      }));
    };
    const targetOverlap = next.target ? overlapRatio(next.target) : 0;
    if (targetOverlap > 0.3) { next.spotlight = null; next.target = null; next.hand = null; }
    next.marks = next.marks.filter(mark => {
      const box = mark.box, pad = TUTORIAL_MARK_PAD;
      return overlapRatio({ left: box.left + pad, top: box.top + pad, width: Math.max(0, box.width - 2 * pad), height: Math.max(0, box.height - 2 * pad) }) <= 0.3;
    });
    setMeasurement((previous) => (sameMeasurement(previous, next) ? previous : next));

    // DEV-самопроверка: у шага не оказалось ни одной цели в DOM — предупреждаем
    // с номером шага и селектором. Если цель есть, но утонула под скроллом,
    // подтягиваем её в видимую область.
    /*
     * Цель может пропасть на ОДИН кадр посреди действия: каст снял цель
     * способности, шаг переключился на конструктор, доска успела
     * перерисоваться раньше оверлея. Это не ошибка — поэтому предупреждаем
     * не сразу, а если цель не появилась через 150 мс (дебаунс).
     */
    if (!next.targetPresent) {
      const selector = next.missing[0] ?? next.selector;
      const key = `${index}:${selector}`;
      if (missingRef.current !== key) {
        missingRef.current = key;
        window.clearTimeout(missingWarnTimer.current);
        missingWarnTimer.current = window.setTimeout(() => {
          // Номер шага и цель — именно текущей фазы: раньше здесь стоял
          // step.target (общая цель шага), и предупреждение врало про «board».
          warnMissingTarget(index + 1, activeTarget, selector);
        }, 150);
      }
    } else {
      missingRef.current = null;
      window.clearTimeout(missingWarnTimer.current);
    }
    // Цель целиком или частично за пределами скролл-контейнера — подтягиваем:
    // подсветка обязана стоять на видимом элементе.
    if (allowScroll && (next.targetClipped || targetOverlap > 0)) {
      const resolved = targetElements(document, next.targetId ?? step.target)[0] ?? targetElements(document, step.target)[0];
      if (resolved && (targetOverlap > 0 || (window.innerWidth <= 480 && step.builder))) {
        // Только при входе в фазу: ручной скролл пользователя не отменяем.
        (resolved as HTMLElement).scrollIntoView?.({ block: "center", inline: "nearest" });
      } else {
        scrollTargetIntoView(resolved ?? null);
      }
    }
    // На телефоне интерактивная кнопка должна оставаться ниже фиксированной подсказки.
    if (allowScroll && window.innerWidth <= 480 && activeTarget === "cmd-ability") {
      const target = targetElements(document, activeTarget)[0];
      const hint = document.querySelector(".tutorial-hint");
      const rect = target?.getBoundingClientRect();
      if (rect && hint && rect.top < hint.getBoundingClientRect().bottom + 8 && rect.height < window.innerHeight / 2) {
        (target as HTMLElement).scrollIntoView?.({ block: "center", inline: "nearest" });
      }
    }
  }, [index, step, measured]);

  useEffect(() => {
    if (cssTargetMode) return;
    let frame = 0;
    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => measure(false));
    };
    // Первый замер — до отрисовки кадра, чтобы рамка не «прыгала» с нуля.
    measure(true);
    schedule();

    const interval = window.setInterval(() => measure(false), 400);
    const observer = typeof ResizeObserver === "function" ? new ResizeObserver(schedule) : null;
    observer?.observe(document.documentElement);
    if (overlayRef.current?.parentElement) observer?.observe(overlayRef.current.parentElement);
    // Даже если рамка совпала с прошлой, следим за появлением target в DOM.
    const mutation = typeof MutationObserver === "function"
      ? new MutationObserver(schedule)
      : null;
    mutation?.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["class", "style", "hidden", "disabled"] });

    window.addEventListener("resize", schedule);
    window.addEventListener("scroll", schedule, true);
    window.visualViewport?.addEventListener("resize", schedule);
    window.visualViewport?.addEventListener("scroll", schedule);
    return () => {
      cancelAnimationFrame(frame);
      window.clearInterval(interval);
      observer?.disconnect();
      mutation?.disconnect();
      window.removeEventListener("resize", schedule);
      window.removeEventListener("scroll", schedule, true);
      window.visualViewport?.removeEventListener("resize", schedule);
      window.visualViewport?.removeEventListener("scroll", schedule);
    };
  }, [measure, cssTargetMode]);

  // Один вызов при входе на каталожный шаг, без подписки на scroll/resize.
  useEffect(() => {
    if (!cssTargetMode) { scrolledStepRef.current = null; return; }
    if (scrolledStepRef.current === index) return;
    scrolledStepRef.current = index;
    const target = targetElements(document, step.target)[0] as HTMLElement | undefined;
    target?.scrollIntoView?.({ block: "nearest" });
  }, [cssTargetMode, index, step.target]);

  // Мягкий шейк цели при неверном действии.
  useEffect(() => {
    if (cssTargetMode || shakeKey === 0) return;
    const element = targetElements(document, activeTarget)[0];
    if (!element) return;
    element.classList.remove("tutorial-shake");
    // Перезапуск анимации.
    void (element as HTMLElement).offsetWidth;
    element.classList.add("tutorial-shake");
    const timer = window.setTimeout(() => element.classList.remove("tutorial-shake"), 500);
    return () => window.clearTimeout(timer);
  }, [shakeKey, activeTarget, cssTargetMode]);

  const spotlight = measurement?.spotlight ?? null;
  const targetRect = measurement?.target ?? null;
  const hand = measurement?.hand ?? null;

  return (
    <>
    <div className="tutorial-overlay" ref={overlayRef}>
      {!cssTargetMode && (spotlight ? (
        <div
          className="tutorial-spotlight"
          data-tutorial-spotlight={measurement?.targetId ?? undefined}
          data-spotlight-pad={TUTORIAL_PAD}
          style={{
            top: spotlight.top,
            left: spotlight.left,
            width: spotlight.width,
            height: spotlight.height,
          }}
        />
      ) : (
        <div className="tutorial-dim" />
      ))}

      {!cssTargetMode && targetRect && (
        <span
          className="tutorial-target-box"
          data-tutorial-target-box={measurement?.targetId ?? undefined}
          style={{
            top: targetRect.top,
            left: targetRect.left,
            width: targetRect.width,
            height: targetRect.height,
          }}
        />
      )}

      {!cssTargetMode && (measurement?.marks ?? []).map((mark, i) => (
        <span
          key={`${step.id}-${mark.id}-${i}`}
          className={`tutorial-mark${mark.emphasis ? " emphasis" : ""}`}
          data-tutorial-mark={mark.id}
          style={{ top: mark.box.top, left: mark.box.left, width: mark.box.width, height: mark.box.height }}
        />
      ))}

      <div className="tutorial-top">
        <div className="tutorial-progress" aria-label={`Шаг ${index + 1} из ${total}`}>
          {Array.from({ length: total }, (_, dot) => (
            <i
              key={dot}
              className={dot === index ? "active" : dot < index ? "done" : ""}
              aria-hidden="true"
            />
          ))}
        </div>
        <button className="tutorial-skip" data-tutorial-target="tutorial-skip" onClick={onSkip}>
          Пропустить
        </button>
      </div>

      {!cssTargetMode && hand && <div className={`tutorial-hand${reduced ? " still" : ""}`} style={hand} aria-hidden="true">
        <svg viewBox="0 0 40 52" width="40" height="52">
          <path
            d="M13 20V8a4 4 0 1 1 8 0v10h1V6a4 4 0 1 1 8 0v12h1V9a4 4 0 1 1 8 0v15c0 9-4 15-12 15h-3c-5 0-8-3-10-7l-5-9a4 4 0 0 1 6-5l3 3z"
            fill="#f6e6c9"
            stroke="#1c1c18"
            strokeWidth="2"
          />
        </svg>
        <svg className="tutorial-arrow" viewBox="0 0 60 60" width="46" height="46">
          <path
            d="M52 6C40 10 20 18 12 38"
            fill="none"
            stroke="#e5ad55"
            strokeWidth="3"
            strokeLinecap="round"
            strokeDasharray="6 7"
          />
          <path d="M6 46l14-6-3 15z" fill="#e5ad55" />
        </svg>
      </div>}

    </div>
      <div className="tutorial-hint" aria-live="polite" key={hintKey}>
        <div className="tutorial-hint-step">
          ШАГ {index + 1} / {total} · {step.title.toUpperCase()}
        </div>
        <p>{text(phaseHint) ?? step.hint}</p>
        {phaseError && (
          <p className="tutorial-hint-error" role="alert">
            {text(phaseError)}
          </p>
        )}
        {builderStatus && <div className="tutorial-builder-status">{builderStatus}</div>}
      </div>
    </>
  );
}
