import type { BotLevel } from "@arsenal/bot";
import type { ServerConfig, TimeControl } from "./config";
import type { ServerMessage } from "./protocol";

/**
 * Матчмейкинг casual (часть 3, без рейтинга):
 * - очередь по ключу (mode, timeControl); первый подходящий соперник;
 * - таймаут поиска (45 с по умолчанию) → комната с ботом (packages/bot);
 * - queue_cancel — выход из очереди.
 */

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
  /** Создать комнату для спаренных игроков; вернуть код или null. */
  createMatchedRoom(a: QueuedPlayer, b: QueuedPlayer): string | null;
  /** Создать комнату «человек + бот» по таймауту поиска. */
  createBotRoom(entry: QueuedPlayer): { code: string; botLevel: BotLevel } | null;
}

function queueKey(mode: string, tc: TimeControl): string {
  return `${mode}|${tc.baseSec}|${tc.incSec}`;
}

/**
 * «Подходящий уровень» бота при отсутствии рейтинга — эвристика по времени:
 * блиц слабее, классика сильнее. Детерминированно (тестируемость).
 */
export function fallbackBotLevel(tc: TimeControl): BotLevel {
  if (tc.baseSec <= 120) return "novice";
  if (tc.baseSec <= 420) return "casual";
  return "tactician";
}

export class Matchmaker {
  private readonly queues = new Map<string, QueuedPlayer[]>();

  constructor(
    private readonly cfg: ServerConfig,
    private readonly deps: MatchmakerDeps,
  ) {}

  join(connId: string, params: QueueParams): { status: "queued" | "matched"; code?: string; position?: number } {
    // Перевход в очередь: старый entry сбрасываем молча.
    this.removeEntry(connId, false);
    const entry: QueuedPlayer = { connId, ...params, joinedAt: this.deps.now() };
    const key = queueKey(params.mode, params.timeControl);
    const queue = this.queues.get(key) ?? [];
    const idx = queue.findIndex((e) => e.connId !== connId);
    if (idx >= 0) {
      const other = queue[idx]!;
      queue.splice(idx, 1);
      if (queue.length === 0) this.queues.delete(key);
      // Первый в очереди играет белыми: other — создатель комнаты.
      const code = this.deps.createMatchedRoom(other, entry);
      if (code) {
        this.deps.notify(connId, { type: "queue_update", status: "matched", code });
        this.deps.notify(other.connId, { type: "queue_update", status: "matched", code });
        return { status: "matched", code };
      }
      // Комната не создалась — падаем в обычную очередь.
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

  /** Убрать из очереди (при дисконнекте — молча). */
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

  /** Свип таймаутов: кто прождал matchTimeoutMs — уходит к боту. */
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

  queuedCount(): number {
    let n = 0;
    for (const queue of this.queues.values()) n += queue.length;
    return n;
  }
}