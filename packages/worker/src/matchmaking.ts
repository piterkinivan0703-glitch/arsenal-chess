import type { BotLevel } from "@arsenal/bot";
import type { WorkerConfig, TimeControl } from "./config";
import type { ServerMessage } from "./protocol";

export interface QueueParams {
  mode: "casual";
  timeControl: TimeControl;
  limit: number;
  name: string;
}

export interface QueuedPlayer extends QueueParams {
  connId: string;
  joinedAt: number;
}

export interface MatchmakerDeps {
  now(): number;
  notify(connId: string, msg: ServerMessage): void;
  createMatchedRoom(a: QueuedPlayer, b: QueuedPlayer): string | null;
  createBotRoom(entry: QueuedPlayer): { code: string; botLevel: BotLevel } | null;
}

function queueKey(mode: string, tc: TimeControl): string {
  return `${mode}|${tc.baseSec}|${tc.incSec}`;
}

export function fallbackBotLevel(tc: TimeControl): BotLevel {
  if (tc.baseSec <= 120) return "novice";
  if (tc.baseSec <= 420) return "casual";
  return "tactician";
}

export class Matchmaker {
  private readonly queues = new Map<string, QueuedPlayer[]>();

  constructor(
    private readonly cfg: Pick<WorkerConfig, "matchTimeoutMs">,
    private readonly deps: MatchmakerDeps,
  ) {}

  join(connId: string, params: QueueParams): { status: "queued" | "matched"; code?: string; position?: number } {
    this.removeEntry(connId, false);
    const entry: QueuedPlayer = { connId, ...params, joinedAt: this.deps.now() };
    const key = queueKey(params.mode, params.timeControl);
    const queue = this.queues.get(key) ?? [];
    const idx = queue.findIndex((e) => e.connId !== connId);
    if (idx >= 0) {
      const other = queue[idx]!;
      queue.splice(idx, 1);
      if (queue.length === 0) this.queues.delete(key);
      const code = this.deps.createMatchedRoom(other, entry);
      if (code) {
        this.deps.notify(connId, { type: "queue_update", status: "matched", code });
        this.deps.notify(other.connId, { type: "queue_update", status: "matched", code });
        return { status: "matched", code };
      }
    }
    queue.push(entry);
    this.queues.set(key, queue);
    this.deps.notify(connId, {
      type: "queue_update",
      status: "queued",
      position: queue.length,
      waitedMs: 0,
    });
    return { status: "queued", position: queue.length };
  }

  cancel(connId: string): boolean {
    return this.removeEntry(connId, true);
  }

  removeEntry(connId: string, notify: boolean): boolean {
    for (const [key, queue] of [...this.queues]) {
      const idx = queue.findIndex((e) => e.connId === connId);
      if (idx >= 0) {
        queue.splice(idx, 1);
        if (queue.length === 0) this.queues.delete(key);
        if (notify) this.deps.notify(connId, { type: "queue_update", status: "cancelled" });
        return true;
      }
    }
    return false;
  }

  tick(): void {
    const now = this.deps.now();
    for (const [key, queue] of [...this.queues]) {
      const expired = queue.filter((e) => now - e.joinedAt >= this.cfg.matchTimeoutMs);
      for (const entry of expired) {
        const current = this.queues.get(key);
        if (!current) break;
        const idx = current.indexOf(entry);
        if (idx >= 0) current.splice(idx, 1);
        const result = this.deps.createBotRoom(entry);
        if (result) {
          this.deps.notify(entry.connId, {
            type: "queue_update",
            status: "bot_game",
            botLevel: result.botLevel,
            code: result.code,
          });
        } else {
          this.deps.notify(entry.connId, {
            type: "error",
            code: "QUEUE_FAILED",
            message: "Не удалось создать партию с ботом. Попробуйте ещё раз.",
          });
        }
      }
      const left = this.queues.get(key);
      if (left && left.length === 0) this.queues.delete(key);
    }
  }

  nextAlarmAt(): number | null {
    let earliest: number | null = null;
    for (const queue of this.queues.values()) {
      for (const entry of queue) {
        const at = entry.joinedAt + this.cfg.matchTimeoutMs;
        if (earliest === null || at < earliest) earliest = at;
      }
    }
    return earliest;
  }

  queuedCount(): number {
    let n = 0;
    for (const queue of this.queues.values()) n += queue.length;
    return n;
  }

  serialize(): Array<[string, QueuedPlayer[]]> {
    return [...this.queues.entries()].map(([k, v]) => [k, [...v]]);
  }

  restore(entries: Array<[string, QueuedPlayer[]]>): void {
    this.queues.clear();
    for (const [k, v] of entries) {
      if (v.length > 0) this.queues.set(k, [...v]);
    }
  }
}
