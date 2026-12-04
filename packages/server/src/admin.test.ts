import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startServer, type StartedServer } from "./wsServer";
import { RatingService } from "./ratingService";
import { adminKeyFromHeaders } from "./admin";

/**
 * Админ-API (часть 4): защита ADMIN_KEY, создание/завершение сезонов,
 * лидерборд. Проверяем настоящим HTTP против поднятого сервера.
 */

function httpUrl(server: StartedServer, path: string): string {
  return `http://127.0.0.1:${server.port}${path}`;
}

describe("Админ-API: маршруты и защита", () => {
  let server: StartedServer;
  const ADMIN_KEY = "test-admin-key-123";

  beforeAll(async () => {
    server = await startServer({
      config: { port: 0, tickMs: 50, adminKey: ADMIN_KEY },
      logger: () => {},
    });
  });

  afterAll(async () => {
    await server.close();
  });

  it("без ключа — 401; с неверным — 401", async () => {
    const noKey = await fetch(httpUrl(server, "/admin/leaderboard"));
    expect(noKey.status).toBe(401);
    const badKey = await fetch(httpUrl(server, "/admin/leaderboard"), {
      headers: { "x-admin-key": "wrong" },
    });
    expect(badKey.status).toBe(401);
    const badBearer = await fetch(httpUrl(server, "/admin/leaderboard"), {
      headers: { authorization: "Bearer wrong" },
    });
    expect(badBearer.status).toBe(401);
  });

  it("существующий /healthz не затронут", async () => {
    const res = await fetch(httpUrl(server, "/healthz"));
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("ok");
  });

  it("GET /admin/leaderboard: топ пуст на старте, но формат корректный", async () => {
    const res = await fetch(httpUrl(server, "/admin/leaderboard"), {
      headers: { "x-admin-key": ADMIN_KEY },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.ok).toBe(true);
    expect(Array.isArray(body.top)).toBe(true);
    expect(body.season).toBeTruthy();
  });

  it("POST /admin/season/create: создаёт сезон, старый закрывается", async () => {
    const before = server.ratings.currentSeason();
    const res = await fetch(httpUrl(server, "/admin/season/create"), {
      method: "POST",
      headers: { "x-admin-key": ADMIN_KEY, "content-type": "application/json" },
      body: JSON.stringify({ name: "Сезон 2: Весна 2026", durationDays: 60 }),
    });
    expect(res.status).toBe(201);
    const body = (await res.json()) as { ok: boolean; season: { id: string; name: string; active: boolean; endDate: string } };
    expect(body.ok).toBe(true);
    expect(body.season.name).toBe("Сезон 2: Весна 2026");
    expect(body.season.active).toBe(true);
    expect(body.season.endDate > new Date().toISOString()).toBe(true);
    const old = server.ratings.listSeasons().find((s) => s.id === before.id);
    expect(old?.active).toBe(false);
  });

  it("POST /admin/season/create: durationDays обязателен и валиден", async () => {
    const missing = await fetch(httpUrl(server, "/admin/season/create"), {
      method: "POST",
      headers: { "x-admin-key": ADMIN_KEY },
      body: JSON.stringify({ name: "Без длительности" }),
    });
    expect(missing.status).toBe(400);
    const negative = await fetch(httpUrl(server, "/admin/season/create"), {
      method: "POST",
      headers: { "x-admin-key": ADMIN_KEY },
      body: JSON.stringify({ durationDays: -5 }),
    });
    expect(negative.status).toBe(400);
  });

  it("POST /admin/season/end: награды + мягкий сброс, новый сезон активен", async () => {
    server.ratings.applyRatedGame({
      roomId: "admin-r1",
      whiteId: "admin-alice",
      blackId: "admin-bob",
      names: { white: "Алиса", black: "Боб" },
      result: "white",
      reason: "checkmate",
      catalogVersion: "2.0-mvp",
      replay: [],
      finalStateJson: null,
    });
    const seasonId = server.ratings.currentSeason().id;
    const res = await fetch(httpUrl(server, "/admin/season/end"), {
      method: "POST",
      headers: { "x-admin-key": ADMIN_KEY, "content-type": "application/json" },
      body: JSON.stringify({ seasonId, next: { name: "Сезон 3", durationDays: 60 } }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      ok: boolean;
      season: { id: string; active: boolean };
      next: { id: string; active: boolean };
      rewards: unknown[];
    };
    expect(body.ok).toBe(true);
    expect(body.season.active).toBe(false);
    expect(body.next.active).toBe(true);
    expect(server.ratings.currentSeason().id).toBe(body.next.id);
  });

  it("POST /admin/season/end: неизвестный сезон — 500 с сообщением", async () => {
    const res = await fetch(httpUrl(server, "/admin/season/end"), {
      method: "POST",
      headers: { "x-admin-key": ADMIN_KEY },
      body: JSON.stringify({ seasonId: "нет-такого" }),
    });
    expect(res.status).toBe(500);
    const body = (await res.json()) as { ok: boolean; error: string };
    expect(body.ok).toBe(false);
    expect(body.error).toContain("не найден");
  });

  it("POST /admin/rating/period: массовый пересчёт RD", async () => {
    const res = await fetch(httpUrl(server, "/admin/rating/period"), {
      method: "POST",
      headers: { "x-admin-key": ADMIN_KEY },
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; period: number; updated: number };
    expect(body.ok).toBe(true);
    expect(body.period).toBeGreaterThanOrEqual(0);
    expect(typeof body.updated).toBe("number");
  });

  it("GET /admin/leaderboard?seasonId= — сезонный фильтр и limit", async () => {
    const season = server.ratings.currentSeason();
    const res = await fetch(httpUrl(server, `/admin/leaderboard?seasonId=${season.id}&limit=10`), {
      headers: { "x-admin-key": ADMIN_KEY },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; top: unknown[]; count: number };
    expect(body.ok).toBe(true);
    expect(body.top.length).toBeLessThanOrEqual(10);
    expect(body.count).toBe(body.top.length);
  });

  it("неизвестный админ-маршрут — 404", async () => {
    const res = await fetch(httpUrl(server, "/admin/unknown"), {
      headers: { "x-admin-key": ADMIN_KEY },
    });
    expect(res.status).toBe(404);
  });

  it("ADMIN_KEY читается из заголовков в двух формах", () => {
    expect(adminKeyFromHeaders({ "x-admin-key": "abc" })).toBe("abc");
    expect(adminKeyFromHeaders({ authorization: "Bearer abc" })).toBe("abc");
    expect(adminKeyFromHeaders({})).toBeNull();
  });
});

describe("Админ-API: выключен без ADMIN_KEY", () => {
  it("без ADMIN_KEY админка отвечает 404 (не светит наружу)", async () => {
    const server = await startServer({ config: { port: 0, tickMs: 50 }, logger: () => {} });
    try {
      const res = await fetch(httpUrl(server, "/admin/leaderboard"), {
        headers: { "x-admin-key": "anything" },
      });
      expect(res.status).toBe(404);
    } finally {
      await server.close();
    }
  });

  it("RatingService по умолчанию — «Сезон 1» с 60 днями", () => {
    const service = new RatingService();
    const season = service.currentSeason();
    expect(season.name).toContain("Сезон 1");
    const days = (new Date(season.endDate).getTime() - new Date(season.startDate).getTime()) / 86_400_000;
    expect(days).toBeCloseTo(60, 6);
  });
});
