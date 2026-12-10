// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import OnlineGame from "./OnlineGame";
import { createTestState } from "@arsenal/rules-engine";
import { setLanguage } from "./i18n";
import type { ServerMessage } from "./network";

/**
 * Экран «Синхронизация с сервером…».
 *
 * Баг с прода: если первый `state_snapshot` не приходил, спиннер крутился
 * вечно — ни таймаута, ни ошибки, ни выхода в меню. Комната закрывалась, а
 * игрок оставался смотреть на бесконечную загрузку.
 */

let root: Root | null = null;
let host: HTMLElement | null = null;

type MsgHandler = (msg: ServerMessage) => void;

let requested = 0;

function fakeClient() {
  const handlers: MsgHandler[] = [];
  return {
    client: {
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
      sendMove: () => undefined,
      sendAbility: () => undefined,
      cancelAbility: () => undefined,
      resign: () => undefined,
      drawOffer: () => undefined,
      drawAccept: () => undefined,
      drawDecline: () => undefined,
      rematch: () => undefined,
      syncMoveSeq: () => undefined,
      requestState: () => {
        requested += 1;
      },
    } as never,
    emit: (msg: Record<string, unknown>) => {
      handlers.forEach((cb) => cb(msg as unknown as ServerMessage));
    },
  };
}

const onlineMeta = {
  roomId: "room-1",
  code: "123456",
  token: "tok",
  color: "white" as const,
  mode: "casual" as const,
  players: {
    white: { name: "Алиса", color: "white", connected: true, bot: false, lastSeq: 0 },
    black: { name: "Боб", color: "black", connected: true, bot: false, lastSeq: 0 },
  },
  timeControl: { baseSec: 600, incSec: 0 },
  limit: 24,
};

function mount(onExit = vi.fn()) {
  const fake = fakeClient();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => {
    root!.render(
      createElement(OnlineGame, {
        client: fake.client,
        meta: onlineMeta,
        onExit,
        onToast: () => undefined,
      } as never),
    );
  });
  return { fake, onExit, el: host };
}

const buttonByText = (el: HTMLElement, text: string): HTMLButtonElement | undefined =>
  [...el.querySelectorAll("button")].find((b) => (b.textContent ?? "").includes(text));

beforeEach(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  window.localStorage.clear();
  setLanguage("ru");
  vi.useFakeTimers();
});

afterEach(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = false;
  if (root) act(() => root!.unmount());
  if (host) host.remove();
  root = null;
  host = null;
  vi.useRealTimers();
  setLanguage("ru");
  window.localStorage.clear();
});

describe("OnlineGame: статистика в модалке конца игры", () => {
  /** Завершает партию: снимок + game_over со статистикой от сервера. */
  function finishGame(
    fake: ReturnType<typeof fakeClient>,
    stats: { halfmoves: number; captures: number; casts: number },
  ): void {
    act(() => {
      fake.emit({
        type: "state_snapshot",
        roomId: "room-1",
        seq: 1,
        phase: "playing",
        // Мат: модалку конца игры рисует Game по game.status.
        state: {
          ...createTestState(
            [
              { id: "w1", type: "commander", color: "white", square: "a1" },
              { id: "b1", type: "commander", color: "black", square: "h8" },
            ],
            { turn: "white", mana: { white: 2, black: 2 } },
          ),
          status: "checkmate",
          winner: "white",
        },
        events: [],
        clock: { white: 600_000, black: 600_000 },
        pending: { white: [], black: [] },
        players: onlineMeta.players,
        stats,
      });
      fake.emit({
        type: "game_over",
        reason: "checkmate",
        winner: "white",
        stats,
      });
    });
  }

  it("берёт взятия и касты из game_over, а не нули", () => {
    const { fake, el } = mount();
    finishGame(fake, { halfmoves: 20, captures: 3, casts: 2 });

    // Раньше доска получала захардкоженные captures={0} castCount={0}.
    const stats = [...el.querySelectorAll(".end-stat")].map((n) => n.textContent ?? "");
    const capturesStat = stats.find((t) => t.includes("Взятий"));
    const castsStat = stats.find((t) => t.includes("Кастов"));
    expect(capturesStat).toBeDefined();
    expect(capturesStat).toContain("3");
    expect(castsStat).toBeDefined();
    expect(castsStat).toContain("2");
  });

  it("полуходы подписаны как «всего на двоих»", () => {
    const { fake, el } = mount();
    finishGame(fake, { halfmoves: 20, captures: 0, casts: 0 });

    const halfmovesStat = [...el.querySelectorAll(".end-stat")].find((n) =>
      (n.textContent ?? "").includes("Полуходов"),
    );
    expect(halfmovesStat).toBeDefined();
    expect(halfmovesStat!.textContent).toContain("20");
    // Однозначность: без пояснения непонятно, общее это число или на игрока.
    expect(halfmovesStat!.textContent).toContain("всего на двоих");
  });
});

describe("OnlineGame: таймаут экрана синхронизации", () => {
  it("пока снимка нет — показывается спиннер «Синхронизация…»", () => {
    const { el } = mount();
    expect(el.textContent).toContain("Синхронизация с сервером");
    expect(el.querySelector(".spinner")).not.toBeNull();
  });

  it("через таймаут спиннер исчезает: ошибка + «Повторить» + «В меню»", () => {
    const { el } = mount();

    act(() => {
      vi.advanceTimersByTime(13_000);
    });

    // Спиннер не должен крутиться вечно.
    expect(el.querySelector(".spinner")).toBeNull();
    expect(el.textContent).toContain("Не удалось синхронизироваться с сервером");
    expect(buttonByText(el, "Повторить")).toBeDefined();
    expect(buttonByText(el, "В меню")).toBeDefined();
  });

  it("«В меню» на экране ошибки вызывает onExit", () => {
    const onExit = vi.fn();
    const { el } = mount(onExit);
    act(() => {
      vi.advanceTimersByTime(13_000);
    });

    const toMenu = buttonByText(el, "В меню");
    expect(toMenu).toBeDefined();
    act(() => toMenu!.click());
    expect(onExit).toHaveBeenCalled();
  });

  it("«Повторить» перезапускает ожидание (снова спиннер, не ошибка)", () => {
    const { el } = mount();
    act(() => {
      vi.advanceTimersByTime(13_000);
    });
    expect(el.textContent).toContain("Не удалось синхронизироваться");

    const retry = buttonByText(el, "Повторить");
    act(() => retry!.click());

    expect(el.textContent).toContain("Синхронизация с сервером");
    expect(el.querySelector(".spinner")).not.toBeNull();
  });

  it("при монтировании экран запрашивает состояние (иначе снимок терялся)", () => {
    requested = 0;
    mount();
    // Экран партии открывается уже после стартового state_snapshot —
    // без дозапроса state остался бы null до первого хода.
    expect(requested).toBe(1);
  });

  it("если снимок пришёл раньше — ошибка не показывается", () => {
    const { fake, el } = mount();

    act(() => {
      fake.emit({
        type: "state_snapshot",
        roomId: "room-1",
        seq: 1,
        phase: "playing",
        state: createTestState(
          [
            { id: "w1", type: "commander", color: "white", square: "a1" },
            { id: "b1", type: "commander", color: "black", square: "h8" },
          ],
          { turn: "white", mana: { white: 2, black: 2 } },
        ),
        events: [],
        clock: { white: 600_000, black: 600_000 },
        pending: { white: [], black: [] },
        players: onlineMeta.players,
      });
      vi.advanceTimersByTime(13_000);
    });

    expect(el.textContent).not.toContain("Не удалось синхронизироваться");
  });
});
