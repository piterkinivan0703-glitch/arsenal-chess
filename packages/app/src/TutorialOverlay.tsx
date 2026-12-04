import { useEffect, useState } from "react";
import type { TutorialStep } from "./tutorialSteps";

/**
 * Оверлей обучения: затемнение с «вырезом» на целевом элементе,
 * анимированная рука-подсказка, прогресс из 8 точек, текст внизу экрана
 * и всегда доступная кнопка «Пропустить».
 *
 * Весь оверлей прозрачен для кликов (pointer-events: none) — доска под ним
 * остаётся интерактивной; кликабельна только кнопка «Пропустить».
 */

type Props = {
  step: TutorialStep;
  index: number;
  total: number;
  shakeKey: number;
  hintKey: number;
  onSkip: () => void;
};

type Rect = { top: number; left: number; width: number; height: number };

function rectOf(selector: string): Rect | null {
  if (typeof document === "undefined") return null;
  const element = document.querySelector(selector);
  if (!element) return null;
  const box = element.getBoundingClientRect();
  if (box.width === 0 || box.height === 0) return null;
  return { top: box.top, left: box.left, width: box.width, height: box.height };
}

const pad = (rect: Rect, amount: number): Rect => ({
  top: rect.top - amount,
  left: rect.left - amount,
  width: rect.width + amount * 2,
  height: rect.height + amount * 2,
});

export default function TutorialOverlay({ step, index, total, shakeKey, hintKey, onSkip }: Props) {
  const [target, setTarget] = useState<Rect | null>(null);
  const [marks, setMarks] = useState<Rect[]>([]);
  const [reduced, setReduced] = useState(false);

  useEffect(() => {
    const query = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    if (!query) return;
    setReduced(query.matches);
    const listener = (event: MediaQueryListEvent) => setReduced(event.matches);
    query.addEventListener("change", listener);
    return () => query.removeEventListener("change", listener);
  }, []);

  // Замеряем целевой элемент и клетки-подсветки; пересчитываем при скролле,
  // ресайзе и смене шага (доска может перерисоваться).
  useEffect(() => {
    let frame = 0;
    const measure = () => {
      setTarget(rectOf(`[data-tutorial="${step.target}"]`));
      const next: Rect[] = [];
      for (const square of step.highlights ?? []) {
        const rect = rectOf(`[data-square="${square}"]`);
        if (rect) next.push(rect);
      }
      setMarks(next);
    };
    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measure);
    };
    schedule();
    const interval = window.setInterval(measure, 700);
    window.addEventListener("resize", schedule);
    window.addEventListener("scroll", schedule, true);
    return () => {
      cancelAnimationFrame(frame);
      window.clearInterval(interval);
      window.removeEventListener("resize", schedule);
      window.removeEventListener("scroll", schedule, true);
    };
  }, [step.target, step.highlights, index]);

  // Мягкий шейк цели при неверном действии.
  useEffect(() => {
    if (shakeKey === 0) return;
    const selector = `[data-tutorial="${step.target}"]`;
    const element = document.querySelector(selector);
    if (!element) return;
    element.classList.remove("tutorial-shake");
    // Перезапуск анимации.
    void (element as HTMLElement).offsetWidth;
    element.classList.add("tutorial-shake");
    const timer = window.setTimeout(() => element.classList.remove("tutorial-shake"), 500);
    return () => window.clearTimeout(timer);
  }, [shakeKey, step.target]);

  const spotlight = target ? pad(target, 8) : null;
  const hand = target
    ? {
        left: Math.min(target.left + target.width - 26, window.innerWidth - 70),
        top: Math.min(target.top + target.height - 34, window.innerHeight - 120),
      }
    : { left: 24, top: window.innerHeight - 220 };

  return (
    <div className="tutorial-overlay" aria-live="polite">
      {spotlight ? (
        <div
          className="tutorial-spotlight"
          style={{
            top: spotlight.top,
            left: spotlight.left,
            width: spotlight.width,
            height: spotlight.height,
          }}
        />
      ) : (
        <div className="tutorial-dim" />
      )}

      {marks.map((rect, i) => (
        <span
          key={`${step.id}-${i}`}
          className="tutorial-mark"
          style={{ top: rect.top, left: rect.left, width: rect.width, height: rect.height }}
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
        <button className="tutorial-skip" onClick={onSkip}>
          Пропустить
        </button>
      </div>

      <div className={`tutorial-hand${reduced ? " still" : ""}`} style={hand} aria-hidden="true">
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
      </div>

      <div className="tutorial-hint" key={hintKey}>
        <div className="tutorial-hint-step">
          ШАГ {index + 1} / {total} · {step.title.toUpperCase()}
        </div>
        <p>{step.hint}</p>
      </div>
    </div>
  );
}
