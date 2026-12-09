import { SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";

/**
 * Регрессия к багу «WebSocket закрывается сразу после 101».
 *
 * Симптом на проде: curl с Upgrade получал 101, а браузер видел
 * «Finished, 0.0 kB» — соединение умирало после рукопожатия, не обменявшись
 * ни одним кадром. Причина была в `SessionDO.fetch`: `ensureSeason` шёл
 * внутри `blockConcurrencyWhile`, и исключение оттуда (немигрированная D1)
 * роняло изолят уже ПОСЛЕ отдачи 101. Miniflare такое смягчал, поэтому баг
 * не ловился тестами — эти тесты фиксируют наблюдаемое поведение.
 */

interface Probe {
  events: string[];
  waitFor(predicate: () => boolean, timeoutMs?: number): Promise<void>;
}

async function openSocket(): Promise<{ probe: Probe; ws: WebSocket }> {
  const res = await SELF.fetch("https://example.com/ws", {
    headers: { Upgrade: "websocket" },
  });
  expect(res.status).toBe(101);
  const ws = res.webSocket!;
  const events: string[] = [];
  ws.addEventListener("message", (event) => {
    let type = "(bad json)";
    try {
      type = String((JSON.parse(String(event.data)) as { type?: unknown }).type ?? "(no type)");
    } catch {
      /* оставляем маркер */
    }
    events.push(`msg:${type}`);
  });
  ws.addEventListener("close", (event) => {
    events.push(`close:${(event as CloseEvent).code}`);
  });
  ws.addEventListener("error", () => events.push("error"));
  ws.accept();

  const probe: Probe = {
    events,
    async waitFor(predicate, timeoutMs = 3000) {
      const started = Date.now();
      while (!predicate()) {
        if (Date.now() - started > timeoutMs) {
          throw new Error(`timeout; события: ${events.join(", ")}`);
        }
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
    },
  };
  return { probe, ws };
}

describe("SessionDO: сокет живёт после 101", () => {
  it("после 101 сокет не закрывается сам и первый ping обработан", async () => {
    const { probe, ws } = await openSocket();

    // Сокет не должен закрыться сам — ни сразу, ни через пару секунд.
    await new Promise((resolve) => setTimeout(resolve, 1200));
    expect(probe.events.some((event) => event.startsWith("close"))).toBe(false);
    expect(ws.readyState).toBe(WebSocket.OPEN);

    ws.send(JSON.stringify({ type: "ping" }));
    await probe.waitFor(() => probe.events.includes("msg:pong"));
    expect(probe.events.some((event) => event.startsWith("close"))).toBe(false);
    expect(ws.readyState).toBe(WebSocket.OPEN);

    ws.close();
  }, 20000);

  it("первое содержательное сообщение обрабатывается, а не рвёт соединение", async () => {
    const { probe, ws } = await openSocket();

    // profile_request идёт в D1 — раньше именно такие await были точками,
    // где исключение убивало сокет после 101.
    ws.send(JSON.stringify({ type: "profile_request", playerId: "p_socket_probe" }));
    await probe.waitFor(() => probe.events.includes("msg:profile"));

    expect(probe.events.some((event) => event.startsWith("close"))).toBe(false);
    expect(ws.readyState).toBe(WebSocket.OPEN);

    ws.close();
  }, 20000);

  it("битый payload не роняет сокет: приходит error, соединение остаётся открытым", async () => {
    const { probe, ws } = await openSocket();

    ws.send("{not-a-json");
    await probe.waitFor(() => probe.events.includes("msg:error"));

    // Сокет обязан пережить мусор от клиента и продолжать работать.
    expect(probe.events.some((event) => event.startsWith("close"))).toBe(false);
    ws.send(JSON.stringify({ type: "ping" }));
    await probe.waitFor(() => probe.events.includes("msg:pong"));
    expect(ws.readyState).toBe(WebSocket.OPEN);

    ws.close();
  }, 20000);
});
