import { createHmac, timingSafeEqual } from "node:crypto";
import type { Color } from "@arsenal/rules-engine";

/**
 * Токены реконнекта: `base64url(payload).base64url(hmac-sha256)`.
 * Подпись — node:crypto с секретом JWT_SECRET; без внешних JWT-библиотек.
 */

export interface ReconnectPayload {
  roomId: string;
  color: Color;
  /** Момент истечения (мс эпохи). */
  exp: number;
}

const TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 суток

function b64url(input: string): string {
  return Buffer.from(input, "utf8").toString("base64url");
}

function hmac(secret: string, body: string): string {
  return createHmac("sha256", secret).update(body).digest("base64url");
}

export function issueToken(secret: string, roomId: string, color: Color, now = Date.now()): string {
  const payload: ReconnectPayload = { roomId, color, exp: now + TOKEN_TTL_MS };
  const body = b64url(JSON.stringify(payload));
  return `${body}.${hmac(secret, body)}`;
}

/** Возвращает payload либо null (битая подпись/формат/просрочка). */
export function verifyToken(secret: string, token: unknown, now = Date.now()): ReconnectPayload | null {
  if (typeof token !== "string") return null;
  const dot = token.indexOf(".");
  if (dot <= 0) return null;
  const body = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  if (sig.length === 0) return null;
  const expected = hmac(secret, body);
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  let payload: unknown;
  try {
    payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
  } catch {
    return null;
  }
  if (typeof payload !== "object" || payload === null) return null;
  const p = payload as Record<string, unknown>;
  if (typeof p.roomId !== "string" || (p.color !== "white" && p.color !== "black")) return null;
  if (typeof p.exp !== "number" || p.exp < now) return null;
  return { roomId: p.roomId, color: p.color, exp: p.exp };
}