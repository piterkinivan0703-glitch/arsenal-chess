import type { D1Store } from "./d1";

const MAX_BODY_BYTES = 64 * 1024;

export interface AdminHandlerOptions {
  adminKey: string | null;
  store: D1Store;
  allowedOrigins: string[] | null;
  autoRollover: boolean;
}

function constantTimeEquals(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export function adminKeyFromHeaders(headers: Headers): string | null {
  const direct = headers.get("x-admin-key");
  if (direct && direct.length > 0) return direct;
  const auth = headers.get("authorization");
  if (auth && auth.startsWith("Bearer ")) return auth.slice(7).trim();
  return null;
}

export function jsonResponse(
  status: number,
  body: unknown,
  origin?: string | null,
  allowedOrigins: string[] | null = null,
): Response {
  const headers: Record<string, string> = {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  };
  const normalizedOrigin = origin?.trim().toLowerCase();
  const originAllowed = !allowedOrigins || allowedOrigins.length === 0 || !normalizedOrigin || allowedOrigins.some((rule) => {
    const candidate = rule.trim().toLowerCase();
    return candidate === "*" || candidate === normalizedOrigin || (candidate.startsWith("*.") && normalizedOrigin.endsWith(candidate.slice(1)));
  });
  if (origin && originAllowed) {
    headers["access-control-allow-origin"] = origin;
    headers["access-control-allow-headers"] = "Content-Type, X-Admin-Key, X-Session-Id, Authorization";
    headers["access-control-allow-methods"] = "GET, POST, PUT, OPTIONS";
    headers["access-control-max-age"] = "86400";
    headers["vary"] = "origin";
  }
  return new Response(status === 204 ? null : JSON.stringify(body), { status, headers });
}

async function readJsonBody(request: Request): Promise<Record<string, unknown> | null> {
  const text = await request.text();
  if (text.length > MAX_BODY_BYTES) {
    throw new Error("Тело запроса слишком большое.");
  }
  if (text.trim() === "") return {};
  try {
    const parsed: unknown = JSON.parse(text);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return null;
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
}

function parseNextSeason(
  raw: Record<string, unknown>,
): { name?: string; durationDays: number } | undefined {
  const durationDays =
    typeof raw.durationDays === "number" && Number.isFinite(raw.durationDays)
      ? Math.min(365, Math.max(1, Math.trunc(raw.durationDays)))
      : 60;
  const name = typeof raw.name === "string" ? raw.name.slice(0, 120) : undefined;
  return { durationDays, ...(name ? { name } : {}) };
}

export async function handleAdminRequest(
  request: Request,
  opts: AdminHandlerOptions,
): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname;
  const origin = request.headers.get("origin");

  if (!opts.adminKey || opts.adminKey.trim() === "") {
    return jsonResponse(404, { ok: false, error: "Админка отключена (не задан ADMIN_KEY)." });
  }

  if (request.method === "OPTIONS") {
    return jsonResponse(204, null, origin, opts.allowedOrigins);
  }

  const provided = adminKeyFromHeaders(request.headers);
  if (!provided || !constantTimeEquals(provided, opts.adminKey)) {
    return jsonResponse(
      401,
      { ok: false, error: "Неверный или отсутствующий ADMIN_KEY." },
      origin,
      opts.allowedOrigins,
    );
  }

  const method = request.method;
  try {
    if (path === "/admin/season/create") {
      if (method !== "POST") {
        return jsonResponse(405, { ok: false, error: "Только POST." }, origin, opts.allowedOrigins);
      }
      const body = await readJsonBody(request);
      if (!body) {
        return jsonResponse(
          400,
          { ok: false, error: "Тело — JSON-объект." },
          origin,
          opts.allowedOrigins,
        );
      }
      const durationDays = body.durationDays;
      if (
        typeof durationDays !== "number" ||
        !Number.isFinite(durationDays) ||
        durationDays < 1 ||
        durationDays > 365
      ) {
        return jsonResponse(
          400,
          { ok: false, error: "durationDays — число от 1 до 365." },
          origin,
          opts.allowedOrigins,
        );
      }
      const name = typeof body.name === "string" ? body.name.slice(0, 120) : undefined;
      const season = await opts.store.createSeason({ name, durationDays });
      return jsonResponse(201, { ok: true, season }, origin, opts.allowedOrigins);
    }

    if (path === "/admin/season/end") {
      if (method !== "POST") {
        return jsonResponse(405, { ok: false, error: "Только POST." }, origin, opts.allowedOrigins);
      }
      const body = await readJsonBody(request);
      if (!body) {
        return jsonResponse(
          400,
          { ok: false, error: "Тело — JSON-объект." },
          origin,
          opts.allowedOrigins,
        );
      }
      const seasonId = body.seasonId;
      if (typeof seasonId !== "string" || seasonId.length === 0) {
        return jsonResponse(
          400,
          { ok: false, error: "Нужен seasonId." },
          origin,
          opts.allowedOrigins,
        );
      }
      const nextRaw = body.next;
      const next =
        typeof nextRaw === "object" && nextRaw !== null
          ? parseNextSeason(nextRaw as Record<string, unknown>)
          : undefined;
      const result = await opts.store.endSeason(seasonId, next);
      return jsonResponse(200, { ok: true, ...result }, origin, opts.allowedOrigins);
    }

    if (path === "/admin/leaderboard") {
      if (method !== "GET") {
        return jsonResponse(405, { ok: false, error: "Только GET." }, origin, opts.allowedOrigins);
      }
      const seasonId = url.searchParams.get("seasonId") ?? undefined;
      const limitRaw = Number(url.searchParams.get("limit") ?? "100");
      const limit = Number.isFinite(limitRaw)
        ? Math.min(1000, Math.max(1, Math.trunc(limitRaw)))
        : 100;
      const { season, top } = await opts.store.getLeaderboard(seasonId, limit, opts.autoRollover);
      return jsonResponse(
        200,
        { ok: true, season, top, count: top.length },
        origin,
        opts.allowedOrigins,
      );
    }

    if (path === "/admin/seasons") {
      if (method !== "GET") {
        return jsonResponse(405, { ok: false, error: "Только GET." }, origin, opts.allowedOrigins);
      }
      const seasons = await opts.store.listSeasons();
      const current = await opts.store.ensureSeason(opts.autoRollover);
      return jsonResponse(200, { ok: true, seasons, current }, origin, opts.allowedOrigins);
    }

    if (path === "/admin/rating/period") {
      if (method !== "POST") {
        return jsonResponse(405, { ok: false, error: "Только POST." }, origin, opts.allowedOrigins);
      }
      const body = await readJsonBody(request);
      if (!body) {
        return jsonResponse(
          400,
          { ok: false, error: "Тело — JSON-объект." },
          origin,
          opts.allowedOrigins,
        );
      }
      const period =
        typeof body.period === "number" && Number.isFinite(body.period)
          ? Math.trunc(body.period)
          : undefined;
      const result = await opts.store.advanceRatingPeriod(period);
      return jsonResponse(200, { ok: true, ...result }, origin, opts.allowedOrigins);
    }

    return jsonResponse(
      404,
      { ok: false, error: `Неизвестный админ-маршрут: ${path.slice(0, 80)}.` },
      origin,
      opts.allowedOrigins,
    );
  } catch (e) {
    return jsonResponse(
      500,
      { ok: false, error: e instanceof Error ? e.message : "Внутренняя ошибка." },
      origin,
      opts.allowedOrigins,
    );
  }
}
