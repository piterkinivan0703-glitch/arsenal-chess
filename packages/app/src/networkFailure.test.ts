// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ArsenalClient } from "./network";
import { createAccount } from "@arsenal/cosmetics";

/**
 * Клиент раньше не различал причины отказа соединения и навсегда уходил в
 * `reconnecting`, поэтому UI не мог показать «сервер отверг подключение» и
 * выглядел как вечная загрузка. Теперь причина (`getFailure`) доступна UI.
 */

class FakeSocket {
  static instances: FakeSocket[] = [];
  readyState = 0;
  onopen: (() => void) | null = null;
  onclose: ((event: { code: number; reason: string; wasClean: boolean }) => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  sent: string[] = [];
  constructor(public url: string) {
    FakeSocket.instances.push(this);
  }
  send(payload: string): void {
    this.sent.push(payload);
  }
  close(): void {
    this.readyState = 3;
    this.onclose?.({ code: 1006, reason: "", wasClean: false });
  }
  /** Сервер принял handshake. */
  open(): void {
    this.readyState = 1;
    this.onopen?.();
  }
  /** Handshake отвергнут (403 CORS / 5xx / неверный URL). */
  reject(): void {
    this.readyState = 3;
    this.onclose?.({ code: 1006, reason: "", wasClean: false });
  }
}

const OPEN = 1;
const CONNECTING = 0;

beforeEach(() => {
  FakeSocket.instances = [];
  vi.stubGlobal("WebSocket", Object.assign(FakeSocket, { OPEN, CONNECTING }) as never);
  vi.useFakeTimers();
  Object.defineProperty(window.navigator, "onLine", { value: true, configurable: true });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("синхронизация косметики", () => {
  it("темы не блокируют отправку поддерживаемой экипировки", () => {
    const client = new ArsenalClient("wss://example.test/ws");
    client.connect();
    const socket = FakeSocket.instances[0]!;
    socket.open();
    const account = createAccount("guest", 0);
    account.equipped.site_theme = "site-light";
    account.equipped.color_theme = "theme-ocean";
    client.syncCosmetics(account);
    const msg = socket.sent.map((raw) => JSON.parse(raw)).find((value) => value.type === "cosmetics_sync");
    expect(msg.equipped).toEqual({ board_skin: "board-graphite", figure_skin: "figures-classic" });
    expect(account.equipped.site_theme).toBe("site-light");
    expect(account.equipped.color_theme).toBe("theme-ocean");
    client.close();
  });
});

describe("ArsenalClient: диагностика отказа соединения", () => {
  it("офлайн-устройство: статус closed и причина offline, сокет не создаётся", () => {
    Object.defineProperty(window.navigator, "onLine", { value: false, configurable: true });
    const client = new ArsenalClient("wss://example.test/ws");
    const statuses: string[] = [];
    client.onStatus((status) => statuses.push(status));
    client.connect();
    expect(client.getStatus()).toBe("closed");
    expect(client.getFailure()).toBe("offline");
    expect(FakeSocket.instances).toHaveLength(0);
  });

  it("первый отказ handshake: reconnecting и попытка повтора", () => {
    const client = new ArsenalClient("wss://example.test/ws");
    client.connect();
    const socket = FakeSocket.instances[0]!;
    socket.reject();
    // Первый обрыв — ещё надеемся переподключиться.
    expect(client.getStatus()).toBe("reconnecting");
    expect(client.getFailure()).toBeNull();
    // Ретрай создаёт новый сокет.
    vi.advanceTimersByTime(1500);
    expect(FakeSocket.instances.length).toBeGreaterThan(1);
  });

  it("сервер стабильно отвергает: после нескольких попыток — closed + rejected", () => {
    const client = new ArsenalClient("wss://example.test/ws");
    client.connect();
    FakeSocket.instances[0]!.reject();
    vi.advanceTimersByTime(1500);
    FakeSocket.instances[1]!.reject();
    vi.advanceTimersByTime(3000);
    FakeSocket.instances[2]!.reject();
    // Не долбимся бесконечно — отдаём причину UI.
    expect(client.getStatus()).toBe("closed");
    expect(client.getFailure()).toBe("rejected");
  });

  it("обрыв ПОСЛЕ открытия — обычный reconnecting, без «rejected»", () => {
    const client = new ArsenalClient("wss://example.test/ws");
    client.connect();
    const socket = FakeSocket.instances[0]!;
    socket.open();
    expect(client.getStatus()).toBe("open");
    // Успешное открытие сбрасывает счётчик попыток.
    socket.close();
    expect(client.getStatus()).toBe("reconnecting");
    expect(client.getFailure()).toBeNull();
  });

  it("успешный handshake очищает причину и открывает сокет", () => {
    Object.defineProperty(window.navigator, "onLine", { value: false, configurable: true });
    const client = new ArsenalClient("wss://example.test/ws");
    client.connect();
    expect(client.getFailure()).toBe("offline");
    // Сеть вернулась.
    Object.defineProperty(window.navigator, "onLine", { value: true, configurable: true });
    client.connect();
    FakeSocket.instances[0]!.open();
    expect(client.getStatus()).toBe("open");
    expect(client.getFailure()).toBeNull();
  });

  it("ручной close(): статус closed, автопереподключения нет", () => {
    const client = new ArsenalClient("wss://example.test/ws");
    client.connect();
    client.close();
    expect(client.getStatus()).toBe("closed");
    vi.advanceTimersByTime(5000);
    // Новых сокетов не появилось.
    expect(FakeSocket.instances).toHaveLength(1);
  });
});
