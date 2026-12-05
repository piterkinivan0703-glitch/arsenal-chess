import { describe, expect, it } from "vitest";
import { enumerateLegalTurns } from "@arsenal/rules-engine";
import { applyTurn, createGame, serialize } from "@arsenal/rules-engine";
import type { Turn } from "@arsenal/rules-engine";
import { appReducer, initialAppState } from "./App";
import { buildChartPoints } from "./Profile";
import { buildReplayStates, parseReplay, reasonLabel } from "./ReplayViewer";
import { formatDaysLeft } from "./SeasonBanner";
import { makePreset } from "./data";

/**
 * Этап 5 в приложении: экраны рейтинга в редьюсере, SVG-график (без DOM),
 * разбор реплея ({turns, finalState}) и подписи баннера сезона.
 */

describe("App: экраны рейтинга", () => {
  it("кнопка «Рейтинг» переключает на rated", () => {
    const state = appReducer(initialAppState, { type: "screen", value: "rated" });
    expect(state.screen).toBe("rated");
    expect(state.online).toBeNull();
  });

  it("вход в рейтинговую партию: onlineStart с mode=rated", () => {
    const state = appReducer(initialAppState, {
      type: "onlineStart",
      meta: {
        roomId: "123456",
        code: "123456",
        token: "token",
        color: "white",
        players: { white: null, black: null },
        timeControl: { baseSec: 300, incSec: 3 },
        limit: 36,
        mode: "rated",
      },
    });
    expect(state.screen).toBe("online");
    expect(state.mode).toBe("online");
    expect(state.online?.mode).toBe("rated");
    expect(state.online?.limit).toBe(36);
  });

  it("сводка рейтинга и сезон сохраняются в состоянии", () => {
    let state = appReducer(initialAppState, {
      type: "ratingSummary",
      value: { rating: 1520.4, ratedGamesCount: 12, league: "gold" },
    });
    expect(state.ratingSummary?.league).toBe("gold");
    state = appReducer(state, {
      type: "season",
      value: { name: "Сезон 1: Весна 2026", endDate: "2026-06-01T00:00:00Z", rating: 1520.4, ratedGamesCount: 12, league: "gold" },
    });
    expect(state.season?.name).toContain("Сезон 1");
  });

  it("профиль из лидерборда открывает чужой профиль, выход — в меню", () => {
    let state = appReducer(initialAppState, { type: "viewProfile", value: "other-player" });
    expect(state.screen).toBe("profile");
    expect(state.viewedProfileId).toBe("other-player");
    state = appReducer(state, { type: "screen", value: "menu" });
    expect(state.screen).toBe("menu");
  });

  it("выход из рейтинговой партии возвращает в меню (online → menu)", () => {
    let state = appReducer(initialAppState, {
      type: "onlineStart",
      meta: {
        roomId: "123456",
        code: "123456",
        token: "token",
        color: "black",
        players: { white: null, black: null },
        timeControl: { baseSec: 300, incSec: 3 },
        limit: 36,
        mode: "rated",
      },
    });
    state = appReducer(state, { type: "exit" });
    expect(state.screen).toBe("menu");
    expect(state.game).toBeNull();
  });
});

describe("SVG-график рейтинга", () => {
  it("точки строятся по возрастанию x и в границах viewBox", () => {
    const chart = buildChartPoints([
      [1, 1500],
      [2, 1520],
      [3, 1510],
      [4, 1560],
    ]);
    expect(chart.points.split(" ")).toHaveLength(4);
    expect(chart.min).toBe(1500);
    expect(chart.max).toBe(1560);
    for (const c of chart.coords) {
      expect(c.x).toBeGreaterThanOrEqual(14);
      expect(c.x).toBeLessThanOrEqual(640 - 14);
      expect(c.y).toBeGreaterThanOrEqual(14);
      expect(c.y).toBeLessThanOrEqual(180 - 14);
    }
    expect(chart.coords[0]!.x).toBeLessThan(chart.coords[3]!.x);
  });

  it("максимум выше минимума по оси Y (y меньше)", () => {
    const chart = buildChartPoints([
      [1, 1400],
      [2, 1800],
    ]);
    expect(chart.coords[1]!.y).toBeLessThan(chart.coords[0]!.y);
  });

  it("одна точка не делит на ноль", () => {
    const chart = buildChartPoints([[1, 1500]]);
    expect(chart.coords).toHaveLength(1);
    expect(Number.isFinite(chart.coords[0]!.x)).toBe(true);
    expect(Number.isFinite(chart.coords[0]!.y)).toBe(true);
  });

  it("пустая история безопасна", () => {
    const chart = buildChartPoints([]);
    expect(chart.points).toBe("");
    expect(chart.min).toBe(1500);
  });

  it("равные рейтинги не дают NaN", () => {
    const chart = buildChartPoints([
      [1, 1500],
      [2, 1500],
    ]);
    expect(chart.points).not.toContain("NaN");
  });
});

describe("Реплей: разбор и воспроизведение", () => {
  it("parseReplay принимает {turns, finalState} и строку JSON", () => {
    const dump = { turns: [{ casts: [], move: { pieceId: "w1", to: "e3" } }], finalState: null };
    const parsed = parseReplay(dump);
    expect(parsed.turns).toHaveLength(1);
    expect(parseReplay(JSON.stringify(dump)).turns).toHaveLength(1);
    expect(parseReplay(null).turns).toHaveLength(0);
    expect(parseReplay("{битый").turns).toHaveLength(0);
    expect(parseReplay({ turns: "не массив" }).turns).toHaveLength(0);
  });

  it("реплей настоящей партии детерминированно воспроизводится движком", () => {
    // Партия из пресетов «Классика», 3 полухода — как её записал бы сервер.
    const armies = { white: makePreset("Классика", "white"), black: makePreset("Классика", "black") };
    let state = createGame(armies, { weightLimit: 36 });
    const turns: Turn[] = [];
    for (let i = 0; i < 3; i++) {
      const turn = enumerateLegalTurns(state, 1)[0];
      if (!turn) break;
      const result = applyTurn(state, turn);
      if (!result.ok) break;
      turns.push({ casts: turn.casts, move: turn.move });
      state = result.state;
    }
    expect(turns.length).toBe(3);
    const dump = { turns, finalState: serialize(state), catalogVersion: state.catalogVersion };
    const replay = parseReplay(dump);
    expect(replay.turns).toHaveLength(3);
    expect(replay.finalState).toBeTruthy();
    // Повторный прогон даёт ту же финальную позицию — реплей детерминирован.
    let replayState = createGame(armies, { weightLimit: 36 });
    for (const turn of replay.turns) {
      const result = applyTurn(replayState, turn);
      expect(result.ok).toBe(true);
      if (result.ok) replayState = result.state;
    }
    expect(serialize(replayState)).toBe(replay.finalState);
  });

  it("buildReplayStates пересобирает каждую позицию по ходам", () => {
    // Собираем настоящую партию и «дамп» в формате сервера: initialState + turns.
    const armies = { white: makePreset("Классика", "white"), black: makePreset("Классика", "black") };
    const start = createGame(armies, { weightLimit: 36 });
    const turns: Turn[] = [];
    let state = start;
    for (let i = 0; i < 4; i++) {
      const turn = enumerateLegalTurns(state, 1)[0];
      if (!turn) break;
      const result = applyTurn(state, turn);
      if (!result.ok) break;
      turns.push({ casts: turn.casts, move: turn.move });
      state = result.state;
    }
    const replay = parseReplay({ turns, initialState: serialize(start), finalState: serialize(state) });
    expect(replay.initialState).toBeTruthy();
    const states = buildReplayStates(replay);
    expect(states).toHaveLength(turns.length + 1);
    expect(serialize(states[0]!)).toBe(serialize(start));
    expect(serialize(states[states.length - 1]!)).toBe(serialize(state));
    for (let i = 1; i < states.length; i++) {
      expect(states[i]!.turn).not.toBe(undefined);
    }
  });

  it("buildReplayStates без стартовой позиции отдаёт финальную (старые записи)", () => {
    const armies = { white: makePreset("Классика", "white"), black: makePreset("Классика", "black") };
    const start = createGame(armies, { weightLimit: 36 });
    const states = buildReplayStates(parseReplay({ turns: [], finalState: serialize(start) }));
    expect(states).toHaveLength(1);
    expect(serialize(states[0]!)).toBe(serialize(start));
    expect(buildReplayStates(parseReplay({ turns: [] }))).toHaveLength(0);
  });

  it("битый ход в середине реплея не роняет вьюер", () => {
    const armies = { white: makePreset("Классика", "white"), black: makePreset("Классика", "black") };
    const start = createGame(armies, { weightLimit: 36 });
    const states = buildReplayStates(
      parseReplay({
        turns: [{ casts: [], move: { pieceId: "не-существует", to: "e4" } }],
        initialState: serialize(start),
      }),
    );
    expect(states).toHaveLength(1);
  });

  it("reasonLabel переводит причины завершения", () => {
    expect(reasonLabel("resignation")).toBe("Сдача");
    expect(reasonLabel("checkmate")).toBe("Мат");
    expect(reasonLabel("disconnect")).toBe("Отключение");
    expect(reasonLabel("something-new")).toBe("something-new");
    expect(reasonLabel(null)).toBe("—");
  });
});

describe("Баннер сезона", () => {
  it("formatDaysLeft: дни, часы, «завершён»", () => {
    const now = Date.UTC(2026, 0, 1, 0, 0, 0);
    expect(formatDaysLeft(new Date(now + 12 * 86_400_000).toISOString(), now)).toBe("12 дней");
    expect(formatDaysLeft(new Date(now + 2 * 86_400_000).toISOString(), now)).toBe("2 дня");
    expect(formatDaysLeft(new Date(now + 1 * 86_400_000).toISOString(), now)).toBe("1 день");
    expect(formatDaysLeft(new Date(now + 3 * 3_600_000).toISOString(), now)).toBe("3 часа");
    expect(formatDaysLeft(new Date(now - 1000).toISOString(), now)).toBe("завершён");
    expect(formatDaysLeft("не дата", now)).toBe("—");
  });
});
