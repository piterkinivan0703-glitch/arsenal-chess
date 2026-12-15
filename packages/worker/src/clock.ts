import type { Color } from "@arsenal/rules-engine";
import type { TimeControl } from "./config";

export interface ClockView {
  white: number;
  black: number;
}

export interface SerializedClock {
  timeControl: TimeControl;
  remaining: Record<Color, number>;
  lastTick: number;
}

/**
 * Серверные часы партии (поддерживают сериализацию для DO storage / гибернации).
 */
export class GameClock {
  private readonly remaining: Record<Color, number>;
  private lastTick: number;

  constructor(
    readonly timeControl: TimeControl,
    now: number,
    initial?: { remaining: Record<Color, number>; lastTick: number },
  ) {
    if (initial) {
      this.remaining = { white: initial.remaining.white, black: initial.remaining.black };
      this.lastTick = initial.lastTick;
    } else {
      const baseMs = timeControl.baseSec * 1000;
      this.remaining = { white: baseMs, black: baseMs };
      this.lastTick = now;
    }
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

  /** Сдвинуть начало отсчёта, не списывая время во время отключения. */
  resume(now: number): void {
    this.lastTick = Math.max(this.lastTick, now);
  }

  /** Прогнозируемый остаток стороны хода на момент `now` без мутации. */
  projectedRemaining(now: number, turn: Color): number {
    const elapsed = Math.max(0, now - this.lastTick);
    return Math.max(0, this.remaining[turn] - elapsed);
  }

  /** Инкремент после хода стороны. */
  addIncrement(color: Color): void {
    this.remaining[color] += this.timeControl.incSec * 1000;
  }

  view(): ClockView {
    return { white: this.remaining.white, black: this.remaining.black };
  }

  serialize(): SerializedClock {
    return {
      timeControl: { ...this.timeControl },
      remaining: { ...this.remaining },
      lastTick: this.lastTick,
    };
  }

  static restore(data: SerializedClock): GameClock {
    return new GameClock(data.timeControl, data.lastTick, {
      remaining: data.remaining,
      lastTick: data.lastTick,
    });
  }
}
