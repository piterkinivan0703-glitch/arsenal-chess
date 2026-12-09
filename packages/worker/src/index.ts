import { handleAdminRequest, jsonResponse } from "./admin";
import { parseEnv } from "./config";
import { D1Store } from "./d1";
import { originAllowed } from "./originGuard";
import type { Env } from "./env";

export { RoomDO } from "./do/RoomDO";
export { MatchmakingQueueDO } from "./do/MatchmakingQueueDO";
export { SessionDO } from "./do/SessionDO";

/**
 * Точка входа Cloudflare Worker для «Арсенала» (Этап 7).
 *
 * Маршруты:
 * - GET /healthz         → "arsenal-worker ok"
 * - GET /api/leaderboard → публичный лидерборд из D1 (JSON)
 * - /admin/*             → админ-API (ADMIN_KEY)
 * - Upgrade: websocket   → маршрутизация в SessionDO (или напрямую в RoomDO по /ws/room/:code)
 */
export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname;
    const cfg = parseEnv(env);
    const isWs = request.headers.get("Upgrade")?.toLowerCase() === "websocket";

    if (!isWs) {
      if (path === "/healthz" || path === "/") {
        return new Response("arsenal-worker ok", {
          status: 200,
          headers: { "content-type": "text/plain; charset=utf-8" },
        });
      }

      if (path === "/api/leaderboard") {
        if (request.method === "OPTIONS") {
          return jsonResponse(204, null, request.headers.get("origin"), cfg.allowedOrigins);
        }
        if (request.method !== "GET") {
          return jsonResponse(405, { ok: false, error: "Только GET." });
        }
        const store = new D1Store(env.DB);
        const seasonId = url.searchParams.get("seasonId") ?? undefined;
        const limitRaw = Number(url.searchParams.get("limit") ?? "100");
        const limit = Number.isFinite(limitRaw)
          ? Math.min(1000, Math.max(1, Math.trunc(limitRaw)))
          : 100;
        const { season, top } = await store.getLeaderboard(
          seasonId,
          limit,
          cfg.seasonAutoRollover,
        );
        return jsonResponse(
          200,
          { ok: true, season, top, count: top.length },
          request.headers.get("origin"),
          cfg.allowedOrigins,
        );
      }

      if (path.startsWith("/admin")) {
        const store = new D1Store(env.DB);
        return handleAdminRequest(request, {
          adminKey: cfg.adminKey,
          store,
          allowedOrigins: cfg.allowedOrigins,
          autoRollover: cfg.seasonAutoRollover,
        });
      }

      return new Response("not found", {
        status: 404,
        headers: { "content-type": "text/plain; charset=utf-8" },
      });
    }

    // WebSocket upgrade
    const origin = request.headers.get("origin");
    if (!originAllowed(cfg.allowedOrigins, origin)) {
      // Браузер прячет тело ответа, поэтому причину видно только в консоли
      // воркера. Добавляем её в текст: без этого 403 выглядит в DevTools
      // просто как «WebSocket connection failed».
      return new Response(
        `Forbidden: origin ${origin ?? "(none)"} не входит в ALLOWED_ORIGINS (${cfg.allowedOrigins?.join(", ") ?? "—"}).`,
        { status: 403, headers: { "content-type": "text/plain; charset=utf-8" } },
      );
    }

    // Опциональный прямой маршрут в RoomDO (/ws/room/123456)
    const directMatch = /^\/ws\/room\/(\d{6})$/.exec(path);
    if (directMatch) {
      const code = directMatch[1]!;
      const stub = env.ROOM_DO.get(env.ROOM_DO.idFromName(code));
      return stub.fetch(request);
    }

    // Основной маршрут клиента (/ws или /) — в SessionDO с WebSocket Hibernation
    if (path === "/ws" || path === "/") {
      const id = env.SESSION_DO.newUniqueId();
      const stub = env.SESSION_DO.get(id);
      return stub.fetch(request);
    }

    return new Response("not found", { status: 404 });
  },
};
