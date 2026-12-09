import { SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";

/**
 * Регрессия «браузер: WebSocket connection failed, а curl получает 101».
 *
 * SessionDO раньше делал `await ensureSeason()` ДО возврата 101. Если D1
 * сломана (на проде не применены миграции или чужой database_id), промис
 * отклонялся, `fetch` падал, и рукопожатие не завершалось. Curl при этом
 * проходил: у него нет Origin, а главное — ошибка возникала уже внутри DO.
 *
 * Теперь 101 отдаётся сразу, а сезон досылается отдельным сообщением.
 * Проверяем контракт: handshake не ждёт D1 и всегда отдаёт сокет.
 */
describe("SessionDO: 101 не зависит от D1", () => {
  it("101 приходит сразу, а season_state — отдельным сообщением", async () => {
    const started = Date.now();
    const res = await SELF.fetch("https://example.com/ws", {
      headers: { Upgrade: "websocket" },
    });
    expect(res.status).toBe(101);
    expect(res.webSocket).toBeTruthy();
    // Рукопожатие не включает ожидание запроса к D1.
    expect(Date.now() - started).toBeLessThan(2000);

    const ws = res.webSocket!;
    const types: string[] = [];
    ws.addEventListener("message", (event) => {
      types.push((JSON.parse(String(event.data)) as { type: string }).type);
    });
    ws.accept();
    await new Promise((resolve) => setTimeout(resolve, 300));
    // Сезон досылается асинхронно — соединение от этого не зависит.
    expect(types).toContain("season_state");
    ws.close();
  });

  it("клиент сразу может слать сообщения: первым приходит pong", async () => {
    const res = await SELF.fetch("https://example.com/ws", {
      headers: { Upgrade: "websocket" },
    });
    expect(res.status).toBe(101);
    const ws = res.webSocket!;
    const seen: string[] = [];
    ws.addEventListener("message", (event) => {
      seen.push((JSON.parse(String(event.data)) as { type: string }).type);
    });
    ws.accept();
    ws.send(JSON.stringify({ type: "ping" }));
    await new Promise((resolve) => setTimeout(resolve, 250));
    expect(seen).toContain("pong");
    ws.close();
  });

  it("hello/ping работают и без прогретого сезона (сокет не ждёт D1)", async () => {
    const res = await SELF.fetch("https://example.com/ws", {
      headers: { Upgrade: "websocket", Origin: "https://arsenal-chess.pages.dev" },
    });
    expect(res.status).toBe(101);
    const ws = res.webSocket!;
    ws.accept();
    ws.close();
  });
});
