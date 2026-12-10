// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearOnlineSession, readOnlineSession, writeOnlineSession } from "./storage";

/**
 * Баг «Вы уже находитесь в комнате».
 *
 * Сессия (`onlineSession` в localStorage) сохранялась при `room_ready`, но не
 * удалялась при выходе из комнаты. При следующем входе клиент находил сессию,
 * пытался реконнектиться к несуществующей комнате, а SessionDO держал
 * `binding` и отвечал ALREADY_IN_ROOM — создать новую комнату было нельзя.
 */

const SESSION = {
  roomId: "room-123",
  code: "123456",
  token: "token-abc",
  color: "white" as const,
};

beforeEach(() => {
  window.localStorage.clear();
});

afterEach(() => {
  window.localStorage.clear();
  vi.unstubAllGlobals();
});

describe("storage: сессия онлайн-комнаты", () => {
  it("сессия сохраняется и читается обратно", () => {
    writeOnlineSession(SESSION);
    expect(readOnlineSession()).toEqual(SESSION);
    expect(window.localStorage.getItem("onlineSession")).not.toBeNull();
  });

  it("clearOnlineSession удаляет ключ onlineSession", () => {
    writeOnlineSession(SESSION);
    clearOnlineSession();
    expect(readOnlineSession()).toBeNull();
    expect(window.localStorage.getItem("onlineSession")).toBeNull();
  });

  it("очистка идемпотентна: повторный вызов не бросает", () => {
    writeOnlineSession(SESSION);
    clearOnlineSession();
    expect(() => clearOnlineSession()).not.toThrow();
    expect(readOnlineSession()).toBeNull();
  });

  it("битый JSON в storage не ломает чтение (возвращается null)", () => {
    window.localStorage.setItem("onlineSession", "{не json");
    expect(readOnlineSession()).toBeNull();
  });

  it("сессия без обязательных полей отбрасывается", () => {
    window.localStorage.setItem("onlineSession", JSON.stringify({ roomId: "r" }));
    expect(readOnlineSession()).toBeNull();
  });

  it("невалидный цвет отбрасывается — нельзя восстановить неизвестную сторону", () => {
    window.localStorage.setItem(
      "onlineSession",
      JSON.stringify({ ...SESSION, color: "purple" }),
    );
    expect(readOnlineSession()).toBeNull();
  });
});

describe("storage: выход из комнаты очищает сессию", () => {
  it("leaveLobby закрывает клиент и удаляет сессию", async () => {
    const { leaveLobby } = await import("./RoomLobby");
    writeOnlineSession(SESSION);

    const closed = vi.fn();
    const client = { close: closed } as never;

    leaveLobby(client);

    expect(closed).toHaveBeenCalledTimes(1);
    expect(readOnlineSession()).toBeNull();
  });

  it("closeOnlineSession закрывает клиент и удаляет сессию", async () => {
    const { closeOnlineSession } = await import("./OnlineGame");
    writeOnlineSession(SESSION);

    const closed = vi.fn();
    const client = { close: closed } as never;

    closeOnlineSession(client);

    expect(closed).toHaveBeenCalledTimes(1);
    expect(readOnlineSession()).toBeNull();
  });
});
