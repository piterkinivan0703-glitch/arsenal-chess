import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { createTestState } from "@arsenal/rules-engine";
import type { BotLevel } from "@arsenal/bot";
import type { GameState } from "@arsenal/rules-engine";
import Game from "./Game";
import type { OnlineView } from "./Game";

/**
 * Ориентация игровой доски.
 *
 * Требование: в онлайн-игре свои фигуры и своя стартовая зона — внизу.
 * За чёрных доска переворачивается; бот и хотсит остаются с Янтарём снизу.
 */

const noop = () => undefined;

function state(): GameState {
  return createTestState(
    [
      { id: "white-commander", type: "commander", color: "white", square: "a1" },
      { id: "black-commander", type: "commander", color: "black", square: "h8" },
      { id: "black-pawn", type: "pawn", color: "black", square: "g7" },
    ],
    { turn: "white", mana: { white: 2, black: 2 } },
  );
}

function render(
  online: Partial<OnlineView> | null = null,
  bot: { level: BotLevel; thinking: boolean } | null = null,
): string {
  return renderToStaticMarkup(
    createElement(Game, {
      game: {...state(),capturedPieces:{white:[{type:"pawn",color:"black"}],black:[{type:"knight",color:"white"}]}},
      clockBar: createElement("div",{className:"online-clock-bar"},"CLOCK"),
      pending: [],
      move: null,
      selected: null,
      targeting: false,
      lastEvents: [],
      previous: null,
      captures: 0,
      castCount: 0,
      handoff: false,
      passEnabled: false,
      select: noop,
      setTargeting: noop,
      addCast: noop,
      removeCast: noop,
      chooseMove: noop,
      clear: noop,
      commit: noop,
      continueTurn: noop,
      togglePass: noop,
      exit: noop,
      rematch: noop,
      online: online
        ? {
            myColor: "black",
            connection: "green",
            opponentName: "Соперник",
            opponentConnected: true,
            drawIncoming: false,
            drawOutgoing: false,
            onDrawOffer: noop,
            onDrawDecline: noop,
            ...online,
          }
        : null,
      bot: bot ? { level: bot.level, thinking: bot.thinking, onResign: noop } : null,
    } as never),
  );
}

/** Порядок клеток в разметке — именно он задаёт визуальную раскладку. */
function squareOrder(html: string): string[] {
  return [...html.matchAll(/data-square="([a-h][1-8])"/g)]
    .map((match) => match[1]!)
    // Первое вхождение каждой клетки: панель слоёв может дублировать ключ.
    .filter((square, index, all) => all.indexOf(square) === index);
}

function rankLabels(html: string): string[] {
  const block = html.match(/class="rank-labels">([\s\S]*?)<\/div>/)?.[1] ?? "";
  return [...block.matchAll(/<span>(\d)<\/span>/g)].map((match) => match[1]!);
}

function fileLabels(html: string): string[] {
  const block = html.match(/class="file-labels">([\s\S]*?)<\/div>/)?.[1] ?? "";
  return [...block.matchAll(/<span>([a-h])<\/span>/g)].map((match) => match[1]!);
}

describe("Game: доска у белых не перевёрнута", () => {
  it("онлайн за белых: первый квадрат a8, подписи рангов 8..1, файлов a..h", () => {
    const html = render({ myColor: "white" });
    expect(squareOrder(html)[0]).toBe("a8");
    expect(rankLabels(html)).toEqual(["8", "7", "6", "5", "4", "3", "2", "1"]);
    expect(fileLabels(html)).toEqual(["a", "b", "c", "d", "e", "f", "g", "h"]);
  });

  it("игра с ботом: доска как у белых (Янтарь снизу)", () => {
    const html = render(null, { level: "master", thinking: false });
    expect(squareOrder(html)[0]).toBe("a8");
    expect(rankLabels(html)[0]).toBe("8");
    expect(html).not.toContain("БОТ · БОТ");
  });

  it("хотсит (без bot и online): доска как у белых", () => {
    const html = render(null, null);
    expect(squareOrder(html)[0]).toBe("a8");
    expect(rankLabels(html)[0]).toBe("8");
  });
});

describe("Game: доска у онлайн-чёрных перевёрнута", () => {
  it("первый квадрат h1, последний a8", () => {
    const html = render({ myColor: "black" });
    const order = squareOrder(html);
    expect(order[0]).toBe("h1");
    expect(order[order.length - 1]).toBe("a8");
  });

  it("подписи рангов 1..8 сверху вниз, файлов h..a", () => {
    const html = render({ myColor: "black" });
    expect(rankLabels(html)).toEqual(["1", "2", "3", "4", "5", "6", "7", "8"]);
    expect(fileLabels(html)).toEqual(["h", "g", "f", "e", "d", "c", "b", "a"]);
  });

  it("своя стартовая зона (ряды 7–8) внизу экрана", () => {
    const html = render({ myColor: "black" });
    const order = squareOrder(html);
    const bottomTwoRanks = order.slice(48).map((sq) => Number(sq[1]));
    expect(new Set(bottomTwoRanks)).toEqual(new Set([7, 8]));
    const topTwoRanks = order.slice(0, 16).map((sq) => Number(sq[1]));
    expect(new Set(topTwoRanks)).toEqual(new Set([1, 2]));
  });

  it("«моя армия» в нижней полоске — Циан, в верхней — соперник", () => {
    const html = render({ myColor: "black" });
    const bottom = html.match(/bottom-player">([\s\S]*?)<\/div><\/section>/)?.[1] ?? "";
    expect(bottom).toContain("avatar black");
    // Верхняя полоска (первая) — соперник-Янтарь.
    const top = html.match(/<div class="player-line">([\s\S]*?)<\/div><\/div>/)?.[1] ?? "";
    expect(top).toContain("avatar white");
  });

  it("фигуры остаются на своих алгебраических клетках (перевёрнут только рендер)", () => {
    const html = render({ myColor: "black" });
    // Чёрный командир на h8 — ключ не «переворачивается» вместе с доской.
    const h8 = html.match(/<button(?=[^>]*data-square="h8")[^>]*>([\s\S]*?)<\/button>/)?.[1] ?? "";
    expect(h8).toContain("glyph");
    const a1 = html.match(/<button(?=[^>]*data-square="a1")[^>]*>([\s\S]*?)<\/button>/)?.[1] ?? "";
    expect(a1).toContain("glyph");
  });
});


describe("данные у игровой доски", () => {
  it("показывает ник онлайн соперника и часы рядом с доской", () => {
    const html=render({opponentName:"AliceUnique"});
    expect(html).toContain("AliceUnique");
    expect(html.indexOf("online-clock-bar")).toBeGreaterThan(html.indexOf("game-board"));
    expect(html.indexOf("online-clock-bar")).toBeLessThan(html.indexOf("captured-panels"));
    expect(html).toContain("game-codex-labeled");
    expect(html).toContain("Справочник");
  });
  it("показывает взятия и потери иконками для онлайн цвета", () => {
    const html=render({myColor:"black"});
    expect(html).toContain("Мои взятия");
    expect(html).toContain("Мои потери");
    const panels=html.slice(html.indexOf('class="captured-panels"'),html.indexOf('class="captured-panels"')+5000);
    expect(panels).toContain('data-size="24"');
  });
});
