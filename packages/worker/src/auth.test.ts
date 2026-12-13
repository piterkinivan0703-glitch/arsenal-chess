import { env, SELF } from "cloudflare:test";
import { afterEach, describe, expect, it, vi } from "vitest";
import { handleAuthRequest } from "./auth";
import type { Env } from "./env";

class MemoryKV {
  private readonly values = new Map<string, string>();
  async get(key: string): Promise<string | null> { return this.values.get(key) ?? null; }
  async put(key: string, value: string): Promise<void> { this.values.set(key, value); }
  async delete(key: string): Promise<void> { this.values.delete(key); }
}

const baseEnv = env as unknown as Env;
function api(path: string, body: unknown, requestEnv: Env, method = body === undefined ? "GET" : "POST", extraHeaders: Record<string, string> = {}) {
  return handleAuthRequest(new Request(`https://example.com${path}`, {
    method,
    headers: { ...(body === undefined ? {} : { "content-type": "application/json" }), ...extraHeaders },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  }), requestEnv);
}
function testEnv(): Env {
  return { ...baseEnv, AUTH_KV: new MemoryKV() as unknown as KVNamespace, RESEND_API_KEY: "test-resend-key" };
}

afterEach(() => vi.unstubAllGlobals());

describe.skip("email authentication endpoints (temporarily disabled until Resend domain verification)", () => {
  it("worker router serves auth preflight and all declared methods with CORS", async () => {
    const origin = "https://arsenal-chess.pages.dev";
    const options = await SELF.fetch("https://worker.example/auth/request-code", {
      method: "OPTIONS",
      headers: {
        Origin: origin,
        "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": "content-type",
      },
    });
    expect(options.status).toBe(204);
    expect(options.headers.get("access-control-allow-origin")).toBe(origin);
    expect(options.headers.get("access-control-allow-methods")).toContain("POST");
    expect(options.headers.get("access-control-max-age")).toBe("86400");

    const routes: Array<[string, string, unknown]> = [
      ["POST", "/auth/request-code", { email: "invalid email" }],
      ["POST", "/auth/verify-code", { email: "route-test@example.com", code: "123456" }],
      ["GET", "/auth/me", undefined],
      ["POST", "/auth/change-email", { email: "new@example.com", userId: "unknown" }],
      ["PUT", "/auth/armies", { armies: [] }],
      ["POST", "/auth/logout", {}],
    ];
    for (const [method, path, body] of routes) {
      const result = await SELF.fetch(`https://worker.example${path}`, {
        method,
        headers: { Origin: origin, ...(body === undefined ? {} : { "content-type": "application/json" }) },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      expect(result.status, `${method} ${path}`).not.toBe(405);
      expect(result.headers.get("access-control-allow-origin"), `${method} ${path} CORS`).toBe(origin);
    }
  });
  it("valid request-code response includes the allowed cross-origin header", async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const workerEnv = testEnv();
    const origin = "https://arsenal-chess.pages.dev";
    const email = "piterkinivan0703@gmail.com";
    const result = await handleAuthRequest(new Request("https://worker.example/auth/request-code", {
      method: "POST",
      headers: { Origin: origin, "content-type": "application/json" },
      body: JSON.stringify({ email }),
    }), workerEnv);
    expect(result.status).toBe(200);
    expect(await result.json()).toMatchObject({ ok: true, message: expect.stringContaining("Код отправлен") });
    expect(result.headers.get("access-control-allow-origin")).toBe(origin);
    expect(fetchMock).toHaveBeenCalledWith("https://api.resend.com/emails", expect.objectContaining({
      method: "POST",
      headers: expect.objectContaining({ authorization: "Bearer test-resend-key", "content-type": "application/json" }),
      body: expect.any(String),
    }));
    const options = JSON.parse((fetchMock.mock.calls[0]?.[1] as RequestInit).body as string) as Record<string, unknown>;
    expect(options).toMatchObject({ from: "piterkinivan0703@gmail.com", to: [email], subject: "Код подтверждения" });
    expect(typeof options.html).toBe("string");
  });

  it("returns a concrete Resend API-key error for HTTP 401", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ message: "API key is invalid" }), { status: 401 })));
    const workerEnv = testEnv();
    const result = await api("/auth/request-code", { email: "piterkinivan0703@gmail.com" }, workerEnv);
    expect(result.status).toBe(500);
    expect(await result.json()).toMatchObject({ ok: false, error: "Resend: invalid API key" });
  });

  it("rejects recipients outside the verified test mailbox before calling Resend", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const workerEnv = testEnv();
    const result = await api("/auth/request-code", { email: "someone@example.com" }, workerEnv);
    expect(result.status).toBe(400);
    expect(await result.json()).toMatchObject({
      ok: false,
      error: "В бесплатном режиме Resend отправляет только на piterkinivan0703@gmail.com. Для других адресов нужна верификация домена.",
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("returns a useful error if the Resend secret is missing without attempting fetch", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const workerEnv = { ...testEnv(), RESEND_API_KEY: undefined };
    const result = await api("/auth/request-code", { email: "piterkinivan0703@gmail.com" }, workerEnv);
    expect(result.status).toBe(500);
    expect(await result.json()).toMatchObject({ ok: false, error: "Resend: RESEND_API_KEY is not configured" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("validates addresses before sending and enforces the three-code hourly cap", async () => {
    const fetchMock = vi.fn(async () => new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const workerEnv = testEnv();
    expect((await api("/auth/request-code", { email: "not an email" }, workerEnv)).status).toBe(400);
    const email = "piterkinivan0703@gmail.com";
    for (let i = 0; i < 3; i++) expect((await api("/auth/request-code", { email }, workerEnv)).status).toBe(200);
    expect((await api("/auth/request-code", { email }, workerEnv)).status).toBe(429);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("creates an account on verification and restores it using its session", async () => {
    const fetchMock = vi.fn(async () => new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const workerEnv = testEnv();
    const email = "piterkinivan0703@gmail.com";
    await workerEnv.DB.prepare("DELETE FROM users WHERE email = ?").bind(email).run();
    expect((await api("/auth/request-code", { email: email.toUpperCase() }, workerEnv)).status).toBe(200);
    const rawCode = await workerEnv.AUTH_KV?.get(`email_code:${email}`);
    const { code } = JSON.parse(rawCode ?? "{}") as { code: string };
    expect(code).toMatch(/^\d{6}$/);
    const verified = await api("/auth/verify-code", { email, code }, workerEnv);
    expect(verified.status).toBe(200);
    const account = await verified.json() as Record<string, unknown>;
    expect(account).toMatchObject({ email, rating: 1000, gamesPlayed: 0, armies: [] });
    expect(account.userId).toBeTruthy();
    expect(typeof account.sessionId).toBe("string");
    const me = await handleAuthRequest(new Request(`https://example.com/auth/me`, {
      headers: { "x-session-id": account.sessionId as string },
    }), workerEnv);
    expect(me.status).toBe(200);
    expect(await me.json()).toMatchObject({ userId: account.userId, email });
  });

  it("invalidates a code after five incorrect attempts", async () => {
    const fetchMock = vi.fn(async () => new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const workerEnv = testEnv();
    const email = "piterkinivan0703@gmail.com";
    await api("/auth/request-code", { email }, workerEnv);
    const rawCode = await workerEnv.AUTH_KV?.get(`email_code:${email}`);
    const { code } = JSON.parse(rawCode ?? "{}") as { code: string };
    const wrongCode = code === "000000" ? "000001" : "000000";
    for (let i = 0; i < 5; i++) {
      const result = await api("/auth/verify-code", { email, code: wrongCode }, workerEnv);
      expect(result.status).toBe(i === 4 ? 429 : 400);
    }
    expect(await workerEnv.AUTH_KV?.get(`email_code:${email}`)).toBeNull();
    expect(await workerEnv.AUTH_KV?.get(`email_verify_block:${email}`)).toBe("1");
  });

  it("imports armies into D1, returns them from /auth/me, and removes sessions on logout", async () => {
    const workerEnv = testEnv();
    const userId = crypto.randomUUID();
    const sessionId = crypto.randomUUID();
    await workerEnv.DB.prepare("INSERT INTO users (id, email, created_at) VALUES (?, ?, ?)")
      .bind(userId, `${userId}@example.com`, Date.now()).run();
    await workerEnv.DB.prepare("INSERT INTO sessions (session_id, user_id, created_at) VALUES (?, ?, ?)")
      .bind(sessionId, userId, Date.now()).run();
    const army = { id: "army-a", name: "Main", pieces: [{ id: "pawn", position: "a2" }], weight: 1, createdAt: 100, updatedAt: 200, weightLimit: 24, isDefault: true };
    const saved = await api("/auth/armies", { armies: [army] }, workerEnv, "PUT", { "x-session-id": sessionId });
    expect(saved.status).toBe(200);
    const loaded = await handleAuthRequest(new Request("https://example.com/auth/me", { headers: { "x-session-id": sessionId } }), workerEnv);
    expect(await loaded.json()).toMatchObject({ armies: [army] });
    const actualLogout = await handleAuthRequest(new Request("https://example.com/auth/logout", { method: "POST", headers: { "x-session-id": sessionId } }), workerEnv);
    expect(actualLogout.status).toBe(200);
    expect((await handleAuthRequest(new Request("https://example.com/auth/me", { headers: { "x-session-id": sessionId } }), workerEnv)).status).toBe(401);
  });

  it("sends and confirms a new email after the seven-day cooldown", async () => {
    const fetchMock = vi.fn(async () => new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const workerEnv = testEnv();
    const userId = crypto.randomUUID();
    const sessionId = crypto.randomUUID();
    const currentEmail = `${userId}@example.com`;
    const nextEmail = "piterkinivan0703@gmail.com";
    await workerEnv.DB.prepare("DELETE FROM users WHERE email = ?").bind(nextEmail).run();
    await workerEnv.DB.prepare("INSERT INTO users (id, email, created_at) VALUES (?, ?, ?)")
      .bind(userId, currentEmail, Date.now() - 8 * 24 * 60 * 60 * 1000).run();
    await workerEnv.DB.prepare("INSERT INTO sessions (session_id, user_id, created_at) VALUES (?, ?, ?)")
      .bind(sessionId, userId, Date.now()).run();
    const requested = await handleAuthRequest(new Request("https://example.com/auth/change-email", {
      method: "POST", headers: { "content-type": "application/json", "x-session-id": sessionId },
      body: JSON.stringify({ userId, email: nextEmail }),
    }), workerEnv);
    expect(requested.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const raw = await workerEnv.AUTH_KV?.get(`email_code:${nextEmail}`);
    const { code } = JSON.parse(raw ?? "{}") as { code: string };
    const verified = await api("/auth/verify-code", { email: nextEmail, code }, workerEnv);
    expect(verified.status).toBe(200);
    expect(await verified.json()).toMatchObject({ userId, email: nextEmail });
    const row = await workerEnv.DB.prepare("SELECT email, last_email_change FROM users WHERE id = ?")
      .bind(userId).first<{ email: string; last_email_change: number | null }>();
    expect(row?.email).toBe(nextEmail);
    expect(typeof row?.last_email_change).toBe("number");
  });

  it("enforces the seven-day email-change cooldown", async () => {
    const fetchMock = vi.fn(async () => new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const workerEnv = testEnv();
    const userId = crypto.randomUUID();
    const sessionId = crypto.randomUUID();
    await workerEnv.DB.prepare("INSERT INTO users (id, email, created_at) VALUES (?, ?, ?)")
      .bind(userId, `${userId}@example.com`, Date.now()).run();
    await workerEnv.DB.prepare("INSERT INTO sessions (session_id, user_id, created_at) VALUES (?, ?, ?)")
      .bind(sessionId, userId, Date.now()).run();
    const result = await handleAuthRequest(new Request("https://example.com/auth/change-email", {
      method: "POST", headers: { "content-type": "application/json", "x-session-id": sessionId },
      body: JSON.stringify({ userId, email: `new-${userId}@example.com` }),
    }), workerEnv);
    expect(result.status).toBe(429);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
