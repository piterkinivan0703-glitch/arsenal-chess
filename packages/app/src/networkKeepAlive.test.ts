// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ArsenalClient } from "./network";

/**
 * Регрессия к багу «сокет закрывается сразу после 101».
 *
 * Клиент не должен считать соединение мёртвым сам по себе:
 *  - не ждёт приветствия (greeting) от сервера, чтобы начать работу;
 *  - не закрывает сокет по короткому таймауту «соединение не готово»;
 *  - держит ровно один watchdog-таймер, а не плодит их на каждом пинге.
 */

class FakeSocket {
  static instances: FakeSocket[] = [];
  readyState = 0;
  onopen: (() => void) | null = null;
  onclose: ((event: { code: number; reason: string; wasClean: boolean }) => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  sent: string[] = [];
  closeCalls = 0;
  /** Реальный сервер отвечает на ping; выключаем, чтобы проверить watchdog. */
  answerPings = true;
  constructor(public url: string) {
    FakeSocket.instances.push(this);
  }
  send(payload: string): void {
    this.sent.push(payload);
    if (this.answerPings && JSON.parse(payload).type === "ping") {
      this.onmessage?.({ data: JSON.stringify({ type: "pong", t: 0 }) });
    }
  }
  close(): void {
    this.closeCalls += 1;
    this.readyState = 3;
    this.onclose?.({ code: 1000, reason: "closed", wasClean: true });
  }
  open(): void {
    this.readyState = 1;
    this.onopen?.();
  }
  /** Сервер прислал сообщение. */
  deliver(message: unknown): void {
    this.onmessage?.({ data: JSON.stringify(message) });
  }
}

const OPEN = 1;
const CONNECTING = 0;

let client: ArsenalClient | null = null;

beforeEach(() => {
  FakeSocket.instances = [];
  vi.stubGlobal("WebSocket", Object.assign(FakeSocket, { OPEN, CONNECTING }) as never);
  vi.useFakeTimers();
  Object.defineProperty(window.navigator, "onLine", { value: true, configurable: true });
});

afterEach(() => {
  client?.close();
  client = null;
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function connected(): FakeSocket {
  const instance = FakeSocket.instances[0];
  if (!instance) throw new Error("сокет не создан");
  instance.open();
  return instance;
}

describe("ArsenalClient: соединение не закрывается само", () => {
  it("первый ping уходит сразу при открытии, не через 15 с", () => {
    client = new ArsenalClient("wss://example.test/ws");
    client.connect();
    const socket = connected();

    /*
     * Регрессия бага «0.0 kB»: если первый кадр уходит только через 15 с,
     * а сервер убивает сокет за ~250 мс, клиент не отправляет НИЧЕГО и
     * DevTools показывает пустую вкладку WS.
     */
    const immediate = socket.sent.filter((raw) => JSON.parse(raw).type === "ping");
    expect(immediate).toHaveLength(1);

    vi.advanceTimersByTime(15_000);
    expect(socket.sent.filter((raw) => JSON.parse(raw).type === "ping")).toHaveLength(2);
  });

  it("без приветствия от сервера клиент не закрывает сокет и шлёт ping", () => {
    client = new ArsenalClient("wss://example.test/ws");
    client.connect();
    const socket = connected();

    /*
     * Сервер не шлёт hello/season_state — только отвечает на ping.
     * Приветствие не является условием работы: соединение обязано жить,
     * а клиент сам поддерживать связь пингами.
     */
    vi.advanceTimersByTime(120_000);

    expect(socket.closeCalls).toBe(0);
    expect(socket.readyState).toBe(OPEN);
    expect(socket.sent.map((raw) => JSON.parse(raw).type)).toContain("ping");
  });

  it("закрытие по молчанию — только после 30 с без ответа, не по короткому таймауту", () => {
    client = new ArsenalClient("wss://example.test/ws");
    client.connect();
    const socket = connected();
    socket.answerPings = false;

    // 20 с тишины — соединение ещё живо (никакого «connection not ready»).
    vi.advanceTimersByTime(20_000);
    expect(socket.closeCalls).toBe(0);

    // Дольше 30 с без единого ответа — watchdog вправе признать связь мёртвой.
    vi.advanceTimersByTime(25_000);
    expect(socket.closeCalls).toBe(1);
  });

  it("приветствие от сервера не требуется для работы, но и не ломает её", () => {
    client = new ArsenalClient("wss://example.test/ws");
    client.connect();
    const socket = connected();

    socket.deliver({ type: "season_state", season: { id: "s1" }, reward: null });
    client.ping();
    vi.advanceTimersByTime(20_000);

    expect(socket.closeCalls).toBe(0);
    expect(socket.readyState).toBe(OPEN);
  });

  it("watchdog не плодит таймеры: после долгой жизни соединения пинг ровный", () => {
    client = new ArsenalClient("wss://example.test/ws");
    client.connect();
    const socket = connected();

    // 3 минуты жизни: пинг каждые 15 с ровно 12 раз, без утечки интервалов.
    // До открытия сокета клиент держит таймер ретрая; после — два
    // интервала (heartbeat + watchdog). Считаем базовое число.
    const baseline = vi.getTimerCount();

    vi.advanceTimersByTime(180_000);
    const pings = socket.sent.filter((raw) => JSON.parse(raw).type === "ping");
    // 1 немедленный ping при open + 12 тиков за 180 с = 13.
    expect(pings).toHaveLength(13);
    expect(socket.closeCalls).toBe(0);

    /*
     * Главная проверка: число активных таймеров не растёт. До фикса
     * watchdog создавался ВНУТРИ пинга — каждые 15 с появлялся новый
     * вечный интервал (за 3 минуты +12 штук), и они копились на каждом
     * реконнекте.
     */
    expect(vi.getTimerCount()).toBe(baseline);
  });
});
