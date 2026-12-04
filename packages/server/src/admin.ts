/**
 * HTTP-админка рейтинга (этап 5, часть 4).
 *
 * Все маршруты защищены ключом из переменной окружения ADMIN_KEY
 * (заголовок X-Admin-Key или Authorization: Bearer …). Если ADMIN_KEY не
 * задан — админка выключена (404), чтобы случайно не открыть её наружу.
 *
 *   POST /admin/season/create   { name?, durationDays }  → сезон
 *   POST /admin/season/end      { seasonId, next? }      → закрытый сезон + новый + награды
 *   GET  /admin/leaderboard?seasonId=&limit=             → топ лидерборда
 *   GET  /admin/seasons                                   → список сезонов
 *   POST /admin/rating/period   { period? }               → массовый пересчёт RD
 *   GET  /healthz                                         → (не админка, см. wsServer)
 *
 * Тело — JSON, лимит 64 КБ. Ответы — JSON с CORS при `Origin` (админка
 * обычно вызывается curl-ом, но браузерный admin-UI тоже должен работать).
 */

import type { IncomingMessage, ServerResponse } from "node:http";
import type { RatingService } from "./ratingService";

const MAX_BODY_BYTES = 64 * 1024;

export interface AdminApiOptions {
  /** Ключ доступа. Пустая строка/null — админка отключена. */
  adminKey: string | null;
  /** Сервис рейтинга. */
  ratings: RatingService;
  /** CORS: разрешённые Origin; null — любые. */
  allowedOrigins?: string[] | null;
  logger?: (line: string) => void;
}

interface AdminReply {
  status: number;
  body: unknown;
}

function json(status: number, body: unknown): AdminReply {
  return { status, body };
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error("Тело запроса слишком большое."));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function parseJson(body: string): Record<string, unknown> | null {
  if (body.trim() === "") return {};
  try {
    const parsed: unknown = JSON.parse(body);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return null;
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
}

function constantTimeEquals(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** Извлечь ключ из заголовков. */
export function adminKeyFromHeaders(headers: IncomingMessage["headers"]): string | null {
  const direct = headers["x-admin-key"];
  if (typeof direct === "string" && direct.length > 0) return direct;
  const auth = headers["authorization"];
  if (typeof auth === "string" && auth.startsWith("Bearer ")) return auth.slice(7).trim();
  return null;
}

/** Ответить JSON-ом с CORS. */
export function writeAdminJson(
  res: ServerResponse,
  status: number,
  body: unknown,
  origin?: string | null,
  allowedOrigins: string[] | null = null,
): void {
  const headers: Record<string, string> = {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  };
  if (origin && (allowedOrigins === null || allowedOrigins.includes(origin))) {
    headers["access-control-allow-origin"] = origin;
    headers["access-control-allow-headers"] = "content-type, x-admin-key, authorization";
    headers["access-control-allow-methods"] = "GET, POST, OPTIONS";
    headers["vary"] = "origin";
  }
  res.writeHead(status, headers);
  res.end(JSON.stringify(body));
}

/**
 * Обработать /admin/*-запрос. Возвращает true, если запрос был админским
 * (ответ уже отправлен) — иначе wsServer продолжает обычную маршрутизацию.
 */
export async function handleAdminRequest(
  req: IncomingMessage,
  res: ServerResponse,
  opts: AdminApiOptions,
): Promise<boolean> {
  const rawUrl = req.url ?? "/";
  if (!rawUrl.startsWith("/admin")) return false;
  const log = opts.logger ?? (() => {});

  if (!opts.adminKey || opts.adminKey.trim() === "") {
    writeAdminJson(res, 404, { ok: false, error: "Админка отключена (не задан ADMIN_KEY)." });
    return true;
  }

  const origin = typeof req.headers.origin === "string" ? req.headers.origin : null;
  if (req.method === "OPTIONS") {
    writeAdminJson(res, 204, null, origin, opts.allowedOrigins ?? null);
    return true;
  }

  const provided = adminKeyFromHeaders(req.headers);
  if (!provided || !constantTimeEquals(provided, opts.adminKey)) {
    log(`[admin] 401 ${req.method} ${rawUrl}`);
    writeAdminJson(res, 401, { ok: false, error: "Неверный или отсутствующий ADMIN_KEY." }, origin, opts.allowedOrigins ?? null);
    return true;
  }

  const reply = await routeAdmin(req, rawUrl, opts.ratings);
  writeAdminJson(res, reply.status, reply.body, origin, opts.allowedOrigins ?? null);
  return true;
}

async function routeAdmin(
  req: IncomingMessage,
  rawUrl: string,
  ratings: RatingService,
): Promise<AdminReply> {
  const url = new URL(rawUrl, "http://admin.local");
  const path = url.pathname;
  const method = req.method ?? "GET";

  try {
    if (path === "/admin/season/create") {
      if (method !== "POST") return json(405, { ok: false, error: "Только POST." });
      const body = parseJson(await readBody(req));
      if (!body) return json(400, { ok: false, error: "Тело — JSON-объект." });
      const durationDays = body.durationDays;
      if (typeof durationDays !== "number" || !Number.isFinite(durationDays) || durationDays < 1 || durationDays > 365) {
        return json(400, { ok: false, error: "durationDays — число от 1 до 365." });
      }
      const name = typeof body.name === "string" ? body.name.slice(0, 120) : undefined;
      const season = ratings.createSeason({ name, durationDays });
      return json(201, { ok: true, season });
    }

    if (path === "/admin/season/end") {
      if (method !== "POST") return json(405, { ok: false, error: "Только POST." });
      const body = parseJson(await readBody(req));
      if (!body) return json(400, { ok: false, error: "Тело — JSON-объект." });
      const seasonId = body.seasonId;
      if (typeof seasonId !== "string" || seasonId.length === 0) {
        return json(400, { ok: false, error: "Нужен seasonId." });
      }
      const nextRaw = body.next;
      const next =
        typeof nextRaw === "object" && nextRaw !== null
          ? parseNextSeason(nextRaw as Record<string, unknown>)
          : undefined;
      const result = ratings.endSeason(seasonId, next);
      return json(200, { ok: true, ...result });
    }

    if (path === "/admin/leaderboard") {
      if (method !== "GET") return json(405, { ok: false, error: "Только GET." });
      const seasonId = url.searchParams.get("seasonId") ?? undefined;
      const limitRaw = Number(url.searchParams.get("limit") ?? "100");
      const limit = Number.isFinite(limitRaw) ? Math.min(1000, Math.max(1, Math.trunc(limitRaw))) : 100;
      const top = ratings.leaderboard(seasonId, limit);
      const season = ratings.currentSeason();
      return json(200, { ok: true, season, top, count: top.length });
    }

    if (path === "/admin/seasons") {
      if (method !== "GET") return json(405, { ok: false, error: "Только GET." });
      return json(200, { ok: true, seasons: ratings.listSeasons(), current: ratings.currentSeason() });
    }

    if (path === "/admin/rating/period") {
      if (method !== "POST") return json(405, { ok: false, error: "Только POST." });
      const body = parseJson(await readBody(req));
      if (!body) return json(400, { ok: false, error: "Тело — JSON-объект." });
      const period = typeof body.period === "number" && Number.isFinite(body.period)
        ? Math.trunc(body.period)
        : undefined;
      const result = ratings.advanceRatingPeriod(period);
      return json(200, { ok: true, ...result });
    }

    return json(404, { ok: false, error: `Неизвестный админ-маршрут: ${path.slice(0, 80)}.` });
  } catch (e) {
    return json(500, { ok: false, error: e instanceof Error ? e.message : "Внутренняя ошибка." });
  }
}

function parseNextSeason(raw: Record<string, unknown>): { name?: string; durationDays: number } | undefined {
  const durationDays =
    typeof raw.durationDays === "number" && Number.isFinite(raw.durationDays)
      ? Math.min(365, Math.max(1, Math.trunc(raw.durationDays)))
      : 60;
  const name = typeof raw.name === "string" ? raw.name.slice(0, 120) : undefined;
  return { durationDays, ...(name ? { name } : {}) };
}
