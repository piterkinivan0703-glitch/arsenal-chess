/**
 * Очередь рейтинговых партий (rated_queue).
 *
 * ОТДЕЛЬНАЯ от casual-очереди Matchmaker (запрет этапа: casual-матчмейкинг не
 * трогаем). Правила:
 *
 * - один лимит веса и одни часы: вес 36, 5+3. Клиент не может их изменить;
 * - матчинг по близости рейтинга: окно растёт ступенями
 *   0–15 с: ±200 → 15–30 с: ±400 → 30–45 с: ±600;
 * - внутри окна приоритет — наименьшая разница RD (уверенные в себе игроки
 *   встречаются с уверенными; «новичок» с RD 350 ждёт чуть дольше);
 * - на 45-й секунде — фолбэк на бота уровня master;
 * - штраф поиска: после выхода/сдачи из рейтинговой партии 2 минуты нельзя
 *   искать (searchBlockedUntil).
 *
 * Класс детерминирован: время приходит через deps.now(), действия — через deps.
 */

import type { BotLevel } from "@arsenal/bot";
import type { ServerMessage } from "./protocol";

/** Единая честная среда рейтинга: только такие часы и лимит. */
export const RATED_TIME_CONTROL = Object.freeze({ baseSec: 300, incSec: 3 });
export const RATED_WEIGHT_LIMIT = 36;
export const RATED_MATCH_TIMEOUT_MS = 45_000;
export const RATED_BOT_LEVEL: BotLevel = "master";
/** Штраф поиска после выхода из рейтинговой партии. */
export const RATED_SEARCH_PENALTY_MS = 120_000;
/** Стартовое окно поиска по рейтингу. */
export const RATED_INITIAL_WINDOW = 200;

/** Ступени расширения окна: [порог времени от старта, ±рейтинг]. */
export const RATED_WINDOW_STEPS: ReadonlyArray<{ afterMs: number; window: number }> = [
  { afterMs: 0, window: 200 },
  { afterMs: 15_000, window: 400 },
  { afterMs: 30_000, window: 600 },
];

/** Алиас ступеней для тестов (не для прод-кода). */
export const WINDOW_STEPS_FOR_TEST = RATED_WINDOW_STEPS;

/** Окно поиска для прождавшего waitedMs. */
export function windowForWait(waitedMs: number): number {
  let window = RATED_INITIAL_WINDOW;
  for (const step of RATED_WINDOW_STEPS) {
    if (waitedMs >= step.afterMs) window = step.window;
  }
  return window;
}

export interface RatedQueueParams {
  /** Стабильный id рейтинга. */
  playerId: string;
  name: string;
  rating: number;
  ratingDeviation: number;
  seasonId: string;
}

export interface RatedQueueEntry extends RatedQueueParams {
  connId: string;
  joinedAt: number;
  /** Снимок окна на момент входа (для queue_update клиенту). */
  initialWindow: number;
}

export interface RatedMatchmakerDeps {
  now(): number;
  notify(connId: string, msg: ServerMessage): void;
  /** Создать рейтинговую комнату для двух игроков; null — не удалось. */
  createRatedRoom(a: RatedQueueEntry, b: RatedQueueEntry): string | null;
  /** Создать комнату «человек + бот master» по таймауту. */
  createRatedBotRoom(entry: RatedQueueEntry): { code: string; botLevel: BotLevel } | null;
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
  /** playerId → момент, до которого поиск запрещён (штраф). */
  private readonly penalties = new Map<string, number>();
  /** connId → playerId, чтобы снимать штраф при отключении. */
  private readonly connPlayers = new Map<string, string>();

  constructor(private readonly deps: RatedMatchmakerDeps) {}

  /**
   * Поставить в очередь. Повторный вход того же соединения — идемпотентен
   * (старая запись заменяется). Штраф поиска блокирует вход.
   */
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
      // Комната не создалась — оба падают в обычную очередь.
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

  /**
   * Подходящий соперник: рейтинг в окне обоих, затем — минимальная
   * суммарная разница RD (приоритет «наименьшая разница RD»).
   */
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
      // Равные RD — решаем по разнице рейтинга (детерминированно).
      if (rdDiff < bestDiff || (rdDiff === bestDiff && best && ratingDiff < Math.abs(candidate.rating - best.rating))) {
        best = other;
        bestDiff = rdDiff;
      }
    }
    return best;
  }

  /** Выйти из очереди вручную (без штрафа). */
  cancel(connId: string): boolean {
    return this.remove(connId, true);
  }

  /** Молча убрать запись (дисконнект, вход в комнату). */
  remove(connId: string, notify: boolean): boolean {
    const idx = this.entries.findIndex((e) => e.connId === connId);
    this.connPlayers.delete(connId);
    if (idx < 0) return false;
    this.entries.splice(idx, 1);
    if (notify) this.deps.notify(connId, { type: "queue_update", status: "cancelled" });
    return true;
  }

  /** Был ли игрок в очереди (для назначения штрафа при выходе из партии). */
  wasQueued(connId: string): boolean {
    return this.connPlayers.has(connId);
  }

  /**
   * Штраф поиска (выход/сдача из рейтинговой партии): следующие 2 минуты
   * поиск недоступен. Возвращает момент окончания штрафа.
   */
  applyPenalty(playerId: string, durationMs = RATED_SEARCH_PENALTY_MS): number {
    const until = this.deps.now() + durationMs;
    const current = this.penalties.get(playerId) ?? 0;
    const next = Math.max(current, until);
    this.penalties.set(playerId, next);
    return next;
  }

  /** Момент окончания штрафа (0 — штрафа нет). */
  penaltyUntil(playerId: string): number {
    return this.penalties.get(playerId) ?? 0;
  }

  isBlocked(playerId: string): boolean {
    return this.deps.now() < this.penaltyUntil(playerId);
  }

  /**
   * Периодический свип: расширяет окна (queue_update), на таймауте 45 с
   * отправляет игрока к боту master. Экспортирует возвращённые записи —
   * вызывающий связывает их с комнатой.
   */
  tick(): Array<{ entry: RatedQueueEntry; botLevel: BotLevel }> {
    const now = this.deps.now();
    const botGames: Array<{ entry: RatedQueueEntry; botLevel: BotLevel }> = [];

    // 1) Повторная попытка спарить «долгих» с новыми окнами.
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

    // 2) Таймаут → бот. 3) Всем ждущим — актуальное окно/время.
    for (const entry of [...this.entries]) {
      const waited = now - entry.joinedAt;
      if (waited >= RATED_MATCH_TIMEOUT_MS) {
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

  /** Снимок очереди (тесты/админка). */
  state(): RatedQueueState {
    return { entries: [...this.entries] };
  }

  size(): number {
    return this.entries.length;
  }
}
