import { createElement } from "react";
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { ReactElement } from "react";
import { enumerateLegalTurns, applyTurn, createGame, serialize } from "@arsenal/rules-engine";
import type { Turn } from "@arsenal/rules-engine";
import RatedLobby from "./RatedLobby";
import Profile from "./Profile";
import Leaderboard from "./Leaderboard";
import { inviteWebLink } from "./RoomLobby";
import ReplayViewer from "./ReplayViewer";
import type { ArenaClientLike } from "./ratedTypes";
import { makePreset } from "./data";
import { isMeVisible, leaderboardRows } from "./Leaderboard";
import type { LeaderboardEntryView } from "./network";

/**
 * Дым-тесты экранов этапа 5: SSR-рендер без DOM ловит ошибки выполнения
 * (неопределённые поля, падения на пустых данных) до открытия браузера.
 * Эффекты в SSR не выполняются — проверяем стартовое состояние и вёрстку.
 */

function fakeClient(): ArenaClientLike {
  return {
    connect: () => undefined,
    close: () => undefined,
    getStatus: () => "closed",
    onStatus: () => () => undefined,
    onMessage: () => () => undefined,
    queueCancel: () => undefined,
    ratedQueueJoin: () => undefined,
    requestProfile: () => undefined,
    requestLeaderboard: () => undefined,
    requestRatingHistory: () => undefined,
  } as unknown as ArenaClientLike;
}

const noop = () => undefined;
const h = createElement;

function render(el: ReactElement): string {
  return renderToStaticMarkup(el);
}

const leaderRow = (
  rank: number,
  playerId: string,
  rating: number,
  league: string | null = "gold",
): LeaderboardEntryView => ({
  rank,
  playerId,
  nickname: `Игрок ${rank}`,
  rating,
  ratingDeviation: 120,
  league: league as LeaderboardEntryView["league"],
  ratedGamesCount: 30,
});

describe("лидерборд: строки и «строка вы»", () => {
  const top = [leaderRow(1, "p1", 2100, "master"), leaderRow(2, "p2", 1800, "diamond")];
  const data = {
    season: { id: "s1", name: "Сезон 1", endDate: "2026-06-01" },
    top,
    friends: [leaderRow(0, "p9", 1500, null)],
    me: leaderRow(0, "me", 1400, "gold"),
    meRank: 240,
  };

  it("вкладка «Сезон» — топ, «Друзья» — соперники", () => {
    expect(leaderboardRows(data, "season")).toHaveLength(2);
    expect(leaderboardRows(data, "friends")).toHaveLength(1);
    expect(leaderboardRows(null, "season")).toHaveLength(0);
  });

  it("вне топ-100 строка «вы» показывается залипающей", () => {
    expect(isMeVisible(data, leaderboardRows(data, "season"))).toBe(false);
    const visible = { ...data, top: [...top, data.me] };
    expect(isMeVisible(visible, leaderboardRows(visible, "season"))).toBe(true);
    expect(isMeVisible({ ...data, me: null }, [])).toBe(false);
  });
});

describe("Экраны рейтинга рендерятся без DOM", () => {
  it("RatedLobby: единая среда 5+3, окно поиска, калибровка", () => {
    const html = render(
      h(RatedLobby, {
        client: fakeClient() as never,
        playerId: "p_test",
        summary: { nickname: "Тест", rating: 1520, ratedGamesCount: 4, league: null },
        onExit: noop,
        onRatedGame: noop,
        onToast: noop,
      }),
    );
    expect(html).toContain("5 + 3");
    expect(html).toContain("±200");
    expect(html).toContain("Калибровка");
  });

  it("RatedLobby: без сводки (офлайн) показывает прочерки, а не падает", () => {
    const html = render(
      h(RatedLobby, {
        client: fakeClient() as never,
        playerId: "p_test",
        summary: null,
        onExit: noop,
        onRatedGame: noop,
        onToast: noop,
      }),
    );
    expect(html).toContain("—");
  });

  it("Profile и Leaderboard: скелет до загрузки данных", () => {
    const profile = render(
      h(Profile, {
        client: fakeClient() as never,
        playerId: "p_test",
        onExit: noop,
        onLeaderboard: noop,
        onToast: noop,
      }),
    );
    expect(profile).toContain("ПРОФИЛЬ");
    const board = render(
      h(Leaderboard, {
        client: fakeClient() as never,
        playerId: "p_test",
        onExit: noop,
        onProfile: noop,
        onToast: noop,
      }),
    );
    expect(board).toContain("ЛИДЕРБОРД");
    expect(board).toContain("Сезон");
  });

  it("ReplayViewer: 64 клетки, управление и панель событий", () => {
    const armies = {
      white: makePreset("Классика", "white"),
      black: makePreset("Классика", "black"),
    };
    const start = createGame(armies, { weightLimit: 36 });
    const turns: Turn[] = [];
    let state = start;
    for (let i = 0; i < 2; i++) {
      const turn = enumerateLegalTurns(state, 1)[0];
      if (!turn) break;
      const result = applyTurn(state, turn);
      if (!result.ok) break;
      turns.push({ casts: turn.casts, move: turn.move });
      state = result.state;
    }
    const html = render(
      h(ReplayViewer, {
        data: {
          turns,
          initialState: serialize(start),
          finalState: serialize(state),
          catalogVersion: state.catalogVersion,
        },
        title: "Смоук-партия",
        onExit: noop,
        onToast: noop,
      }),
    );
    expect(html.match(/class="square /g) ?? []).toHaveLength(64);
    expect(html).toContain("Смоук-партия");
    expect(html).toContain("Шаг 0");
    expect(html).toContain("Воспроизвести");
  });
});

describe("Лобби: ссылка-приглашение на задеплоенном сайте", () => {
  it("серверная ссылка (PUBLIC_URL) используется как есть", () => {
    expect(inviteWebLink("https://arsenal-chess.pages.dev/join/123456", "123456")).toBe(
      "https://arsenal-chess.pages.dev/join/123456",
    );
  });

  it("без PUBLIC_URL ссылка строится из адреса страницы (SSR-фолбэк)", () => {
    // В node/DOM-less окружении window нет — фолбэк на дефолтный проект.
    expect(inviteWebLink(null, "123456")).toMatch(/\/join\/123456$/);
  });
});
