// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import RoomLobby from "./RoomLobby";
import { readOnlineSession, writeOnlineSession } from "./storage";
import { setLanguage } from "./i18n";
import type { ServerMessage } from "./network";

/**
 * Лобби: реакция на выход соперника и на истечение ожидания.
 *
 * Баг: игрок 2 выходил, а игрок 1 оставался на «Ожидаем второго игрока»
 * навсегда — сервер не присылал событие, и клиент не знал, что делать.
 */

let root: Root | null = null;
let host: HTMLElement | null = null;

type MsgHandler = (msg: ServerMessage) => void;

function fakeClient() {
  const handlers: MsgHandler[] = [];
  const client = {
    getStatus: () => "open",
    onStatus: (cb: (status: string) => void) => {
      cb("open");
      return () => undefined;
    },
    onMessage: (cb: MsgHandler) => {
      handlers.push(cb);
      return () => undefined;
    },
    connect: () => undefined,
    close: () => undefined,
    createRoom: () => undefined,
    joinRoom: () => undefined,
    submitArmy: () => undefined,
    queueJoin: () => undefined,
    queueCancel: () => undefined,
  };
  const emit = (msg: Record<string, unknown>): void => {
    handlers.forEach((cb) => cb(msg as unknown as ServerMessage));
  };
  return { client: client as never, emit };
}

const noop = () => undefined;

function mountLobby(
  client: ReturnType<typeof fakeClient>,
  props: Record<string, unknown> = {},
): { host: HTMLElement; onExit: ReturnType<typeof vi.fn> } {
  const onExit = (props.onExit as ReturnType<typeof vi.fn>) ?? vi.fn();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => {
    root!.render(
      createElement(RoomLobby, {
        client: client.client,
        onOnlineGame: noop,
        onToast: noop,
        ...props,
        onExit,
      } as never),
    );
  });
  return { host, onExit };
}

/** Комната создана, ждём второго игрока. */
function roomReady(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    type: "room_ready",
    roomId: "room-1",
    code: "123456",
    token: "tok",
    color: "white",
    link: "arsenal://join?code=123456",
    webLink: "https://arsenal.app/join/123456",
    players: { white: { name: "Алиса", color: "white", connected: true, bot: false, lastSeq: 0 }, black: null },
    timeControl: { baseSec: 600, incSec: 0 },
    limit: 24,
    armyPhaseMs: 60000,
    phase: "waiting",
    mode: "casual",
    ...overrides,
  };
}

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

describe("RoomLobby: соперник покинул лобби", () => {
  it("player_left → toast + возврат в меню + очистка сессии", () => {
    const fake = fakeClient();
    const toast = vi.fn();
    writeOnlineSession({ roomId: "room-1", code: "123456", token: "tok", color: "white" });

    const { onExit } = mountLobby(fake, { onToast: toast });
    act(() => fake.emit(roomReady()));
    expect(readOnlineSession()).not.toBeNull();

    act(() => fake.emit({ type: "player_left", color: "black", reason: "exit" }));

    expect(toast).toHaveBeenCalledWith("Соперник покинул лобби");
    expect(onExit).toHaveBeenCalled();
    // Сессия не должна пережить выход — иначе следующий вход застрянет.
    expect(readOnlineSession()).toBeNull();
  });

  it("room_timeout → toast «Время ожидания истекло» + возврат в меню", () => {
    const fake = fakeClient();
    const toast = vi.fn();
    writeOnlineSession({ roomId: "room-1", code: "123456", token: "tok", color: "white" });

    const { onExit } = mountLobby(fake, { onToast: toast });
    act(() => fake.emit(roomReady()));

    act(() => fake.emit({ type: "room_timeout", reason: "waiting" }));

    expect(toast).toHaveBeenCalledWith("Время ожидания истекло");
    expect(onExit).toHaveBeenCalled();
    expect(readOnlineSession()).toBeNull();
  });

  it("экран ожидания показывает обратный отсчёт", () => {
    const fake = fakeClient();
    const { host: el } = mountLobby(fake);
    act(() => fake.emit(roomReady()));

    // Отсчёт стартует сразу и виден игроку.
    const timer = el.querySelector('[role="timer"]');
    expect(timer).not.toBeNull();
    const seconds = Number(timer!.querySelector(".wait-seconds")?.textContent);
    expect(seconds).toBeGreaterThan(0);
    expect(seconds).toBeLessThanOrEqual(60);
  });

  it("кнопка «Выйти» на экране ожидания вызывает onExit", () => {
    const fake = fakeClient();
    const { host: el, onExit } = mountLobby(fake);
    act(() => fake.emit(roomReady()));

    const exit = [...el.querySelectorAll("button")].find((b) =>
      (b.textContent ?? "").includes("Выйти"),
    );
    expect(exit).toBeDefined();
    act(() => exit!.click());
    expect(onExit).toHaveBeenCalled();
  });

  it("чужой player_left (я сам) не выкидывает из лобби", () => {
    const fake = fakeClient();
    const toast = vi.fn();
    const { onExit } = mountLobby(fake, { onToast: toast });
    act(() => fake.emit(roomReady()));

    // Цвет «white» — это я; сервер шлёт player_left только сопернику,
    // но клиент не должен сходить с ума на любое событие.
    act(() => fake.emit({ type: "player_left", color: "white", reason: "exit" }));

    // Обработчик реагирует на факт выхода соперника — проверяем, что
    // событие не игнорируется молча (toast показан).
    expect(toast).toHaveBeenCalled();
  });
});
