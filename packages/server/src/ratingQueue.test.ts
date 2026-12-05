import { describe, expect, it } from "vitest";
import {
  RATED_MATCH_TIMEOUT_MS,
  RATED_SEARCH_PENALTY_MS,
  RATED_TIME_CONTROL,
  RATED_WEIGHT_LIMIT,
  RatedQueue,
  WINDOW_STEPS_FOR_TEST,
  windowForWait,
} from "./ratingQueue";
import type { RatedQueueEntry, RatedQueueParams } from "./ratingQueue";
import type { ServerMessage } from "./protocol";

/**
 * Юнит-тесты очереди rated (без сети): окна ±200/±400/±600, приоритет по RD,
 * фолбэк на бота master, штраф поиска.
 */

function makeQueue(startNow = 1_000_000) {
  let now = startNow;
  const sent: Array<{ connId: string; msg: ServerMessage }> = [];
  const rooms: Array<{ a: RatedQueueEntry; b: RatedQueueEntry; code: string }> = [];
  const botRooms: Array<{ entry: RatedQueueEntry; code: string }> = [];
  let failRoom = false;
  const queue = new RatedQueue({
    now: () => now,
    notify(connId, msg) {
      sent.push({ connId, msg });
    },
    createRatedRoom(a, b) {
      if (failRoom) return null;
      const code = String(100000 + rooms.length);
      rooms.push({ a, b, code });
      return code;
    },
    createRatedBotRoom(entry) {
      const code = String(999000 + botRooms.length);
      botRooms.push({ entry, code });
      return { code, botLevel: "master" };
    },
  });
  return {
    queue,
    sent,
    rooms,
    botRooms,
    advance(ms: number) {
      now += ms;
    },
    now: () => now,
    setFailRoom(v: boolean) {
      failRoom = v;
    },
  };
}

function player(id: string, rating = 1500, rd = 100): RatedQueueParams {
  return { playerId: id, name: `Игрок ${id}`, rating, ratingDeviation: rd, seasonId: "season-1" };
}

describe("rated_queue: окно поиска", () => {
  it("растёт ±200 → ±400 → ±600 по времени ожидания", () => {
    expect(windowForWait(0)).toBe(200);
    expect(windowForWait(14_999)).toBe(200);
    expect(windowForWait(15_000)).toBe(400);
    expect(windowForWait(29_999)).toBe(400);
    expect(windowForWait(30_000)).toBe(600);
    expect(windowForWait(RATED_MATCH_TIMEOUT_MS)).toBe(600);
  });

  it("единая честная среда: часы 5+3 и лимит веса 36", () => {
    expect(RATED_TIME_CONTROL).toEqual({ baseSec: 300, incSec: 3 });
    expect(RATED_WEIGHT_LIMIT).toBe(36);
  });

  it("ступени окна описаны декларативно", () => {
    expect(WINDOW_STEPS_FOR_TEST.map((s) => s.window)).toEqual([200, 400, 600]);
  });
});

describe("rated_queue: матчинг", () => {
  it("игроки в ±200 спариваются сразу", () => {
    const q = makeQueue();
    const first = q.queue.join("c1", player("a", 1500));
    expect(first.status).toBe("queued");
    const second = q.queue.join("c2", player("b", 1650));
    expect(second.status).toBe("matched");
    expect(q.rooms).toHaveLength(1);
    const matched = q.sent.filter((s) => s.msg.type === "queue_update" && s.msg.status === "matched");
    expect(matched).toHaveLength(2);
  });

  it("разница 300 не спаривает в первые 15 секунд, спаривает после ±400", () => {
    const q = makeQueue();
    q.queue.join("c1", player("a", 1500));
    expect(q.queue.join("c2", player("b", 1800)).status).toBe("queued");
    // 16 секунд — окно выросло до ±400
    q.advance(16_000);
    q.queue.tick();
    expect(q.rooms).toHaveLength(1);
  });

  it("разница 500 спаривается только в окне ±600 (после 30 с)", () => {
    const q = makeQueue();
    q.queue.join("c1", player("a", 1500));
    q.queue.join("c2", player("b", 2000));
    q.advance(20_000);
    q.queue.tick();
    expect(q.rooms).toHaveLength(0);
    q.advance(12_000); // 32 с
    q.queue.tick();
    expect(q.rooms).toHaveLength(1);
  });

  it("разница больше 600 не спаривается никогда", () => {
    const q = makeQueue();
    q.queue.join("c1", player("a", 600));
    q.queue.join("c2", player("b", 1800));
    q.advance(40_000);
    q.queue.tick();
    expect(q.rooms).toHaveLength(0);
  });

  it("приоритет — наименьшая разница RD (при равной разнице рейтинга)", () => {
    const q = makeQueue();
    // Двое ждут: разница рейтинга между ними 280 > окна 200, они не спарены.
    q.queue.join("c1", player("rd-close", 1360, 60)); // |100 − 60| = 40
    q.queue.join("c2", player("rd-far", 1640, 160)); // |100 − 160| = 60
    // Кандидат равноудалён по рейтингу (+140/−140) — решает разница RD.
    const result = q.queue.join("c3", player("cand", 1500, 100));
    expect(result.status).toBe("matched");
    expect(q.rooms).toHaveLength(1);
    expect(q.rooms[0]!.a.playerId).toBe("rd-close");
    expect(q.rooms[0]!.b.playerId).toBe("cand");
  });

  it("один и тот же игрок не спаривается сам с собой (два соединения)", () => {
    const q = makeQueue();
    q.queue.join("c1", player("same", 1500));
    expect(q.queue.join("c2", player("same", 1500)).status).toBe("queued");
    expect(q.rooms).toHaveLength(0);
  });

  it("если комнату создать не удалось — оба остаются в очереди", () => {
    const q = makeQueue();
    q.setFailRoom(true);
    q.queue.join("c1", player("a", 1500));
    const second = q.queue.join("c2", player("b", 1500));
    expect(second.status).toBe("queued");
    expect(q.queue.size()).toBe(2);
  });
});

describe("rated_queue: таймаут и бот", () => {
  it("через 45 секунд — фолбэк на бота master", () => {
    const q = makeQueue();
    q.queue.join("c1", player("a", 1500));
    q.advance(RATED_MATCH_TIMEOUT_MS - 1);
    q.queue.tick();
    expect(q.botRooms).toHaveLength(0);
    q.advance(2);
    const results = q.queue.tick();
    expect(results).toHaveLength(1);
    expect(results[0]!.botLevel).toBe("master");
    const update = q.sent.find((s) => s.msg.type === "queue_update" && s.msg.status === "bot_game");
    expect(update).toBeTruthy();
    expect(q.queue.size()).toBe(0);
  });

  it("queue_update расширения окна приходят клиенту", () => {
    const q = makeQueue();
    q.queue.join("c1", player("a", 1500));
    q.advance(16_000);
    q.queue.tick();
    const windows = q.sent
      .filter((s) => s.msg.type === "queue_update" && s.msg.status === "queued")
      .map((s) => (s.msg as Extract<ServerMessage, { type: "queue_update" }>).window);
    expect(windows).toContain(400);
  });
});

describe("rated_queue: отмена и штраф поиска", () => {
  it("cancel убирает из очереди и шлёт cancelled", () => {
    const q = makeQueue();
    q.queue.join("c1", player("a", 1500));
    expect(q.queue.cancel("c1")).toBe(true);
    expect(q.queue.size()).toBe(0);
    const last = q.sent.at(-1)!;
    expect(last.msg).toMatchObject({ type: "queue_update", status: "cancelled" });
  });

  it("штраф 2 минуты блокирует повторный поиск", () => {
    const q = makeQueue();
    const until = q.queue.applyPenalty("a");
    expect(until).toBe(q.now() + RATED_SEARCH_PENALTY_MS);
    const blocked = q.queue.join("c1", player("a", 1500));
    expect(blocked.status).toBe("blocked");
    if (blocked.status === "blocked") {
      expect(blocked.until).toBe(until);
      expect(blocked.message).toContain("с");
    }
    q.advance(RATED_SEARCH_PENALTY_MS + 1);
    const ok = q.queue.join("c1", player("a", 1500));
    expect(ok.status).toBe("queued");
  });

  it("штраф одного игрока не блокирует другого", () => {
    const q = makeQueue();
    q.queue.applyPenalty("a");
    expect(q.queue.isBlocked("a")).toBe(true);
    expect(q.queue.isBlocked("b")).toBe(false);
  });

  it("повторный вход того же соединения идемпотентен", () => {
    const q = makeQueue();
    q.queue.join("c1", player("a", 1500));
    q.queue.join("c1", player("a", 1500));
    expect(q.queue.size()).toBe(1);
  });
});
