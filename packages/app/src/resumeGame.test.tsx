// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { appReducer, initialAppState } from "./App";
import { setLanguage } from "./i18n";

/**
 * Возврат в живую партию из главного меню.
 *
 * Баг с прода: после выхода в меню (или перезагрузки) сокет поднимался,
 * сервер присылал `reconnected` со снимком, но слушателя на уровне App не
 * было — экран оставался меню, вернуться было нельзя.
 */

let root: Root | null = null;
let host: HTMLElement | null = null;

beforeEach(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  window.localStorage.clear();
  setLanguage("ru");
});

afterEach(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = false;
  if (root) act(() => root!.unmount());
  if (host) host.remove();
  root = null;
  host = null;
  setLanguage("ru");
  window.localStorage.clear();
});

describe("редьюсер: exit не стирает онлайн-мету", () => {
  it("при выходе из онлайн-партии online-мета сохраняется", () => {
    const meta = {
      roomId: "room-1",
      code: "123456",
      token: "tok",
      color: "white" as const,
      players: {
        white: { name: "Алиса", color: "white" as const, connected: true, bot: false, lastSeq: 0 },
        black: { name: "Боб", color: "black" as const, connected: true, bot: false, lastSeq: 0 },
      },
      timeControl: { baseSec: 600, incSec: 0 },
      limit: 24,
      mode: "casual" as const,
    };

    const started = appReducer(initialAppState, { type: "onlineStart", meta });
    expect(started.screen).toBe("online");
    expect(started.online).not.toBeNull();

    const exited = appReducer(started, { type: "exit" });
    expect(exited.screen).toBe("menu");
    /*
     * ГЛАВНОЕ: мета жива. Раньше здесь было `online: null`, и экран после
     * возврата не знал, в какую партию возвращаться.
     */
    expect(exited.online).not.toBeNull();
    expect(exited.online?.roomId).toBe("room-1");
  });

  it("hotseat/bot: выход по-прежнему не трогает online (его и нет)", () => {
    const hotseat = appReducer(initialAppState, { type: "hotseatStart", weightLimit: 50 });
    const exited = appReducer(hotseat, { type: "exit" });
    expect(exited.online).toBeNull();
    expect(exited.screen).toBe("builder");
  });
});
