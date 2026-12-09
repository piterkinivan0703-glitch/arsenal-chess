// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Profile, { PROFILE_TIMEOUT_MS, readLocalProfile } from "./Profile";
import type { ArenaClientLike } from "./ratedTypes";
import type { ConnStatus, ServerMessage } from "./network";
import { createPreset, savePresets, getStandardArmy } from "./armyPresetsStore";
import { NICKNAME_KEY, TITLE_KEY } from "./storage";
import { setLanguage } from "./i18n";

/**
 * Регрессия «вечного спиннера» в профиле: загрузка обязана завершаться
 * при любом исходе — ответ, ошибка сервера, закрытый сокет, таймаут.
 */

type Handler = (msg: ServerMessage) => void;
type StatusHandler = (status: ConnStatus) => void;

/**
 * Тестовый клиент: запросы профиля «повисают» (никто не отвечает), статус
 * можно двигать вручную. Повторяет поведение настоящего ArsenalClient,
 * когда WebSocket не открывается: requestProfile уходит в никуда.
 */
function fakeClient(initial: ConnStatus = "connecting", failure: "offline" | "rejected" | "unreachable" | null = null) {
  const handlers = new Set<Handler>();
  const statusHandlers = new Set<StatusHandler>();
  let status: ConnStatus = initial;
  const calls = { connect: 0, requestProfile: 0, requestLeaderboard: 0 };
  const client: ArenaClientLike = {
    connect: () => {
      calls.connect += 1;
    },
    close: () => undefined,
    getStatus: () => status,
    getFailure: () => failure,
    onStatus: (handler: StatusHandler) => {
      statusHandlers.add(handler);
      return () => statusHandlers.delete(handler);
    },
    onMessage: (handler: Handler) => {
      handlers.add(handler);
      return () => handlers.delete(handler);
    },
    queueCancel: () => undefined,
    ratedQueueJoin: () => undefined,
    requestProfile: () => {
      calls.requestProfile += 1;
    },
    requestLeaderboard: () => {
      calls.requestLeaderboard += 1;
    },
    requestRatingHistory: () => undefined,
  };
  const emit = (msg: ServerMessage): void => {
    handlers.forEach((handler) => handler(msg));
  };
  const setStatus = (next: ConnStatus): void => {
    status = next;
    statusHandlers.forEach((handler) => handler(next));
  };
  return { client, emit, setStatus, calls };
}

/** Валидный ответ сервера. */
function profileMsg(playerId = "p_test", nickname = "Серверный Ник") {
  return {
    type: "profile",
    playerId,
    nickname,
    rating: 1620,
    ratingDeviation: 120,
    volatility: 0.06,
    ratedGamesCount: 12,
    league: "silver",
    calibrationProgress: 1,
    winrate: 0.58,
    games: 12,
    ratingHistory: [[1, 1500], [2, 1620]],
    history: [],
    season: { id: "s1", name: "Сезон 1", endDate: "2026-12-31" },
    lastSeasonReward: null,
  } as unknown as ServerMessage;
}

let root: Root | null = null;
let host: HTMLElement | null = null;

function mount(props: Partial<Parameters<typeof Profile>[0]> = {}): HTMLElement {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => {
    root!.render(
      createElement(Profile, {
        client: fakeClient().client,
        playerId: "p_test",
        onExit: () => undefined,
        onLeaderboard: () => undefined,
        onToast: () => undefined,
        ...props,
      } as never),
    );
  });
  return host;
}

const q = (el: ParentNode, id: string): HTMLElement | null =>
  el.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const text = (el: ParentNode): string => el.textContent ?? "";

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
});

describe("Profile: загрузка не может зависнуть", () => {
  it("успешный ответ: спиннер гаснет, показывается профиль", () => {
    const fake = fakeClient("open");
    const el = mount({ client: fake.client });
    expect(q(el, "profile-loading")).not.toBeNull();
    act(() => fake.emit(profileMsg()));
    expect(q(el, "profile-loading")).toBeNull();
    expect(q(el, "profile-error")).toBeNull();
    expect(text(el)).toContain("Серверный Ник");
    expect(text(el)).toContain("1620");
  });

  it("ошибка сервера (msg.type=error): загрузка закрывается, есть «Повторить»", () => {
    const fake = fakeClient("open");
    const el = mount({ client: fake.client });
    act(() => fake.emit({ type: "error", message: "Профиль не найден" } as ServerMessage));
    expect(q(el, "profile-loading")).toBeNull();
    expect(q(el, "profile-error")).not.toBeNull();
    expect(text(el)).toContain("Не удалось загрузить профиль");
    // Причина берётся из сообщения сервера.
    expect(q(el, "profile-error-reason")!.textContent).toContain("Профиль не найден");
    expect(q(el, "profile-retry")).not.toBeNull();
    expect(q(el, "profile-error-menu")).not.toBeNull();
  });

  it("сокет закрыт: сразу ошибка сети, без ожидания таймаута", () => {
    const fake = fakeClient("connecting");
    const el = mount({ client: fake.client });
    expect(q(el, "profile-loading")).not.toBeNull();
    act(() => fake.setStatus("closed"));
    expect(q(el, "profile-loading")).toBeNull();
    expect(q(el, "profile-error")).not.toBeNull();
    expect(q(el, "profile-error-reason")!.textContent).toContain("Нет связи с сервером");
  });

  it("сервер отверг соединение (403/CORS): в ошибке понятная причина", () => {
    const fake = fakeClient("connecting", "rejected");
    const el = mount({ client: fake.client });
    act(() => fake.setStatus("closed"));
    expect(q(el, "profile-loading")).toBeNull();
    expect(q(el, "profile-error")).not.toBeNull();
    expect(q(el, "profile-error-reason")!.textContent).toContain("Сервер отклонил подключение");
    expect(q(el, "profile-error-reason")!.textContent).toContain("ALLOWED_ORIGINS");
  });

  it("устройство офлайн: в ошибке «нет интернета»", () => {
    const fake = fakeClient("connecting", "offline");
    const el = mount({ client: fake.client });
    act(() => fake.setStatus("closed"));
    expect(q(el, "profile-error-reason")!.textContent).toContain("Нет подключения к интернету");
  });

  it("сеть отвалилась (reconnecting): ошибка сразу, без вечного спиннера", () => {
    // Реальный ArsenalClient при обрыве уходит в `reconnecting` и ретраится,
    // а не в `closed`. Именно этот путь и давал бесконечный спиннер.
    const fake = fakeClient("connecting");
    const el = mount({ client: fake.client });
    expect(q(el, "profile-loading")).not.toBeNull();
    act(() => fake.setStatus("reconnecting"));
    expect(q(el, "profile-loading")).toBeNull();
    expect(q(el, "profile-error")).not.toBeNull();
    expect(q(el, "profile-retry")).not.toBeNull();
    // Сеть вернулась и профиль пришёл — ошибка снимается.
    act(() => fake.setStatus("open"));
    act(() => fake.emit(profileMsg()));
    expect(q(el, "profile-error")).toBeNull();
    expect(text(el)).toContain("Серверный Ник");
  });

  it("сеть то пропадает, то возвращается — спиннер не залипает", () => {
    const fake = fakeClient("connecting");
    const el = mount({ client: fake.client });
    act(() => fake.setStatus("open"));
    act(() => fake.setStatus("reconnecting"));
    expect(q(el, "profile-loading")).toBeNull();
    act(() => fake.setStatus("open"));
    act(() => fake.setStatus("reconnecting"));
    expect(q(el, "profile-loading")).toBeNull();
    expect(q(el, "profile-error")).not.toBeNull();
  });

  it("таймаут: через PROFILE_TIMEOUT_MS спиннер гаснет и показывается ошибка", () => {
    vi.useFakeTimers();
    try {
      const fake = fakeClient("connecting");
      const el = mount({ client: fake.client });
      expect(q(el, "profile-loading")).not.toBeNull();
      // Ничего не приходит — по истечении таймаута загрузка обязана закрыться.
      act(() => {
        vi.advanceTimersByTime(PROFILE_TIMEOUT_MS + 10);
      });
      expect(q(el, "profile-loading")).toBeNull();
      expect(q(el, "profile-error")).not.toBeNull();
      expect(q(el, "profile-error-reason")!.textContent).toContain("Сервер не ответил");
      expect(q(el, "profile-retry")).not.toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("таймаут: ответ, пришедший с опозданием, всё равно показывается", () => {
    vi.useFakeTimers();
    try {
      const fake = fakeClient("open");
      const el = mount({ client: fake.client });
      act(() => {
        vi.advanceTimersByTime(PROFILE_TIMEOUT_MS + 10);
      });
      expect(q(el, "profile-error")).not.toBeNull();
      // Поздний профиль применяется и убирает ошибку.
      act(() => fake.emit(profileMsg()));
      expect(q(el, "profile-error")).toBeNull();
      expect(text(el)).toContain("Серверный Ник");
    } finally {
      vi.useRealTimers();
    }
  });

  it("битый ответ (нет ника): ошибка «некорректные данные», а не падение", () => {
    const fake = fakeClient("open");
    const el = mount({ client: fake.client });
    act(() => fake.emit({ type: "profile", playerId: "p_test" } as unknown as ServerMessage));
    expect(q(el, "profile-loading")).toBeNull();
    expect(q(el, "profile-error")).not.toBeNull();
    expect(q(el, "profile-error-reason")!.textContent).toContain("некорректные данные");
  });

  it("ответ для другого игрока не закрывает загрузку", () => {
    const fake = fakeClient("open");
    const el = mount({ client: fake.client });
    act(() => fake.emit(profileMsg("p_other", "Чужой")));
    expect(q(el, "profile-loading")).not.toBeNull();
    expect(text(el)).not.toContain("Чужой");
  });

  it("«Повторить» заново запускает загрузку и запрос", () => {
    const fake = fakeClient("open");
    const el = mount({ client: fake.client });
    act(() => fake.emit({ type: "error", message: "Сбой" } as ServerMessage));
    const before = fake.calls.requestProfile;
    expect(q(el, "profile-loading")).toBeNull();
    act(() => q(el, "profile-retry")!.click());
    // Снова спиннер и новый запрос на сервер.
    expect(q(el, "profile-loading")).not.toBeNull();
    expect(fake.calls.requestProfile).toBe(before + 1);
    // И повторный успех снова показывает профиль.
    act(() => fake.emit(profileMsg()));
    expect(q(el, "profile-loading")).toBeNull();
    expect(text(el)).toContain("Серверный Ник");
  });

  it("без id игрока: сразу офлайн-состояние, без запроса и спиннера", () => {
    const fake = fakeClient("open");
    const el = mount({ client: fake.client, playerId: "" });
    expect(q(el, "profile-loading")).toBeNull();
    expect(q(el, "profile-offline")).not.toBeNull();
    expect(text(el)).toContain("Офлайн-профиль");
    expect(fake.calls.requestProfile).toBe(0);
  });
});

describe("Profile: локальные данные при ошибке сети", () => {
  it("показывает ник, титул и армии из localStorage — экран не пустой", () => {
    window.localStorage.setItem(NICKNAME_KEY, "Локальный Ник");
    window.localStorage.setItem(TITLE_KEY, "Тактик");
    const army = createPreset("Моя стража", getStandardArmy().pieces, {
      weightLimit: 50,
      stats: { wins: 3, losses: 1 },
    });
    savePresets([army]);

    const fake = fakeClient("connecting");
    const el = mount({ client: fake.client, localNickname: "Локальный Ник", localTitle: "Тактик" });
    act(() => fake.setStatus("closed"));

    expect(q(el, "profile-loading")).toBeNull();
    expect(q(el, "profile-local")).not.toBeNull();
    expect(q(el, "profile-local-nickname")!.textContent).toContain("Локальный Ник");
    expect(q(el, "profile-local-title")!.textContent).toContain("Тактик");
    // Локальный счёт по армиям: 3 победы, 1 поражение.
    expect(q(el, "profile-local-record")!.textContent).toContain("Побед 3");
    expect(q(el, "profile-local-record")!.textContent).toContain("Поражений 1");
    expect(q(el, "profile-local-armies")!.textContent).toContain("Моя стража");
    expect(q(el, "profile-local-armies-count")!.textContent).toContain("из 15");
    // Заголовок тоже показывает локальный ник, а не «Загрузка…».
    expect(q(el, "profile-heading-name")!.textContent).toContain("Локальный Ник");
  });

  it("readLocalProfile: пустое хранилище не падает и даёт безопасные значения", () => {
    const summary = readLocalProfile();
    // Ник по умолчанию и пустой счёт. `loadPresets` засевает стандартную
    // армию при пустом хранилище — это ожидаемо (0 побед/поражений).
    expect(summary.nickname).toBe("Игрок");
    expect(summary.armies.every((army) => army.wins === 0 && army.losses === 0)).toBe(true);
    expect(summary.wins).toBe(0);
    expect(summary.losses).toBe(0);
    expect(summary.maxArmies).toBe(15);
  });

  it("при таймауте локальные данные тоже видны", () => {
    vi.useFakeTimers();
    try {
      window.localStorage.setItem(NICKNAME_KEY, "Ник Из Кэша");
      const fake = fakeClient("connecting");
      const el = mount({ client: fake.client });
      act(() => {
        vi.advanceTimersByTime(PROFILE_TIMEOUT_MS + 10);
      });
      expect(q(el, "profile-local")).not.toBeNull();
      expect(q(el, "profile-local-nickname")!.textContent).toContain("Ник Из Кэша");
    } finally {
      vi.useRealTimers();
    }
  });

  it("успешная загрузка не дублирует локальный блок", () => {
    const fake = fakeClient("open");
    const el = mount({ client: fake.client });
    act(() => fake.emit(profileMsg()));
    expect(q(el, "profile-local")).toBeNull();
    expect(q(el, "profile-offline")).toBeNull();
    expect(q(el, "profile-error")).toBeNull();
  });
});
