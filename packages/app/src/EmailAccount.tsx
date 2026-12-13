/* ЗАКОММЕНТИРОВАНО: email-аутентификация временно отключена. Раскомментировать после верификации домена в Resend. */
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent, type ClipboardEvent } from "react";
import { useI18n } from "./i18n";
import { AUTH_SESSION_KEY } from "./storage";
import { loadPresets, savePresets, weightClassOf } from "./armyPresetsStore";
import type { ArmyPreset } from "./armyPresetsStore";
import "./email-account.css";

interface Account {
  userId: string;
  email: string;
  rating: number;
  gamesPlayed: number;
  createdAt: number;
  lastEmailChange: number | null;
  armies: Array<Record<string, unknown>>;
}
type AuthMode = "login" | "change-email";
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function authApiUrl(path: string): string {
  const withoutTrailingSlash = (value: string): string => value.endsWith("/") ? value.slice(0, -1) : value;
  const configuredApi = import.meta.env?.VITE_API_URL?.trim();
  if (configuredApi) return `${withoutTrailingSlash(configuredApi)}${path}`;
  const websocketUrl = import.meta.env?.VITE_WS_URL?.trim();
  if (websocketUrl) {
    try {
      const apiUrl = new URL(websocketUrl);
      apiUrl.protocol = apiUrl.protocol === "wss:" ? "https:" : "http:";
      let basePath = apiUrl.pathname;
      if (basePath.endsWith("/ws")) basePath = basePath.slice(0, -3);
      basePath = basePath === "/" ? "" : withoutTrailingSlash(basePath);
      return `${apiUrl.origin}${basePath}${path}`;
    } catch { /* invalid env URL: local Vite proxy remains a safe fallback */ }
  }
  // In development Vite proxies relative /auth/* to the Worker.
  return path;
}

async function authFetch(path: string, options: RequestInit = {}, sessionId?: string): Promise<Record<string, unknown>> {
  const headers = new Headers(options.headers);
  if (options.body !== undefined) headers.set("content-type", "application/json");
  if (sessionId) headers.set("x-session-id", sessionId);
  const response = await fetch(authApiUrl(path), { ...options, headers });
  const body: unknown = await response.json().catch(() => ({}));
  const payload = body && typeof body === "object" ? body as Record<string, unknown> : {};
  if (!response.ok) throw new Error(typeof payload.error === "string" ? payload.error : `Request failed (${response.status})`);
  return payload;
}

function asPresets(input: unknown): ArmyPreset[] {
  if (!Array.isArray(input)) return [];
  return input.flatMap((item): ArmyPreset[] => {
    if (!item || typeof item !== "object") return [];
    const army = item as Record<string, unknown>;
    if (typeof army.id !== "string" || typeof army.name !== "string" || !Array.isArray(army.pieces)) return [];
    const pieces = army.pieces.filter((piece): piece is { id: string; position: string } =>
      !!piece && typeof piece === "object"
      && typeof (piece as Record<string, unknown>).id === "string"
      && typeof (piece as Record<string, unknown>).position === "string",
    );
    return [{
      id: army.id,
      name: army.name,
      pieces,
      createdAt: typeof army.createdAt === "number" ? army.createdAt : Date.now(),
      updatedAt: typeof army.updatedAt === "number" ? army.updatedAt : Date.now(),
      isDefault: army.isDefault === true,
      weightLimit: typeof army.weightLimit === "number" ? army.weightLimit : 50,
      weightClass: weightClassOf(typeof army.weight === "number" ? army.weight : 0),
      ...(army.stats && typeof army.stats === "object" ? { stats: army.stats as ArmyPreset["stats"] } : {}),
    }];
  });
}

function nextChangeAt(account: Account): number {
  return (account.lastEmailChange ?? account.createdAt) + 7 * 24 * 60 * 60 * 1000;
}

function EmailAccountDisabled() {
  const { lang } = useI18n();
  const en = lang === "en";
  const [sessionId, setSessionId] = useState(() => {
    try { return localStorage.getItem(AUTH_SESSION_KEY) ?? ""; } catch { return ""; }
  });
  const [account, setAccount] = useState<Account | null>(null);
  const [mode, setMode] = useState<AuthMode | null>(null);
  const [email, setEmail] = useState("");
  const [digits, setDigits] = useState<string[]>(Array(6).fill(""));
  const [codeSent, setCodeSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const codeRefs = useRef<Array<HTMLInputElement | null>>([]);
  const emailInput = useRef<HTMLInputElement | null>(null);
  const code = digits.join("");
  const canChangeAt = account ? nextChangeAt(account) : 0;
  const canChangeEmail = Boolean(account && Date.now() >= canChangeAt);

  const acceptAccount = (data: Record<string, unknown>, nextSession?: string): Account => {
    const result: Account = {
      userId: typeof data.userId === "string" ? data.userId : "",
      email: typeof data.email === "string" ? data.email : "",
      rating: typeof data.rating === "number" ? data.rating : 1000,
      gamesPlayed: typeof data.gamesPlayed === "number" ? data.gamesPlayed : 0,
      createdAt: typeof data.createdAt === "number" ? data.createdAt : Date.now(),
      lastEmailChange: typeof data.lastEmailChange === "number" ? data.lastEmailChange : null,
      armies: Array.isArray(data.armies) ? data.armies as Array<Record<string, unknown>> : [],
    };
    if (nextSession) {
      try { localStorage.setItem(AUTH_SESSION_KEY, nextSession); } catch { /* session remains active in memory */ }
      setSessionId(nextSession);
    }
    const remoteArmies = asPresets(result.armies);
    if (remoteArmies.length) {
      savePresets(remoteArmies);
      result.armies = remoteArmies as unknown as Array<Record<string, unknown>>;
    } else {
      // First login on this device: bootstrap the cloud account from local presets.
      const localArmies = loadPresets();
      if (localArmies.length) {
        savePresets(localArmies);
        result.armies = localArmies as unknown as Array<Record<string, unknown>>;
      }
    }
    setAccount(result);
    return result;
  };

  useEffect(() => {
    if (!sessionId) return;
    let active = true;
    void authFetch("/auth/me", { method: "GET" }, sessionId)
      .then((data) => { if (active) acceptAccount(data); })
      .catch((error: unknown) => {
        if (!active) return;
        try { localStorage.removeItem(AUTH_SESSION_KEY); } catch { /* storage unavailable */ }
        setSessionId("");
        setMessage(error instanceof Error ? error.message : (en ? "Could not restore session." : "Не удалось восстановить сессию."));
      });
    return () => { active = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId]);

  useEffect(() => {
    if (mode === "login" && !codeSent) emailInput.current?.focus();
    if (codeSent) codeRefs.current[0]?.focus();
  }, [mode, codeSent]);

  const openModal = (nextMode: AuthMode): void => {
    setMode(nextMode);
    setEmail("");
    setDigits(Array(6).fill(""));
    setCodeSent(false);
    setMessage("");
  };
  const closeModal = (): void => {
    setMode(null);
    setCodeSent(false);
    setDigits(Array(6).fill(""));
    setMessage("");
  };

  const requestCode = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    if (!EMAIL_PATTERN.test(email.trim())) return;
    setBusy(true);
    setMessage("");
    try {
      const change = mode === "change-email";
      await authFetch(change ? "/auth/change-email" : "/auth/request-code", {
        method: "POST",
        body: JSON.stringify(change ? { email, userId: account?.userId } : { email }),
      }, change ? sessionId : undefined);
      setCodeSent(true);
      setMessage(en ? "Code sent. Check your inbox." : "Код отправлен. Проверьте почту.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : (en ? "Could not send the code." : "Не удалось отправить код."));
    } finally { setBusy(false); }
  };

  const verifyCode = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    if (code.length !== 6) return;
    setBusy(true);
    setMessage("");
    try {
      const data = await authFetch("/auth/verify-code", { method: "POST", body: JSON.stringify({ email, code }) });
      const nextSession = typeof data.sessionId === "string" ? data.sessionId : "";
      acceptAccount(data, nextSession);
      setMode(null);
      setCodeSent(false);
      setMessage(en ? "Email verified. This device is now signed in." : "Email подтверждён. Вы вошли в аккаунт на этом устройстве.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : (en ? "Could not verify the code." : "Не удалось проверить код."));
    } finally { setBusy(false); }
  };

  const signOut = async (): Promise<void> => {
    if (sessionId) await authFetch("/auth/logout", { method: "POST" }, sessionId).catch(() => undefined);
    try { localStorage.removeItem(AUTH_SESSION_KEY); } catch { /* storage unavailable */ }
    setSessionId("");
    setAccount(null);
    setMessage("");
  };

  const setCodeDigit = (index: number, value: string): void => {
    const chars = value.replace(/\D/g, "").slice(-6).split("");
    if (chars.length > 1) {
      const next = Array(6).fill("") as string[];
      chars.slice(0, 6).forEach((char, offset) => { next[offset] = char; });
      setDigits(next);
      codeRefs.current[Math.min(chars.length, 5)]?.focus();
      return;
    }
    const next = [...digits];
    next[index] = chars[0] ?? "";
    setDigits(next);
    if (chars[0] && index < 5) codeRefs.current[index + 1]?.focus();
  };
  const onCodeKeyDown = (index: number, event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === "Backspace" && !digits[index] && index > 0) codeRefs.current[index - 1]?.focus();
    if (event.key === "ArrowLeft" && index > 0) codeRefs.current[index - 1]?.focus();
    if (event.key === "ArrowRight" && index < 5) codeRefs.current[index + 1]?.focus();
  };
  const onCodePaste = (event: ClipboardEvent<HTMLDivElement>): void => {
    const chars = event.clipboardData.getData("text").replace(/\D/g, "").slice(0, 6).split("");
    if (!chars.length) return;
    event.preventDefault();
    const next = Array(6).fill("") as string[];
    chars.forEach((char, index) => { next[index] = char; });
    setDigits(next);
    codeRefs.current[Math.min(chars.length, 5)]?.focus();
  };

  const changeText = canChangeEmail
    ? (en ? "Change email" : "Сменить email")
    : (en
      ? `Email can be changed ${new Date(canChangeAt).toLocaleDateString(en ? "en-GB" : "ru-RU")}`
      : `Смена email доступна ${new Date(canChangeAt).toLocaleDateString("ru-RU")}`);

  return (
    <>
      <section className="email-account card" aria-label={en ? "Email account" : "Аккаунт по email"}>
        <div className="card-title">
          <div>
            <div className="eyebrow muted">{en ? "ACCOUNT" : "АККАУНТ"}</div>
            <h2>{account ? (en ? "Email account" : "Аккаунт по email") : (en ? "Save your account" : "Сохраните аккаунт")}</h2>
          </div>
          {account ? <span className="email-account-address">{en ? "Email:" : "Email:"} {account.email}</span> : null}
        </div>
        {account ? (
          <>
            <p className="email-account-copy">{en ? "Your account is verified. Sign in with this email on another device to restore your armies." : "Email подтверждён. Войдите с ним на другом устройстве, чтобы восстановить свои армии."}</p>
            <div className="email-account-stats">
              <span>{en ? "Rating" : "Рейтинг"}: <b>{account.rating}</b></span>
              <span>{en ? "Games" : "Партии"}: <b>{account.gamesPlayed}</b></span>
              <span>{en ? "Armies" : "Армии"}: <b>{account.armies.length}</b></span>
            </div>
            <div className="email-account-actions">
              <button type="button" className="text-button" disabled={!canChangeEmail} onClick={() => openModal("change-email")}>{changeText}</button>
              <button type="button" className="text-button" onClick={() => void signOut()}>{en ? "Sign out" : "Выйти"}</button>
            </div>
          </>
        ) : (
          <>
            <p className="email-account-copy">{en ? "Email not verified. Play as a guest, or add an email to sign in on any device." : "Email не подтверждён. Можно играть без аккаунта или привязать email для входа с любого устройства."}</p>
            <button type="button" className="primary email-account-login" onClick={() => openModal("login")}>{en ? "Sign in with email" : "Войти через email"}</button>
          </>
        )}
        {message && <p className="email-account-message" role="status">{message}</p>}
      </section>

      {mode && (
        <div className="email-auth-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) closeModal(); }}>
          <section className="email-auth-modal" role="dialog" aria-modal="true" aria-labelledby="email-auth-title">
            <button type="button" className="email-auth-close" aria-label={en ? "Close" : "Закрыть"} onClick={closeModal}>×</button>
            <div className="eyebrow muted">{en ? "EMAIL ACCOUNT" : "АККАУНТ ПО EMAIL"}</div>
            <h2 id="email-auth-title">{mode === "change-email" ? (en ? "Change email" : "Сменить email") : (en ? "Sign in with email" : "Войти через email")}</h2>
            {!codeSent ? (
              <form className="email-account-form" onSubmit={(event) => void requestCode(event)}>
                <label htmlFor="account-email">{mode === "change-email" ? (en ? "New email address" : "Новый адрес email") : (en ? "Email address" : "Адрес email")}</label>
                <input ref={emailInput} id="account-email" type="email" required maxLength={254} autoComplete="email" value={email} onChange={(event) => setEmail(event.currentTarget.value)} placeholder="name@example.com" />
                <button type="submit" className="primary" disabled={busy || !EMAIL_PATTERN.test(email.trim())}>{busy ? (en ? "Sending…" : "Отправка…") : (en ? "Send code" : "Отправить код")}</button>
              </form>
            ) : (
              <form className="email-account-form" onSubmit={(event) => void verifyCode(event)}>
                <label>{en ? `Enter the 6-digit code sent to ${email}` : `Введите 6-значный код, отправленный на ${email}`}</label>
                <div className="email-code-fields" onPaste={onCodePaste}>
                  {digits.map((digit, index) => (
                    <input
                      key={index}
                      ref={(node) => { codeRefs.current[index] = node; }}
                      aria-label={`${en ? "Code digit" : "Цифра кода"} ${index + 1}`}
                      type="text" inputMode="numeric" autoComplete={index === 0 ? "one-time-code" : "off"}
                      pattern="[0-9]*" maxLength={1} value={digit}
                      onChange={(event) => setCodeDigit(index, event.currentTarget.value)}
                      onKeyDown={(event) => onCodeKeyDown(index, event)}
                    />
                  ))}
                </div>
                <button type="submit" className="primary" disabled={busy || code.length !== 6}>{busy ? (en ? "Checking…" : "Проверка…") : (en ? "Verify" : "Подтвердить")}</button>
                <button type="button" className="text-button" onClick={() => { setCodeSent(false); setDigits(Array(6).fill("")); }}>{en ? "Use another email" : "Изменить email"}</button>
              </form>
            )}
            {message && <p className="email-account-message" role="alert">{message}</p>}
          </section>
        </div>
      )}
    </>
  );
}

// Temporary no-op: keep the full implementation above for quick restoration.
export default function EmailAccount() {
  return null;
}
