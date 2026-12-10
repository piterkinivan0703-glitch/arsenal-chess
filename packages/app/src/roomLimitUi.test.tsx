// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import RoomLobby from "./RoomLobby";
import Builder from "./Builder";
import { makePreset } from "./data";
import { setLanguage } from "./i18n";
import type { ServerMessage } from "./network";

/**
 * Единый лимит веса в онлайн-лобби.
 *
 * Баг с прода: в комнате на 24 у второго игрока был активен переключатель
 * «Лимит режима 36», и его армия 36/36 проходила. Лимит обязан приходить из
 * комнаты и не меняться в фазе армии.
 */

let root: Root | null = null;
let host: HTMLElement | null = null;

type MsgHandler = (msg: ServerMessage) => void;

function fakeClient() {
  const handlers: MsgHandler[] = [];
  const submitted: Array<{ army: unknown; limit?: number }> = [];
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
    submitArmy: (army: unknown, limit?: number) => {
      submitted.push({ army, limit });
    },
    queueJoin: () => undefined,
    queueCancel: () => undefined,
  };
  const emit = (msg: Record<string, unknown>): void => {
    handlers.forEach((cb) => cb(msg as unknown as ServerMessage));
  };
  return { client: client as never, emit, submitted };
}

const noop = () => undefined;

function mountLobby(client: ReturnType<typeof fakeClient>): HTMLElement {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => {
    root!.render(
      createElement(RoomLobby, {
        client: client.client,
        onOnlineGame: noop,
        onToast: noop,
        onExit: noop,
        selectedPresetId: "standard",
      } as never),
    );
  });
  return host;
}

function roomReadyArmy(limit: number, color: "white" | "black" = "white"): Record<string, unknown> {
  return {
    type: "room_ready",
    roomId: "room-1",
    code: "123456",
    token: "tok",
    color,
    link: "arsenal://join?code=123456",
    webLink: "https://arsenal.app/join/123456",
    players: {
      white: { name: "Алиса", color: "white", connected: true, bot: false, lastSeq: 0 },
      black: { name: "Боб", color: "black", connected: true, bot: false, lastSeq: 0 },
    },
    timeControl: { baseSec: 600, incSec: 0 },
    limit,
    armyPhaseMs: 120000,
    phase: "army",
    mode: "casual",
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

const buttonByText = (el: HTMLElement, text: string): HTMLButtonElement | undefined =>
  [...el.querySelectorAll("button")].find((b) => (b.textContent ?? "").includes(text));

describe("RoomLobby: лимит комнаты в фазе армии", () => {
  it("переключателя 24/36/50 нет — вместо него бейдж лимита комнаты", () => {
    const fake = fakeClient();
    const el = mountLobby(fake);
    act(() => fake.emit(roomReadyArmy(24)));

    // Переключатель лимита в онлайне заблокирован — кнопок 24/36/50 нет.
    expect(el.querySelector(".limit-switch")).toBeNull();

    // Бейдж «Лимит комнаты» виден в панели фазы армии и в карточке армии.
    const pill = el.querySelector('[data-testid="army-room-limit"]');
    expect(pill).not.toBeNull();
    expect(pill?.textContent).toContain("Лимит комнаты");
    expect(pill?.textContent).toContain("24");

    const badge = el.querySelector('[data-testid="builder-room-limit"]');
    expect(badge).not.toBeNull();
    expect(badge?.textContent).toBe("24");
  });

  it("лимит берётся из комнаты, а не из локального выбора", () => {
    const fake = fakeClient();
    const el = mountLobby(fake);

    // Комната с лимитом 36, хотя локально в entry по умолчанию 24.
    act(() => fake.emit(roomReadyArmy(36, "black")));
    const badge = el.querySelector('[data-testid="builder-room-limit"]');
    expect(badge?.textContent).toBe("36");
    // Вес армии показывается относительно лимита КОМНАТЫ.
    const weight = el.querySelector('[data-testid="builder-weight"]');
    expect(weight?.textContent).toContain("36");
  });

  it("submitArmy не отправляет локальный лимит", () => {
    const fake = fakeClient();
    const el = mountLobby(fake);
    act(() => fake.emit(roomReadyArmy(24)));

    const submit = buttonByText(el, "Отправить армию");
    expect(submit).toBeDefined();
    act(() => submit!.click());

    expect(fake.submitted).toHaveLength(1);
    // Сервер сам знает лимит комнаты — клиент его не присылает.
    expect(fake.submitted[0]!.limit).toBeUndefined();
  });
});

describe("Builder: заблокированный лимит", () => {
  function mountBuilder(
    props: Record<string, unknown>,
  ): HTMLElement {
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    act(() => {
      root!.render(
        createElement(Builder, {
          armies: { white: makePreset("Классика", "white"), black: makePreset("Классика", "black") },
          limit: 24,
          side: "white",
          setSide: noop,
          setLimit: noop,
          setArmy: noop,
          start: noop,
          ...props,
        } as never),
      );
    });
    return host;
  }

  it("lockLimit: переключателя нет, есть бейдж «Лимит комнаты: N»", () => {
    const el = mountBuilder({ lockLimit: true });
    expect(el.querySelector(".limit-switch")).toBeNull();
    const badge = el.querySelector('[data-testid="builder-room-limit"]');
    expect(badge?.textContent).toBe("24");
    expect(el.textContent).toContain("Лимит комнаты");
  });

  it("без lockLimit (офлайн) переключатель 24/36/50 остаётся", () => {
    const el = mountBuilder({});
    const switchBox = el.querySelector(".limit-switch");
    expect(switchBox).not.toBeNull();
    const options = [...switchBox!.querySelectorAll("button")].map((b) => b.textContent);
    expect(options).toEqual(["24", "36", "50"]);
  });
});

describe("RoomLobby: submit заблокирован при невалидной армии", () => {
  it("пустая армия (нет командира) → кнопка disabled с подсказкой", () => {
    const fake = fakeClient();
    const el = mountLobby(fake);
    act(() => fake.emit(roomReadyArmy(24)));

    // Стандартная армия валидна — кнопка активна.
    const ok = buttonByText(el, "Отправить армию");
    expect(ok?.disabled).toBe(false);

    // «Очистить» в Builder оставляет армию без командира — это невалидно.
    const clear = buttonByText(el, "Очистить");
    expect(clear).toBeDefined();
    act(() => clear!.click());

    // Кнопка отправки заблокирована и показывает причину (текст ошибки
    // валидации вместо «Отправить армию»).
    const submit = el.querySelector<HTMLButtonElement>(".army-submit-bar .primary");
    expect(submit).not.toBeNull();
    expect(submit!.disabled).toBe(true);
    expect(submit!.textContent).not.toContain("Отправить армию");
    expect(submit!.textContent).toMatch(/минимум|юнитов|командир/i);
    // Клик по disabled-кнопке ничего не отправляет.
    act(() => submit!.click());
    expect(fake.submitted).toHaveLength(0);
  });

  it("валидная армия разблокирует кнопку обратно", () => {
    const fake = fakeClient();
    const el = mountLobby(fake);
    act(() => fake.emit(roomReadyArmy(24)));

    const clear = buttonByText(el, "Очистить");
    act(() => clear!.click());
    expect(el.querySelector<HTMLButtonElement>(".army-submit-bar .primary")!.disabled).toBe(true);

    // «Автозаполнение» возвращает валидную «Классику».
    const auto = buttonByText(el, "Автозаполнение");
    act(() => auto!.click());

    const submit = el.querySelector<HTMLButtonElement>(".army-submit-bar .primary");
    expect(submit!.disabled).toBe(false);
    expect(submit!.textContent).toContain("Отправить армию");
  });
});
