import type { Color } from "@arsenal/rules-engine";
import type { TimeControl } from "./config";

/** Часы в миллисекундах (остаток), как их видит клиент. */
export interface ClockView {
  white: number;
  black: number;
}

/**
 * Серверные часы партии. Тикают только у стороны хода (стандартные шахматы):
 * `tick` вычитает прошедшее время с момента предыдущего тика у `turn` и
 * возвращает false, когда у него пал флаг. Инкремент начисляется ходившему.
 *
 * Часы живут на сервере (сервер-авторитет); клиент лишь отображает снимки
 * clock_sync / state_snapshot.
 */
export class GameClock {
  private readonly remaining: Record<Color, number>;
  private lastTick: number;

  constructor(
    readonly timeControl: TimeControl,
    now: number,
  ) {
    const baseMs = timeControl.baseSec * 1000;
    this.remaining = { white: baseMs, black: baseMs };
    this.lastTick = now;
  }

  /** Списать прошедшее время со стороны хода. false — флаг пал. */
  tick(now: number, turn: Color): boolean {
    const elapsed = Math.max(0, now - this.lastTick);
    this.lastTick = now;
    if (elapsed > 0) {
      this.remaining[turn] = Math.max(0, this.remaining[turn] - elapsed);
      if (this.remaining[turn] <= 0) return false;
    }
    return true;
  }

  /** Инкремент после хода стороны. */
  addIncrement(color: Color): void {
    this.remaining[color] += this.timeControl.incSec * 1000;
  }

  view(): ClockView {
    return { white: this.remaining.white, black: this.remaining.black };
  }
}