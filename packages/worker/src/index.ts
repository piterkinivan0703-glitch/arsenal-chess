import { handleAdminRequest, jsonResponse } from "./admin";
// TODO: раскомментировать после верификации домена
// import { handleAuthRequest } from "./auth";
import { parseEnv } from "./config";
import { D1Store } from "./d1";
import { originAllowed } from "./originGuard";
import type { Env } from "./env";

export { RoomDO } from "./do/RoomDO";
export { MatchmakingQueueDO } from "./do/MatchmakingQueueDO";
export { SessionDO } from "./do/SessionDO";

/**
 * Структурированный лог уровня воркера.
 *
 * `wrangler tail` печатает «Ok» для ЛЮБОГО возвращённого ответа, включая
 * 403/404/500 — это не индикатор успеха. Единственный способ узнать, что
 * реально произошло, — явные строки логов, которые этот хелпер и пишет.
 */
/**
 * Включена ли диагностика уровня воркера.
 *
 * В ПРОДЕ включена всегда: без этих строк `wrangler tail` показывает лишь
 * «Ok» (он печатает Ok для ЛЮБОГО ответа, включая 403), и понять, дошёл ли
 * запрос до DO, невозможно.
 *
 * В ТЕСТАХ выключена: в vitest-pool-workers синхронная запись в stdout из
 * entry-воркера ломает транспорт Miniflare — интеграционные тесты с сокетами
 * падают по таймауту (проверено: 1 console.log → 4–5 падений из 12;
 * без логов — 12/12). Признак тестового окружения — `TEST_MIGRATIONS`.
 *
 * `WS_DEBUG=0` — выключить и в проде; `WS_DEBUG=1` — включить и в тестах.
 */
function wsDebug(env: Env): boolean {
  const raw = (env as { WS_DEBUG?: string }).WS_DEBUG;
  if (raw === "0" || raw === "false") return false;
  if (raw === "1" || raw === "true") return true;
  return !Boolean((env as { TEST_MIGRATIONS?: unknown }).TEST_MIGRATIONS);
}

function wsLog(env: Env, stage: string, data: Record<string, unknown>): void {
  if (!wsDebug(env)) return;
  try {
    console.log(`[worker] ${stage} ${JSON.stringify(data)}`);
  } catch {
    console.log(`[worker] ${stage}`);
  }
}

function describeUpgrade(request: Request): Record<string, unknown> {
  return {
    path: new URL(request.url).pathname,
    upgrade: request.headers.get("Upgrade"),
    origin: request.headers.get("origin"),
    userAgent: request.headers.get("user-agent"),
  };
}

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

    /*
     * ПЕРВЫЙ лог воркера — до любых гейтов и до вызова DO.
     *
     * Это ключ к диагностике: строки ниже пишет сам воркер, а не DO,
     * поэтому они появляются в `wrangler tail` ДАЖЕ ЕСЛИ изолят SessionDO
     * погибает фатально (при фатальном падении логи упавшего изолята
     * теряются — это и есть причина «в tail нет ни одного console.log»).
     *
     * Дерево чтения:
     *  - нет `[worker] request`             → запрос вообще не дошёл до воркера
     *                                         (неверный URL клиента / Pages / старый деплой);
     *  - `request` есть, `ws:origin` нет    → это не Upgrade-запрос (заголовок срезан прокси);
     *  - `ws:origin allowed=false`          → 403 из-за ALLOWED_ORIGINS;
     *  - `ws:route` есть, `[SessionDO]` нет → DO не исполнился (краш/миграции);
     *  - `[SessionDO] fetch:accepted` есть, а `message` нет → сокет умер после 101.
     */

    const isWs = request.headers.get("Upgrade")?.toLowerCase() === "websocket";

    /*
     * ПЕРВЫЙ лог воркера — до любых гейтов и до вызова DO.
     * Пишет сам воркер, поэтому строка появляется в `wrangler tail` даже
     * если изолят DO погибает фатально (логи упавшего изолята теряются).
     */
    wsLog(env, "request", {
      method: request.method,
      path,
      upgrade: request.headers.get("Upgrade"),
      origin: request.headers.get("origin"),
    });

    if (!isWs) {
      // TODO: раскомментировать после верификации домена
      /* Email-auth routing is temporarily disabled; the handler remains in auth.ts.
      if (path.startsWith("/auth/")) {
        return handleAuthRequest(request, env);
      }
      */

      if (path === "/healthz" || path === "/") {
        return new Response("arsenal-worker ok", {
          status: 200,
          headers: { "content-type": "text/plain; charset=utf-8" },
        });
      }

      /*
       * Диагностика для браузера: открой этот URL с того же origin, что и
       * приложение, и сразу увидишь, задан ли ALLOWED_ORIGINS в проде и
       * пропускает ли он твой Origin. Не требует передеплоя клиента.
       */
      if (path === "/diag/ws") {
        const diagOrigin = request.headers.get("origin");
        return new Response(
          JSON.stringify(
            {
              ok: true,
              yourOrigin: diagOrigin,
              allowedOrigins: cfg.allowedOrigins,
              wouldAllowWebSocket: originAllowed(cfg.allowedOrigins, diagOrigin),
              note:
                cfg.allowedOrigins === null
                  ? "ALLOWED_ORIGINS не задан — принимаются любые Origin."
                  : "ALLOWED_ORIGINS задан — Origin обязан совпасть с одним из правил.",
            },
            null,
            2,
          ),
          {
            status: 200,
            headers: {
              "content-type": "application/json; charset=utf-8",
              "cache-control": "no-store",
            },
          },
        );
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
    const allowed = originAllowed(cfg.allowedOrigins, origin);
    /*
     * ГЛАВНАЯ диагностика. Если в tail видно эту строку с allowed=false —
     * запрос вообще не дошёл до DO, и 101 от curl (у curl нет Origin)
     * маскировал 403 для браузера. Если строки НЕТ — запрос не попал в
     * этот воркер (неверный URL у клиента / старый деплой).
     */
    wsLog(env, "ws:origin", {
      ...describeUpgrade(request),
      allowedOrigins: cfg.allowedOrigins,
      allowed,
    });
    if (!allowed) {
      // Браузер прячет тело ответа, поэтому причину видно только в консоли
      // воркера. Добавляем её в текст: без этого 403 выглядит в DevTools
      // просто как «WebSocket connection failed».
      console.error(
        `[worker] ws:forbidden origin=${origin ?? "(none)"} allowedOrigins=${JSON.stringify(cfg.allowedOrigins)}`,
      );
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
      wsLog(env, "ws:route", { target: "RoomDO", roomCode: code, ...describeUpgrade(request) });
      try {
        wsLog(env, "ws:do-call:before", { target: "RoomDO", roomCode: code });
        const res = await stub.fetch(request);
        wsLog(env, "ws:do-call:after", {
          target: "RoomDO",
          roomCode: code,
          status: res.status,
          hasWebSocket: Boolean((res as { webSocket?: unknown }).webSocket),
        });
        return res;
      } catch (error) {
        console.error(
          `[worker] ws:do-call:threw target=RoomDO roomCode=${code} error=${error instanceof Error ? (error.stack ?? error.message) : String(error)}`,
        );
        return new Response("DO unavailable", { status: 500 });
      }
    }

    // Основной маршрут клиента (/ws или /) — в SessionDO с WebSocket Hibernation
    if (path === "/ws" || path === "/") {
      const id = env.SESSION_DO.newUniqueId();
      const stub = env.SESSION_DO.get(id);
      wsLog(env, "ws:route", {
        target: "SessionDO",
        sessionId: id.toString(),
        ...describeUpgrade(request),
      });
      try {
        wsLog(env, "ws:do-call:before", { target: "SessionDO", sessionId: id.toString() });
        const res = await stub.fetch(request);
        /*
         * `hasWebSocket` критичен: если DO вернул 101, но сам объект
         * Response потерял `webSocket` (например, ответ пересобрали через
         * `new Response(res.body, res)`), браузер получит 101 и мгновенное
         * закрытие без единого кадра — ровно наш симптом.
         */
        wsLog(env, "ws:do-call:after", {
          target: "SessionDO",
          sessionId: id.toString(),
          status: res.status,
          hasWebSocket: Boolean((res as { webSocket?: unknown }).webSocket),
        });
        return res;
      } catch (error) {
        console.error(
          `[worker] ws:do-call:threw target=SessionDO sessionId=${id.toString()} error=${error instanceof Error ? (error.stack ?? error.message) : String(error)}`,
        );
        return new Response("DO unavailable", { status: 500 });
      }
    }

    wsLog(env, "not-found", { path, upgrade: request.headers.get("Upgrade") });
    return new Response("not found", { status: 404 });
  },
};
