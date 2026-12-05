import type { BotLevel } from "@arsenal/bot";
import type { ServerMessage } from "./protocol";

export const RATED_TIME_CONTROL = Object.freeze({ baseSec: 300, incSec: 3 });
export const RATED_WEIGHT_LIMIT = 36;
export const RATED_MATCH_TIMEOUT_MS = 45_000;
export const RATED_BOT_LEVEL: BotLevel = "master";
export const RATED_SEARCH_PENALTY_MS = 120_000;
export const RATED_INITIAL_WINDOW = 200;

export const RATED_WINDOW_STEPS: ReadonlyArray<{ afterMs: number; window: number }> = [
  { afterMs: 0, window: 200 },
  { afterMs: 15_000, window: 400 },
  { afterMs: 30_000, window: 600 },
];

export const WINDOW_STEPS_FOR_TEST = RATED_WINDOW_STEPS;

export function windowForWait(waitedMs: number): number {
  let window = RATED_INITIAL_WINDOW;
  for (const step of RATED_WINDOW_STEPS) {
    if (waitedMs >= step.afterMs) window = step.window;
  }
  return window;
}

export interface RatedQueueParams {
  playerId: string;
  name: string;
  rating: number;
  ratingDeviation: number;
  seasonId: string;
}

export interface RatedQueueEntry extends RatedQueueParams {
  connId: string;
  joinedAt: number;
  initialWindow: number;
}

export interface RatedMatchmakerDeps {
  now(): number;
  notify(connId: string, msg: ServerMessage): void;
  createRatedRoom(a: RatedQueueEntry, b: RatedQueueEntry): string | null;
  createRatedBotRoom(entry: RatedQueueEntry): { code: string; botLevel: BotLevel } | null;
  matchTimeoutMs?: number;
}

export type RatedJoinResult =
  | { status: "matched"; code: string }
  | { status: "queued"; position: number }
  | { status: "blocked"; until: number; message: string };

export interface RatedQueueState {
  entries: RatedQueueEntry[];
}

export class RatedQueue {
  private readonly entries: RatedQueueEntry[] = [];
  private readonly penalties = new Map<string, number>();
  private readonly connPlayers = new Map<string, string>();

  constructor(private readonly deps: RatedMatchmakerDeps) {}

  private timeoutMs(): number {
    return this.deps.matchTimeoutMs ?? RATED_MATCH_TIMEOUT_MS;
  }

  join(connId: string, params: RatedQueueParams): RatedJoinResult {
    this.remove(connId, false);
    const now = this.deps.now();
    const blockedUntil = this.penalties.get(params.playerId) ?? 0;
    if (now < blockedUntil) {
      const seconds = Math.ceil((blockedUntil - now) / 1000);
      return {
        status: "blocked",
        until: blockedUntil,
        message: `Поиск рейтинговой игры недоступен ещё ${seconds} с после выхода из партии.`,
      };
    }
    const entry: RatedQueueEntry = {
      ...params,
      connId,
      joinedAt: now,
      initialWindow: RATED_INITIAL_WINDOW,
    };

    const match = this.findMatch(entry, now);
    if (match) {
      const idx = this.entries.indexOf(match);
      if (idx >= 0) this.entries.splice(idx, 1);
      const code = this.deps.createRatedRoom(match, entry);
      if (code) {
        this.connPlayers.delete(match.connId);
        this.connPlayers.delete(connId);
        this.deps.notify(entry.connId, { type: "queue_update", status: "matched", code });
        this.deps.notify(match.connId, { type: "queue_update", status: "matched", code });
        return { status: "matched", code };
      }
      if (!this.entries.includes(match)) this.entries.push(match);
    }

    this.entries.push(entry);
    this.connPlayers.set(connId, params.playerId);
    this.deps.notify(connId, {
      type: "queue_update",
      status: "queued",
      position: this.entries.length,
      waitedMs: 0,
      window: RATED_INITIAL_WINDOW,
    });
    return { status: "queued", position: this.entries.length };
  }

  findMatch(candidate: RatedQueueEntry, now: number): RatedQueueEntry | null {
    const candidateWindow = windowForWait(now - candidate.joinedAt);
    let best: RatedQueueEntry | null = null;
    let bestDiff = Number.POSITIVE_INFINITY;
    for (const other of this.entries) {
      if (other.connId === candidate.connId) continue;
      if (other.playerId === candidate.playerId) continue;
      const otherWindow = windowForWait(now - other.joinedAt);
      const window = Math.min(candidateWindow, otherWindow);
      const ratingDiff = Math.abs(candidate.rating - other.rating);
      if (ratingDiff > window) continue;
      const rdDiff = Math.abs(candidate.ratingDeviation - other.ratingDeviation);
      if (
        rdDiff < bestDiff ||
        (rdDiff === bestDiff && best && ratingDiff < Math.abs(candidate.rating - best.rating))
      ) {
        best = other;
        bestDiff = rdDiff;
      }
    }
    return best;
  }

  cancel(connId: string): boolean {
    return this.remove(connId, true);
  }

  remove(connId: string, notify: boolean): boolean {
    const idx = this.entries.findIndex((e) => e.connId === connId);
    this.connPlayers.delete(connId);
    if (idx < 0) return false;
    this.entries.splice(idx, 1);
    if (notify) this.deps.notify(connId, { type: "queue_update", status: "cancelled" });
    return true;
  }

  wasQueued(connId: string): boolean {
    return this.connPlayers.has(connId);
  }

  applyPenalty(playerId: string, durationMs = RATED_SEARCH_PENALTY_MS): number {
    const until = this.deps.now() + durationMs;
    const current = this.penalties.get(playerId) ?? 0;
    const next = Math.max(current, until);
    this.penalties.set(playerId, next);
    return next;
  }

  penaltyUntil(playerId: string): number {
    return this.penalties.get(playerId) ?? 0;
  }

  isBlocked(playerId: string): boolean {
    return this.deps.now() < this.penaltyUntil(playerId);
  }

  tick(): Array<{ entry: RatedQueueEntry; botLevel: BotLevel }> {
    const now = this.deps.now();
    const botGames: Array<{ entry: RatedQueueEntry; botLevel: BotLevel }> = [];
    const timeout = this.timeoutMs();

    for (const entry of [...this.entries]) {
      if (!this.entries.includes(entry)) continue;
      const other = this.findMatch(entry, now);
      if (!other) continue;
      const idx = this.entries.indexOf(other);
      if (idx >= 0) this.entries.splice(idx, 1);
      const code = this.deps.createRatedRoom(other, entry);
      if (code) {
        this.entries.splice(this.entries.indexOf(entry), 1);
        this.connPlayers.delete(entry.connId);
        this.connPlayers.delete(other.connId);
        this.deps.notify(entry.connId, { type: "queue_update", status: "matched", code });
        this.deps.notify(other.connId, { type: "queue_update", status: "matched", code });
      } else if (!this.entries.includes(other)) {
        this.entries.push(other);
      }
    }

    for (const entry of [...this.entries]) {
      const waited = now - entry.joinedAt;
      if (waited >= timeout) {
        const idx = this.entries.indexOf(entry);
        if (idx >= 0) this.entries.splice(idx, 1);
        this.connPlayers.delete(entry.connId);
        const result = this.deps.createRatedBotRoom(entry);
        if (result) {
          this.deps.notify(entry.connId, {
            type: "queue_update",
            status: "bot_game",
            botLevel: result.botLevel,
            code: result.code,
          });
          botGames.push({ entry, botLevel: result.botLevel });
        } else {
          this.deps.notify(entry.connId, {
            type: "error",
            code: "QUEUE_FAILED",
            message: "Не удалось создать рейтинговую партию с ботом. Попробуйте ещё раз.",
          });
        }
        continue;
      }
      const window = windowForWait(waited);
      if (window !== entry.initialWindow) {
        entry.initialWindow = window;
        this.deps.notify(entry.connId, {
          type: "queue_update",
          status: "queued",
          position: this.entries.indexOf(entry) + 1,
          waitedMs: waited,
          window,
        });
      }
    }
    return botGames;
  }

  nextAlarmAt(): number | null {
    const timeout = this.timeoutMs();
    let earliest: number | null = null;
    for (const entry of this.entries) {
      const expireAt = entry.joinedAt + timeout;
      if (earliest === null || expireAt < earliest) earliest = expireAt;
      for (const step of RATED_WINDOW_STEPS) {
        if (step.window > entry.initialWindow) {
          const stepAt = entry.joinedAt + step.afterMs;
          if (earliest === null || stepAt < earliest) earliest = stepAt;
        }
      }
    }
    return earliest;
  }

  state(): RatedQueueState {
    return { entries: [...this.entries] };
  }

  size(): number {
    return this.entries.length;
  }

  serialize(): { entries: RatedQueueEntry[]; penalties: Array<[string, number]> } {
    const now = this.deps.now();
    const activePenalties: Array<[string, number]> = [];
    for (const [k, v] of this.penalties) {
      if (v > now) activePenalties.push([k, v]);
    }
    return { entries: [...this.entries], penalties: activePenalties };
  }

  restore(data: { entries: RatedQueueEntry[]; penalties: Array<[string, number]> }): void {
    this.entries.length = 0;
    this.connPlayers.clear();
    this.penalties.clear();
    for (const e of data.entries) {
      this.entries.push(e);
      this.connPlayers.set(e.connId, e.playerId);
    }
    for (const [k, v] of data.penalties) {
      this.penalties.set(k, v);
    }
  }
}
