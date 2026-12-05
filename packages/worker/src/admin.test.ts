import { env, SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { adminKeyFromHeaders } from "./admin";
import { D1Store } from "./d1";
import { originAllowed } from "./index";
import worker from "./index";
import { RatingService } from "./ratingService";

const ADMIN_KEY = "test-admin-key-123";

describe("Админ-API и HTTP-роутер Worker", () => {
  it("без ключа — 401; с неверным — 401", async () => {
    const noKey = await SELF.fetch("https://example.com/admin/leaderboard");
    expect(noKey.status).toBe(401);
    const badKey = await SELF.fetch("https://example.com/admin/leaderboard", {
      headers: { "x-admin-key": "wrong" },
    });
    expect(badKey.status).toBe(401);
    const badBearer = await SELF.fetch("https://example.com/admin/leaderboard", {
      headers: { authorization: "Bearer wrong" },
    });
    expect(badBearer.status).toBe(401);
  });

  it("существующий /healthz и /api/leaderboard работают", async () => {
    const res = await SELF.fetch("https://example.com/healthz");
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("ok");

    const lb = await SELF.fetch("https://example.com/api/leaderboard");
    expect(lb.status).toBe(200);
    const body = (await lb.json()) as { ok: boolean; top: unknown[]; season: unknown };
    expect(body.ok).toBe(true);
    expect(Array.isArray(body.top)).toBe(true);
    expect(body.season).toBeTruthy();
  });

  it("GET /admin/leaderboard: формат корректный", async () => {
    const res = await SELF.fetch("https://example.com/admin/leaderboard", {
      headers: { "x-admin-key": ADMIN_KEY },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.ok).toBe(true);
    expect(Array.isArray(body.top)).toBe(true);
    expect(body.season).toBeTruthy();
  });

  it("POST /admin/season/create: создаёт сезон, старый закрывается", async () => {
    const store = new D1Store(env.DB);
    const before = await store.ensureSeason(true);
    const res = await SELF.fetch("https://example.com/admin/season/create", {
      method: "POST",
      headers: { "x-admin-key": ADMIN_KEY, "content-type": "application/json" },
      body: JSON.stringify({ name: "Сезон 2: Весна 2026", durationDays: 60 }),
    });
    expect(res.status).toBe(201);
    const body = (await res.json()) as {
      ok: boolean;
      season: { id: string; name: string; active: boolean; endDate: string };
    };
    expect(body.ok).toBe(true);
    expect(body.season.name).toBe("Сезон 2: Весна 2026");
    expect(body.season.active).toBe(true);
    expect(body.season.endDate > new Date().toISOString()).toBe(true);
    const seasons = await store.listSeasons();
    const old = seasons.find((s) => s.id === before.id);
    expect(old?.active).toBe(false);
  });

  it("POST /admin/season/create: durationDays обязателен и валиден", async () => {
    const missing = await SELF.fetch("https://example.com/admin/season/create", {
      method: "POST",
      headers: { "x-admin-key": ADMIN_KEY },
      body: JSON.stringify({ name: "Без длительности" }),
    });
    expect(missing.status).toBe(400);
    const negative = await SELF.fetch("https://example.com/admin/season/create", {
      method: "POST",
      headers: { "x-admin-key": ADMIN_KEY },
      body: JSON.stringify({ durationDays: -5 }),
    });
    expect(negative.status).toBe(400);
  });

  it("POST /admin/season/end: награды + мягкий сброс, новый сезон активен", async () => {
    const store = new D1Store(env.DB);
    const { persist } = await store.computeAndQueueRatedGame({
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
    await persist();
    const seasonId = (await store.ensureSeason(true)).id;
    const res = await SELF.fetch("https://example.com/admin/season/end", {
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
    expect((await store.ensureSeason(true)).id).toBe(body.next.id);
  });

  it("POST /admin/season/end: неизвестный сезон — 500 с сообщением", async () => {
    const res = await SELF.fetch("https://example.com/admin/season/end", {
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
    const res = await SELF.fetch("https://example.com/admin/rating/period", {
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
    const store = new D1Store(env.DB);
    const season = await store.ensureSeason(true);
    const res = await SELF.fetch(
      `https://example.com/admin/leaderboard?seasonId=${season.id}&limit=10`,
      { headers: { "x-admin-key": ADMIN_KEY } },
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; top: unknown[]; count: number };
    expect(body.ok).toBe(true);
    expect(body.top.length).toBeLessThanOrEqual(10);
    expect(body.count).toBe(body.top.length);
  });

  it("неизвестный админ-маршрут — 404", async () => {
    const res = await SELF.fetch("https://example.com/admin/unknown", {
      headers: { "x-admin-key": ADMIN_KEY },
    });
    expect(res.status).toBe(404);
  });

  it("ADMIN_KEY читается из заголовков в двух формах", () => {
    expect(adminKeyFromHeaders(new Headers({ "x-admin-key": "abc" }))).toBe("abc");
    expect(adminKeyFromHeaders(new Headers({ authorization: "Bearer abc" }))).toBe("abc");
    expect(adminKeyFromHeaders(new Headers())).toBeNull();
  });
});

describe("WebSocket Origin-политика (ALLOWED_ORIGINS)", () => {
  const upgrade = (origin?: string) => {
    const headers: Record<string, string> = { Upgrade: "websocket" };
    if (origin) headers.origin = origin;
    return new Request("https://arsenal-worker.example.workers.dev/ws", { headers });
  };

  it("originAllowed: без списка — все; pages.dev (preview/alias) — автоматически", async () => {
    expect(originAllowed(null, "https://evil.example")).toBe(true);
    expect(originAllowed(null, null)).toBe(true);
    const list = ["https://arsenal-chess.pages.dev"];
    expect(originAllowed(list, null)).toBe(true);
    expect(originAllowed(list, "https://arsenal-chess.pages.dev")).toBe(true);
    expect(originAllowed(list, "https://evil.example")).toBe(false);
    // history.pushState не меняет Origin: любой *.pages.dev — это наша же страница.
    expect(originAllowed(list, "https://feat-x.arsenal-chess.pages.dev")).toBe(true);
    expect(originAllowed(list, "https://abc123.arsenal-chess.pages.dev")).toBe(true);
    expect(originAllowed(list, "http://localhost:5173")).toBe(false);
    expect(originAllowed(list, "https://evil.example.arsenal-chess.pages.dev.evil.com")).toBe(false);
    expect(originAllowed(list, "not-a-url")).toBe(false);
  });

  it("Worker: чужой Origin при заданном ALLOWED_ORIGINS → 403, pages.dev (в т.ч. preview) → апгрейд", async () => {
    const restricted = {
      ...env,
      ALLOWED_ORIGINS: "https://arsenal-chess.pages.dev",
    };
    const forbidden = await worker.fetch(upgrade("https://evil.example"), restricted);
    expect(forbidden.status).toBe(403);

    // Апгрейд тихо возвращает 101 через runtime — проверяем, что не 403.
    const allowed = await worker.fetch(
      upgrade("https://preview-123.arsenal-chess.pages.dev"),
      restricted,
    );
    expect(allowed.status).not.toBe(403);
    const exact = await worker.fetch(upgrade("https://arsenal-chess.pages.dev"), restricted);
    expect(exact.status).not.toBe(403);
    const native = await worker.fetch(upgrade(), restricted);
    expect(native.status).not.toBe(403);
  });
});

describe("Админ-API: выключен без ADMIN_KEY", () => {
  it("без ADMIN_KEY админка отвечает 404 (не светит наружу)", async () => {
    const req = new Request("https://example.com/admin/leaderboard", {
      headers: { "x-admin-key": "anything" },
    });
    const res = await worker.fetch(req, { ...env, ADMIN_KEY: undefined });
    expect(res.status).toBe(404);
  });

  it("RatingService по умолчанию — «Сезон 1» с 60 днями", () => {
    const service = new RatingService();
    const season = service.currentSeason();
    expect(season.name).toContain("Сезон 1");
    const days =
      (new Date(season.endDate).getTime() - new Date(season.startDate).getTime()) / 86_400_000;
    expect(days).toBeCloseTo(60, 6);
  });
});
