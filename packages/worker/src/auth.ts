/* ЗАКОММЕНТИРОВАНО: email-аутентификация временно отключена. Раскомментировать после верификации домена в Resend. */
import { jsonResponse } from "./admin";
import type { Env } from "./env";
import { originAllowed } from "./originGuard";

const CODE_TTL_SECONDS = 300;
const RATE_WINDOW_SECONDS = 3600;
const MAX_CODES_PER_HOUR = 3;
const MAX_CODE_ATTEMPTS = 5;
const ATTEMPT_BLOCK_SECONDS = 600;
const RESEND_TEST_EMAIL = "piterkinivan0703@gmail.com";
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

type AuthPurpose = "login" | "change-email";
interface StoredCode {
  code: string;
  createdAt: number;
  purpose: AuthPurpose;
  userId?: string;
}
interface RateLimit { count: number; resetAt: number }
interface ArmyRow {
  id: string;
  name: string;
  pieces: string;
  weight: number;
  created_at: number;
  updated_at: number;
}
interface UserRow {
  id: string;
  email: string;
  rating: number;
  games_played: number;
  wins: number;
  losses: number;
  created_at: number;
  last_email_change: number | null;
}

function response(status: number, body: unknown, request: Request, env: Env): Response {
  return jsonResponse(status, body, request.headers.get("origin"), parseAllowedOrigins(env.ALLOWED_ORIGINS));
}

function parseAllowedOrigins(raw?: string): string[] | null {
  if (!raw?.trim()) return null;
  return raw.split(",").map((origin) => origin.trim()).filter(Boolean);
}

function normalizeEmail(input: unknown): string | null {
  if (typeof input !== "string") return null;
  const email = input.trim().toLowerCase();
  return email.length <= 254 && EMAIL_PATTERN.test(email) ? email : null;
}

async function readBody(request: Request): Promise<Record<string, unknown> | null> {
  try {
    const value: unknown = await request.json();
    return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
  } catch { return null; }
}

function randomCode(): string {
  const bytes = new Uint32Array(1);
  crypto.getRandomValues(bytes);
  return String(bytes[0]! % 1_000_000).padStart(6, "0");
}
function randomId(): string { return crypto.randomUUID(); }

function maskEmail(email: string): string {
  const [local, domain] = email.split("@");
  return `${local?.slice(0, 1) ?? "*"}***@${domain ?? "***"}`;
}

function authLog(level: "log" | "error", message: string, data: Record<string, unknown>): void {
  const line = `[auth] ${message}`;
  if (level === "error") console.error(line, data);
  else console.log(line, data);
}

type ResendResult = { ok: true } | { ok: false; status: number; message: string };

function providerError(status: number, body: string): string {
  let detail = "";
  try {
    const parsed = JSON.parse(body) as { message?: unknown; error?: unknown };
    detail = typeof parsed.message === "string" ? parsed.message : typeof parsed.error === "string" ? parsed.error : "";
  } catch { /* non-JSON error body */ }
  const normalized = detail.toLowerCase();
  if (status === 401 || (normalized.includes("api key") && (normalized.includes("invalid") || normalized.includes("unauthorized")))) {
    return "Resend: invalid API key";
  }
  if ((status === 403 || status === 422) && /(from|sender|domain|verified|verification)/i.test(detail)) {
    return "Resend: from address not verified";
  }
  return `Resend: request rejected (HTTP ${status})${detail ? `: ${detail.slice(0, 240)}` : ""}`;
}

async function sendCode(env: Env, email: string, code: string, purpose: AuthPurpose): Promise<ResendResult> {
  const action = purpose === "change-email" ? "change-email" : "request-code";
  if (!env.RESEND_API_KEY) {
    authLog("error", `${action}: Resend skipped, missing API key`, { to: maskEmail(email) });
    return { ok: false, status: 500, message: "Resend: RESEND_API_KEY is not configured" };
  }
  const from = env.AUTH_EMAIL_FROM?.trim() || RESEND_TEST_EMAIL;
  authLog("log", `${action}: calling Resend`, { to: maskEmail(email), from });
  try {
    const result = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { authorization: `Bearer ${env.RESEND_API_KEY}`, "content-type": "application/json" },
      body: JSON.stringify({
        from,
        to: [email],
        subject: "Код подтверждения",
        text: `Ваш код подтверждения: ${code}. Код действителен 5 минут.`,
        html: `<p>Ваш код: <b>${code}</b></p><p>Код действителен 5 минут.</p>`,
      }),
    });
    authLog("log", `${action}: Resend responded`, { status: result.status, ok: result.ok, to: maskEmail(email) });
    if (result.ok) return { ok: true };
    const body = await result.text();
    const message = providerError(result.status, body);
    authLog("error", `${action}: Resend rejected the email`, {
      status: result.status,
      to: maskEmail(email),
      reason: message,
    });
    return { ok: false, status: result.status, message };
  } catch (error) {
    const err = error instanceof Error ? error : new Error(String(error));
    authLog("error", `${action}: Resend fetch failed`, {
      to: maskEmail(email), error: err.message, stack: err.stack,
    });
    return { ok: false, status: 500, message: `Resend fetch failed: ${err.message}` };
  }
}

async function issueCode(request: Request, env: Env, email: string, purpose: AuthPurpose, userId?: string): Promise<Response> {
  const action = purpose === "change-email" ? "change-email" : "request-code";
  if (env.AUTH_EMAIL_ALLOW_ALL?.trim().toLowerCase() !== "true" && email !== RESEND_TEST_EMAIL) {
    return response(400, {
      ok: false,
      error: `В бесплатном режиме Resend отправляет только на ${RESEND_TEST_EMAIL}. Для других адресов нужна верификация домена.`,
    }, request, env);
  }
  if (!env.AUTH_KV) {
    authLog("error", `${action}: KV unavailable`, { email: maskEmail(email) });
    return response(503, { ok: false, error: "Email-аутентификация не настроена." }, request, env);
  }
  const now = Date.now();
  const blockKey = `email_verify_block:${email}`;
  if (await env.AUTH_KV.get(blockKey)) {
    return response(429, { ok: false, error: "Слишком много попыток. Попробуйте через 10 минут." }, request, env);
  }
  const rateKey = `email_rate_limit:${email}`;
  let rate: RateLimit = { count: 0, resetAt: now + RATE_WINDOW_SECONDS * 1000 };
  const rateRaw = await env.AUTH_KV.get(rateKey);
  if (rateRaw) {
    try {
      const previous = JSON.parse(rateRaw) as RateLimit;
      if (Number.isFinite(previous.resetAt) && previous.resetAt > now) rate = previous;
    } catch { /* malformed/expired entry starts a fresh window */ }
  }
  if (rate.count >= MAX_CODES_PER_HOUR) {
    return response(429, { ok: false, error: "Превышен лимит: можно запросить не более 3 кодов в час." }, request, env);
  }

  const code = randomCode();
  // Do not log the one-time password itself: tail logs must never become an auth bypass.
  authLog("log", `${action}: verification code generated`, { email: maskEmail(email), codeLength: code.length });
  const stored: StoredCode = { code, createdAt: now, purpose, ...(userId ? { userId } : {}) };
  await env.AUTH_KV.put(`email_code:${email}`, JSON.stringify(stored), { expirationTtl: CODE_TTL_SECONDS });
  const nextRate = { count: rate.count + 1, resetAt: rate.resetAt };
  await env.AUTH_KV.put(rateKey, JSON.stringify(nextRate), {
    expirationTtl: Math.max(1, Math.ceil((nextRate.resetAt - now) / 1000)),
  });
  await env.AUTH_KV.delete(`email_verify_attempts:${email}`);

  const resend = await sendCode(env, email, code, purpose);
  if (!resend.ok) {
    await env.AUTH_KV.delete(`email_code:${email}`);
    return response(500, { ok: false, error: resend.message }, request, env);
  }
  return response(200, { ok: true, message: "Код отправлен на указанный адрес.", expiresIn: CODE_TTL_SECONDS }, request, env);
}

async function getUser(db: D1Database, email: string): Promise<UserRow | null> {
  return db.prepare("SELECT id, email, rating, games_played, wins, losses, created_at, last_email_change FROM users WHERE email = ?")
    .bind(email).first<UserRow>();
}

function parseArmyRecord(raw: string): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(raw);
    if (Array.isArray(value)) return { pieces: value };
    return value && typeof value === "object" ? value as Record<string, unknown> : { pieces: [] };
  } catch { return { pieces: [] }; }
}

async function userPayload(db: D1Database, user: UserRow): Promise<Record<string, unknown>> {
  const { results } = await db.prepare(
    "SELECT id, name, pieces, weight, created_at, updated_at FROM user_armies WHERE user_id = ? ORDER BY created_at ASC",
  ).bind(user.id).all<ArmyRow>();
  return {
    userId: user.id,
    email: user.email,
    rating: user.rating,
    gamesPlayed: user.games_played,
    createdAt: user.created_at,
    lastEmailChange: user.last_email_change,
    armies: results.map((army) => {
      const stored = parseArmyRecord(army.pieces);
      return {
        id: army.id,
        name: army.name,
        pieces: Array.isArray(stored.pieces) ? stored.pieces : [],
        weight: army.weight,
        createdAt: army.created_at,
        updatedAt: army.updated_at,
        weightLimit: stored.weightLimit,
        isDefault: stored.isDefault,
        stats: stored.stats,
      };
    }),
  };
}

function sessionIdFrom(request: Request, url: URL): string | null {
  const value = request.headers.get("x-session-id")
    ?? request.headers.get("authorization")?.match(/^Bearer\s+(.+)$/i)?.[1]
    ?? url.searchParams.get("sessionId");
  return value && /^[\w-]{16,100}$/.test(value) ? value : null;
}

async function sessionUser(env: Env, request: Request, url: URL): Promise<string | null> {
  const sessionId = sessionIdFrom(request, url);
  if (!sessionId) return null;
  const row = await env.DB.prepare("SELECT user_id, created_at FROM sessions WHERE session_id = ?")
    .bind(sessionId).first<{ user_id: string; created_at: number }>();
  if (!row) return null;
  if (row.created_at + 365 * 24 * 60 * 60 * 1000 < Date.now()) {
    await env.DB.prepare("DELETE FROM sessions WHERE session_id = ?").bind(sessionId).run();
    return null;
  }
  return row.user_id;
}

function sanitizeArmy(value: unknown): {
  id: string; name: string; pieces: Array<{ id: string; position: string }>;
  weight: number; createdAt: number; updatedAt: number; weightLimit: number; isDefault: boolean; stats?: unknown;
} | null {
  if (!value || typeof value !== "object") return null;
  const army = value as Record<string, unknown>;
  if (typeof army.id !== "string" || !army.id || typeof army.name !== "string" || !army.name.trim()) return null;
  if (!Array.isArray(army.pieces) || army.pieces.length > 32) return null;
  const pieces = army.pieces.filter((piece): piece is { id: string; position: string } =>
    !!piece && typeof piece === "object"
    && typeof (piece as Record<string, unknown>).id === "string"
    && typeof (piece as Record<string, unknown>).position === "string"
    && /^[a-h][1-8]$/.test((piece as Record<string, unknown>).position as string),
  );
  if (pieces.length !== army.pieces.length) return null;
  const number = (input: unknown, fallback: number): number =>
    typeof input === "number" && Number.isFinite(input) ? Math.trunc(input) : fallback;
  return {
    id: army.id.slice(0, 100), name: army.name.trim().slice(0, 80), pieces,
    weight: Math.max(0, Math.min(10000, number(army.weight, 0))),
    createdAt: number(army.createdAt, Date.now()), updatedAt: number(army.updatedAt, Date.now()),
    weightLimit: number(army.weightLimit, 50), isDefault: army.isDefault === true,
    ...(army.stats && typeof army.stats === "object" ? { stats: army.stats } : {}),
  };
}

async function saveArmies(db: D1Database, userId: string, armies: unknown[]): Promise<void> {
  const normalized = armies.slice(0, 15).map(sanitizeArmy);
  if (normalized.some((army) => army === null)) throw new Error("Одна или несколько армий имеют неверный формат.");
  const statements: D1PreparedStatement[] = [db.prepare("DELETE FROM user_armies WHERE user_id = ?").bind(userId)];
  for (const army of normalized as NonNullable<(typeof normalized)[number]>[]) {
    statements.push(db.prepare(
      `INSERT INTO user_armies (id, user_id, name, pieces, weight, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).bind(army.id, userId, army.name, JSON.stringify({
      pieces: army.pieces, weightLimit: army.weightLimit, isDefault: army.isDefault, stats: army.stats,
    }), army.weight, army.createdAt, army.updatedAt));
  }
  await db.batch(statements);
}

export async function handleAuthRequest(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname;
  const origin = request.headers.get("origin");
  if (request.method === "OPTIONS") return response(204, null, request, env);
  const methods: Record<string, string> = {
    "/auth/request-code": "POST", "/auth/verify-code": "POST", "/auth/change-email": "POST",
    "/auth/logout": "POST", "/auth/me": "GET", "/auth/armies": "PUT",
  };
  if (methods[path] && request.method !== methods[path]) {
    return response(405, { ok: false, error: `Только ${methods[path]}.` }, request, env);
  }
  if (!originAllowed(parseAllowedOrigins(env.ALLOWED_ORIGINS), origin)) {
    return response(403, { ok: false, error: "Origin не разрешён." }, request, env);
  }

  if (path === "/auth/request-code") {
    const body = await readBody(request);
    const email = normalizeEmail(body?.email);
    if (!email) return response(400, { ok: false, error: "Укажите корректный email." }, request, env);
    authLog("log", "request-code: request received", {
      email: maskEmail(email), envHasKey: Boolean(env.RESEND_API_KEY), kvAvailable: Boolean(env.AUTH_KV),
    });
    try {
      return await issueCode(request, env, email, "login");
    } catch (error) {
      const err = error instanceof Error ? error : new Error(String(error));
      authLog("error", "request-code: unexpected failure", {
        email: maskEmail(email), error: err.message, stack: err.stack,
      });
      return response(500, { ok: false, error: `Email request failed: ${err.message}` }, request, env);
    }
  }

  if (path === "/auth/verify-code") {
    const body = await readBody(request);
    const email = normalizeEmail(body?.email);
    const code = typeof body?.code === "string" ? body.code.trim() : "";
    if (!email || !/^\d{6}$/.test(code)) return response(400, { ok: false, error: "Введите корректный email и 6-значный код." }, request, env);
    if (!env.AUTH_KV) return response(503, { ok: false, error: "Email-аутентификация не настроена." }, request, env);
    const blockKey = `email_verify_block:${email}`;
    if (await env.AUTH_KV.get(blockKey)) return response(429, { ok: false, error: "Слишком много попыток. Попробуйте через 10 минут." }, request, env);
    const codeKey = `email_code:${email}`;
    const raw = await env.AUTH_KV.get(codeKey);
    if (!raw) return response(400, { ok: false, error: "Код истёк или не запрашивался. Запросите новый код." }, request, env);
    let stored: StoredCode;
    try { stored = JSON.parse(raw) as StoredCode; } catch {
      await env.AUTH_KV.delete(codeKey);
      return response(400, { ok: false, error: "Код недействителен. Запросите новый." }, request, env);
    }
    if (stored.code !== code) {
      const attemptsKey = `email_verify_attempts:${email}`;
      const attempts = Number(await env.AUTH_KV.get(attemptsKey) ?? "0") + 1;
      if (attempts >= MAX_CODE_ATTEMPTS) {
        await env.AUTH_KV.delete(codeKey);
        await env.AUTH_KV.delete(attemptsKey);
        await env.AUTH_KV.put(blockKey, "1", { expirationTtl: ATTEMPT_BLOCK_SECONDS });
        return response(429, { ok: false, error: "Слишком много попыток. Email заблокирован на 10 минут." }, request, env);
      }
      const ttl = Math.max(1, Math.ceil((CODE_TTL_SECONDS * 1000 - (Date.now() - stored.createdAt)) / 1000));
      await env.AUTH_KV.put(attemptsKey, String(attempts), { expirationTtl: ttl });
      const left = MAX_CODE_ATTEMPTS - attempts;
      return response(400, { ok: false, error: `Неверный код. Осталось попыток: ${left}.` }, request, env);
    }
    await env.AUTH_KV.delete(codeKey);
    await env.AUTH_KV.delete(`email_verify_attempts:${email}`);

    let user: UserRow | null;
    if (stored.purpose === "change-email") {
      if (!stored.userId) return response(400, { ok: false, error: "Запрос смены email недействителен." }, request, env);
      const existing = await env.DB.prepare("SELECT id FROM users WHERE email = ?").bind(email).first<{ id: string }>();
      if (existing && existing.id !== stored.userId) return response(409, { ok: false, error: "Этот email уже привязан к другому аккаунту." }, request, env);
      await env.DB.prepare("UPDATE users SET email = ?, last_email_change = ? WHERE id = ?")
        .bind(email, Date.now(), stored.userId).run();
      user = await env.DB.prepare("SELECT id, email, rating, games_played, wins, losses, created_at, last_email_change FROM users WHERE id = ?")
        .bind(stored.userId).first<UserRow>();
    } else {
      user = await getUser(env.DB, email);
      if (!user) {
        const id = randomId();
        await env.DB.prepare("INSERT INTO users (id, email, created_at, last_email_change) VALUES (?, ?, ?, NULL)")
          .bind(id, email, Date.now()).run();
        user = await getUser(env.DB, email);
      }
    }
    if (!user) return response(500, { ok: false, error: "Не удалось загрузить аккаунт." }, request, env);
    const sessionId = randomId();
    await env.DB.prepare("INSERT INTO sessions (session_id, user_id, created_at) VALUES (?, ?, ?)")
      .bind(sessionId, user.id, Date.now()).run();
    return response(200, { ok: true, ...(await userPayload(env.DB, user)), sessionId }, request, env);
  }

  if (path === "/auth/me") {
    const userId = await sessionUser(env, request, url);
    if (!userId) return response(401, { ok: false, error: "Сессия недействительна или истекла." }, request, env);
    const user = await env.DB.prepare("SELECT id, email, rating, games_played, wins, losses, created_at, last_email_change FROM users WHERE id = ?")
      .bind(userId).first<UserRow>();
    if (!user) return response(404, { ok: false, error: "Аккаунт не найден." }, request, env);
    return response(200, { ok: true, ...(await userPayload(env.DB, user)) }, request, env);
  }

  if (path === "/auth/change-email") {
    const body = await readBody(request);
    const email = normalizeEmail(body?.email);
    const claimedUserId = typeof body?.userId === "string" ? body.userId : "";
    if (!email) return response(400, { ok: false, error: "Укажите корректный email." }, request, env);
    const userId = await sessionUser(env, request, url);
    if (!userId || userId !== claimedUserId) return response(401, { ok: false, error: "Нужна действующая сессия этого аккаунта." }, request, env);
    const current = await env.DB.prepare("SELECT id, created_at, last_email_change, email FROM users WHERE id = ?").bind(userId)
      .first<{ id: string; created_at: number; last_email_change: number | null; email: string }>();
    if (!current) return response(404, { ok: false, error: "Аккаунт не найден." }, request, env);
    if (email === current.email) return response(400, { ok: false, error: "Это уже текущий email." }, request, env);
    const reserved = await env.DB.prepare("SELECT id FROM users WHERE email = ?").bind(email).first<{ id: string }>();
    if (reserved && reserved.id !== userId) return response(409, { ok: false, error: "Этот email уже привязан к другому аккаунту." }, request, env);
    const lastChange = current.last_email_change ?? current.created_at;
    const remainingMs = lastChange + 7 * 24 * 60 * 60 * 1000 - Date.now();
    if (remainingMs > 0) {
      const days = Math.ceil(remainingMs / (24 * 60 * 60 * 1000));
      return response(429, { ok: false, error: `Email можно менять раз в 7 дней. Повторите через ${days} дн.` }, request, env);
    }
    return issueCode(request, env, email, "change-email", userId);
  }

  if (path === "/auth/armies") {
    const userId = await sessionUser(env, request, url);
    if (!userId) return response(401, { ok: false, error: "Нужна действующая сессия." }, request, env);
    const body = await readBody(request);
    if (!Array.isArray(body?.armies) || body.armies.length > 15) {
      return response(400, { ok: false, error: "Можно сохранить не более 15 армий." }, request, env);
    }
    try { await saveArmies(env.DB, userId, body.armies); }
    catch (error) { return response(400, { ok: false, error: error instanceof Error ? error.message : "Неверный формат армии." }, request, env); }
    const user = await env.DB.prepare("SELECT id, email, rating, games_played, wins, losses, created_at, last_email_change FROM users WHERE id = ?")
      .bind(userId).first<UserRow>();
    return user
      ? response(200, { ok: true, ...(await userPayload(env.DB, user)) }, request, env)
      : response(404, { ok: false, error: "Аккаунт не найден." }, request, env);
  }

  if (path === "/auth/logout") {
    const sessionId = sessionIdFrom(request, url);
    if (!sessionId) return response(401, { ok: false, error: "Нужна действующая сессия." }, request, env);
    await env.DB.prepare("DELETE FROM sessions WHERE session_id = ?").bind(sessionId).run();
    return response(200, { ok: true }, request, env);
  }

  return response(404, { ok: false, error: "Маршрут не найден." }, request, env);
}
