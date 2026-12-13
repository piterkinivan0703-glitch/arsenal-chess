// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import EmailAccount, { authApiUrl } from "./EmailAccount";
import { AUTH_SESSION_KEY } from "./storage";
import { setLanguage } from "./i18n";

let host: HTMLDivElement;
let root: Root;
function mount(): HTMLDivElement {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root.render(createElement(EmailAccount)));
  return host;
}
function setInput(input: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  setter?.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

beforeEach(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  window.localStorage.clear();
  setLanguage("ru");
});
afterEach(() => {
  if (root) act(() => root.unmount());
  host?.remove();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = false;
});

describe.skip("EmailAccount (temporarily disabled until Resend domain verification)", () => {
  it("targets the HTTP origin paired with the configured websocket worker", () => {
    vi.stubEnv("VITE_WS_URL", "wss://arsenal-worker.piterkinivan0703.workers.dev/ws");
    expect(authApiUrl("/auth/request-code")).toBe("https://arsenal-worker.piterkinivan0703.workers.dev/auth/request-code");
    vi.stubEnv("VITE_API_URL", "https://api.example.test/");
    expect(authApiUrl("/auth/me")).toBe("https://api.example.test/auth/me");
  });
  it("opens sign-in, validates email, requests code, and displays six code boxes", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const el = mount();
    expect(el.textContent).toContain("Email не подтверждён");
    const open = [...el.querySelectorAll("button")].find((button) => button.textContent?.includes("Войти через email"));
    act(() => open?.click());
    const email = el.querySelector<HTMLInputElement>("#account-email")!;
    const submit = [...el.querySelectorAll<HTMLButtonElement>(".email-auth-modal button")].find((button) => button.textContent?.includes("Отправить код"))!;
    expect(submit.disabled).toBe(true);
    act(() => setInput(email, "player@example.com"));
    expect(submit.disabled).toBe(false);
    await act(async () => { submit.click(); await Promise.resolve(); });
    expect(fetchMock).toHaveBeenCalledWith("/auth/request-code", expect.objectContaining({ method: "POST" }));
    expect(el.querySelectorAll(".email-code-fields input")).toHaveLength(6);
    expect([...el.querySelectorAll<HTMLButtonElement>(".email-auth-modal button")].some((button) => button.textContent === "Подтвердить" && button.disabled)).toBe(true);
  });

  it("accepts a six-digit code, saves the session, and shows the verified account", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input) === "/auth/request-code") return new Response(JSON.stringify({ ok: true }), { status: 200 });
      return new Response(JSON.stringify({
        ok: true, userId: "user-1", email: "player@example.com", rating: 1000,
        gamesPlayed: 0, createdAt: Date.now() - 8 * 24 * 60 * 60 * 1000,
        lastEmailChange: null, armies: [], sessionId: "session-1234567890123456",
      }), { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);
    const el = mount();
    act(() => [...el.querySelectorAll("button")].find((button) => button.textContent?.includes("Войти через email"))?.click());
    const email = el.querySelector<HTMLInputElement>("#account-email")!;
    act(() => setInput(email, "player@example.com"));
    await act(async () => { [...el.querySelectorAll<HTMLButtonElement>(".email-auth-modal button")].find((button) => button.textContent?.includes("Отправить код"))?.click(); await Promise.resolve(); });
    const codeInputs = [...el.querySelectorAll<HTMLInputElement>(".email-code-fields input")];
    for (let index = 0; index < 6; index++) act(() => setInput(codeInputs[index]!, String(index + 1)));
    const verify = [...el.querySelectorAll<HTMLButtonElement>(".email-auth-modal button")].find((button) => button.textContent === "Подтвердить")!;
    expect(verify.disabled).toBe(false);
    await act(async () => { verify.click(); await Promise.resolve(); });
    expect(window.localStorage.getItem(AUTH_SESSION_KEY)).toBe("session-1234567890123456");
    expect(el.textContent).toContain("player@example.com");
    expect(el.textContent).toContain("Email подтверждён");
  });
});
