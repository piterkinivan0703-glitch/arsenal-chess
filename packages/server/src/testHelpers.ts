import WebSocket from "ws";
import type { ServerMessage } from "./protocol";

/**
 * Mock-клиент для интеграционных тестов сервера (два клиента играют партию).
 * Не импортирует vitest — только ws, чтобы хелпером могли пользоваться любые
 * тесты. Каждое сообщение потребляется ровно один раз (cursor/WeakSet).
 */

export class MockClient {
  readonly ws: WebSocket;
  readonly messages: ServerMessage[] = [];
  private readonly consumed = new WeakSet<object>();
  private readonly waiters: {
    pred: (m: ServerMessage) => boolean;
    resolve: (m: ServerMessage) => void;
    reject: (e: Error) => void;
    timer: ReturnType<typeof setTimeout>;
  }[] = [];
  private closedByUs = false;

  constructor(readonly url: string) {
    this.ws = new WebSocket(url);
    this.ws.on("message", (data: Buffer) => {
      let parsed: ServerMessage;
      try {
        parsed = JSON.parse(data.toString("utf8")) as ServerMessage;
      } catch {
        return;
      }
      this.absorb(parsed);
    });
  }

  async open(timeoutMs = 5000): Promise<void> {
    if (this.ws.readyState === WebSocket.OPEN) return;
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("ws open timeout")), timeoutMs);
      this.ws.once("open", () => {
        clearTimeout(timer);
        resolve();
      });
      this.ws.once("error", (e) => {
        clearTimeout(timer);
        reject(e);
      });
    });
  }

  send(msg: unknown): void {
    this.ws.send(JSON.stringify(msg));
  }

  private absorb(m: ServerMessage): void {
    this.messages.push(m);
    for (let i = this.waiters.length - 1; i >= 0; i--) {
      const w = this.waiters[i]!;
      if (!this.consumed.has(m) && w.pred(m)) {
        this.waiters.splice(i, 1);
        clearTimeout(w.timer);
        this.consumed.add(m);
        w.resolve(m);
      }
    }
  }

  /** Дождаться первого непотреблённого сообщения данного типа. */
  next<T extends ServerMessage["type"]>(
    type: T,
    timeoutMs = 5000,
    extra?: (m: Extract<ServerMessage, { type: T }>) => boolean,
  ): Promise<Extract<ServerMessage, { type: T }>> {
    const pred = (m: ServerMessage): boolean =>
      m.type === type && (extra ? extra(m as Extract<ServerMessage, { type: T }>) : true);
    const found = this.messages.find((m) => !this.consumed.has(m) && pred(m));
    if (found) {
      this.consumed.add(found);
      return Promise.resolve(found as Extract<ServerMessage, { type: T }>);
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const idx = this.waiters.findIndex((w) => w.timer === timer);
        if (idx >= 0) this.waiters.splice(idx, 1);
        reject(
          new Error(
            `Таймаут ожидания «${type}» (${timeoutMs} мс). Получено: ${this.messages
              .map((m) => m.type)
              .join(", ")}`,
          ),
        );
      }, timeoutMs);
      this.waiters.push({ pred, resolve: resolve as (m: ServerMessage) => void, reject, timer });
    });
  }

  /** Сколько сообщений данного типа уже получено (всего, включая потреблённые). */
  count(type: ServerMessage["type"]): number {
    return this.messages.filter((m) => m.type === type).length;
  }

  /** Убедиться, что сообщения данного типа НЕ приходят в течение ms. */
  async expectSilence(type: ServerMessage["type"], ms = 300): Promise<void> {
    const before = this.count(type);
    await sleep(ms);
    const after = this.count(type);
    if (after > before) {
      throw new Error(`Сообщение «${type}» пришло (${before} → ${after}), ожидалась тишина`);
    }
  }

  close(): void {
    this.closedByUs = true;
    try {
      this.ws.close();
    } catch {
      // уже закрыт
    }
  }

  get closedByClient(): boolean {
    return this.closedByUs;
  }
}

/** Подключить клиента и дождаться open. */
export async function connect(url: string): Promise<MockClient> {
  const client = new MockClient(url);
  await client.open();
  return client;
}

export function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}