import type { Color } from "@arsenal/rules-engine";

/**
 * Токены реконнекта: `base64url(payload).base64url(hmac-sha256)`.
 * Подпись — Web Crypto API (crypto.subtle) с секретом JWT_SECRET, без Node crypto.
 */

export interface ReconnectPayload {
  roomId: string;
  color: Color;
  /** Момент истечения (мс эпохи). */
  exp: number;
}

const TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 суток
const encoder = new TextEncoder();
const decoder = new TextDecoder();

function bytesToB64Url(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]!);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function b64UrlToBytes(b64url: string): Uint8Array<ArrayBuffer> | null {
  try {
    const pad = b64url.length % 4 === 0 ? "" : "=".repeat(4 - (b64url.length % 4));
    const b64 = b64url.replace(/-/g, "+").replace(/_/g, "/") + pad;
    const binary = atob(b64);
    const bytes = new Uint8Array(new ArrayBuffer(binary.length));
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  } catch {
    return null;
  }
}

async function importHmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
}

async function hmacSign(secret: string, body: string): Promise<string> {
  const key = await importHmacKey(secret);
  const sig = await crypto.subtle.sign("HMAC", key, encoder.encode(body));
  return bytesToB64Url(new Uint8Array(sig));
}

export async function issueToken(
  secret: string,
  roomId: string,
  color: Color,
  now = Date.now(),
): Promise<string> {
  const payload: ReconnectPayload = { roomId, color, exp: now + TOKEN_TTL_MS };
  const body = bytesToB64Url(encoder.encode(JSON.stringify(payload)));
  const sig = await hmacSign(secret, body);
  return `${body}.${sig}`;
}

/** Возвращает payload либо null (битая подпись/формат/просрочка). */
export async function verifyToken(
  secret: string,
  token: unknown,
  now = Date.now(),
): Promise<ReconnectPayload | null> {
  if (typeof token !== "string") return null;
  const dot = token.indexOf(".");
  if (dot <= 0) return null;
  const body = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  if (sig.length === 0) return null;
  const sigBytes = b64UrlToBytes(sig);
  if (!sigBytes) return null;

  const key = await importHmacKey(secret);
  const valid = await crypto.subtle.verify("HMAC", key, sigBytes, encoder.encode(body));
  if (!valid) return null;

  const bodyBytes = b64UrlToBytes(body);
  if (!bodyBytes) return null;
  let payload: unknown;
  try {
    payload = JSON.parse(decoder.decode(bodyBytes));
  } catch {
    return null;
  }
  if (typeof payload !== "object" || payload === null) return null;
  const p = payload as Record<string, unknown>;
  if (typeof p.roomId !== "string" || (p.color !== "white" && p.color !== "black")) return null;
  if (typeof p.exp !== "number" || p.exp < now) return null;
  return { roomId: p.roomId, color: p.color, exp: p.exp };
}
