import { SELF } from "cloudflare:test";
import { describe, expect, it, vi } from "vitest";

/**
 * Трассировка гибели сокета сразу после 101.
 *
 * Регрессия, которую фиксируем: браузер получал 101 и «0.0 kB» — ни один
 * кадр не проходил, а `wrangler tail` не показывал логов SessionDO. Тесты
 * ниже проверяют три вещи, которые обязаны выполняться на живом воркере:
 *  1. ответ на upgrade реально несёт `webSocket` (иначе браузер закроет его);
 *  2. после 101 сокет принимает ping и отвечает pong (0 кадров = регрессия);
 *  3. путь от acceptWebSocket до return 101 не содержит await/throw.
 */

describe("трассировка WS: 101 и первый кадр", () => {
  it("ответ на upgrade содержит webSocket и статус 101", async () => {
    const res = await SELF.fetch("https://example.com/ws", {
      headers: { Upgrade: "websocket" },
    });

    expect(res.status).toBe(101);
    // Если webSocket потерян, браузер видит 101 и мгновенное закрытие.
    expect(res.webSocket).toBeTruthy();

    res.webSocket!.accept();
    res.webSocket!.close();
  });

  it("после acceptWebSocket ping доходит и приходит pong — 0 кадров это регрессия", async () => {
    const res = await SELF.fetch("https://example.com/ws", {
      headers: { Upgrade: "websocket" },
    });
    expect(res.status).toBe(101);
    const ws = res.webSocket!;

    const frames: string[] = [];
    let closeCode: number | null = null;
    ws.addEventListener("message", (event) => {
      try {
        frames.push(String((JSON.parse(String(event.data)) as { type?: unknown }).type));
      } catch {
        frames.push("(bad json)");
      }
    });
    ws.addEventListener("close", (event) => {
      closeCode = (event as CloseEvent).code;
    });
    ws.accept();

    // Ровно то, что делает браузер: сразу после open шлём ping.
    ws.send(JSON.stringify({ type: "ping" }));

    const started = Date.now();
    while (!frames.includes("pong")) {
      if (Date.now() - started > 4000) {
        throw new Error(
          `0 кадров от сервера (регрессия); получено: ${frames.join(", ") || "ничего"}; close=${closeCode}`,
        );
      }
      await new Promise((resolve) => setTimeout(resolve, 20));
    }

    expect(frames).toContain("pong");
    expect(closeCode).toBeNull();
    ws.close();
  }, 20000);

  it("ни один шаг между accept и return не бросает: сокет пригоден сразу", async () => {
    /*
     * Тест без моков console.* — мокать console.log в этом проекте нельзя:
     * воркер-тесты делят общий модуль (`isolatedStorage: false`), и
     * невосстановленный spy ломает соседние интеграционные файлы.
     *
     * Вместо чтения логов проверяем наблюдаемое поведение: после 101 сокет
     * готов принимать кадры немедленно (никакой await/throw в пути
     * accept → return не «замораживает» его).
     */
    const res = await SELF.fetch("https://example.com/ws", {
      headers: { Upgrade: "websocket" },
    });
    expect(res.status).toBe(101);
    const ws = res.webSocket!;
    const frames: string[] = [];
    ws.addEventListener("message", (event) => {
      try {
        frames.push(String((JSON.parse(String(event.data)) as { type?: unknown }).type));
      } catch {
        frames.push("(bad json)");
      }
    });
    ws.accept();

    // Сразу, без пауз: если путь accept→return содержал await, кадр потеряется.
    ws.send(JSON.stringify({ type: "ping" }));
    ws.send(JSON.stringify({ type: "leaderboard_request", seasonId: "s" }));

    const started = Date.now();
    while (!frames.includes("pong") || !frames.includes("leaderboard")) {
      if (Date.now() - started > 5000) {
        throw new Error(`кадры не дошли: ${frames.join(", ") || "ничего"}`);
      }
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    expect(frames).toContain("pong");
    ws.close();
  }, 20000);

  it("/diag/ws отдаёт фактическое решение origin-гейта", async () => {
    const res = await SELF.fetch("https://example.com/diag/ws", {
      headers: { origin: "https://arsenal-chess.pages.dev" },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      yourOrigin: string | null;
      allowedOrigins: string[] | null;
      wouldAllowWebSocket: boolean;
    };
    expect(body.yourOrigin).toBe("https://arsenal-chess.pages.dev");
    expect(body.wouldAllowWebSocket).toBe(true);
  });

  it("origin-гейт пропускает браузерный Origin, когда список не задан", async () => {
    // Локально ALLOWED_ORIGINS не задан → гейт обязан пропустить любой Origin.
    // Это подтверждает, что 403 возможен ТОЛЬКО при явно заданном списке —
    // именно его и надо проверять в проде через /diag/ws.
    const res = await SELF.fetch("https://example.com/ws", {
      headers: { Upgrade: "websocket", origin: "https://arsenal-chess.pages.dev" },
    });
    expect(res.status).toBe(101);
    expect(res.webSocket).toBeTruthy();
    res.webSocket!.accept();
    res.webSocket!.close();
  });
});
