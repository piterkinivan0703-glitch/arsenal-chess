import { SELF } from "cloudflare:test";
import type { ServerMessage } from "./protocol";

/**
 * Mock-клиент для интеграционных тестов Worker + Durable Objects (через SELF.fetch WebSocket).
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
  private isClosed = false;

  constructor(ws: WebSocket) {
    this.ws = ws;
    this.ws.addEventListener("message", (event: MessageEvent) => {
      const raw = typeof event.data === "string" ? event.data : "";
      let parsed: ServerMessage;
      try {
        parsed = JSON.parse(raw) as ServerMessage;
      } catch {
        return;
      }
      this.absorb(parsed);
    });
    this.ws.addEventListener("close", () => {
      this.isClosed = true;
    });
  }

  send(msg: unknown): void {
    this.ws.send(JSON.stringify(msg));
  }

  sendRaw(raw: string): void {
    this.ws.send(raw);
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

  count(type: ServerMessage["type"]): number {
    return this.messages.filter((m) => m.type === type).length;
  }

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
    this.isClosed = true;
    for (const w of this.waiters.splice(0)) clearTimeout(w.timer);
    try {
      this.ws.close();
    } catch {
      // уже закрыт
    }
  }

  get closed(): boolean {
    return this.isClosed || this.ws.readyState === 3;
  }

  get closedByClient(): boolean {
    return this.closedByUs;
  }
}

export async function connect(path = "/ws"): Promise<MockClient> {
  const res = await SELF.fetch(`https://example.com${path}`, {
    headers: { Upgrade: "websocket" },
  });
  if (res.status !== 101 || !res.webSocket) {
    throw new Error(`WS upgrade failed: ${res.status}`);
  }
  const ws = res.webSocket;
  const client = new MockClient(ws);
  ws.accept();
  return client;
}

export function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}
