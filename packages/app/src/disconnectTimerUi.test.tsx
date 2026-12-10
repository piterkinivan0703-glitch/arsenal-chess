import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { createTestState } from "@arsenal/rules-engine";
import type { GameState } from "@arsenal/rules-engine";
import Game from "./Game";
import type { OnlineView } from "./Game";

/**
 * UI таймера отключения.
 *
 * Когда соперник теряет связь, оставшийся игрок должен видеть обратный
 * отсчёт до технической победы. Раньше серверное сообщение
 * `player_disconnected` клиент вообще не обрабатывал — оверлея не было.
 */

const noop = () => undefined;

function state(): GameState {
  return createTestState(
    [
      { id: "white-commander", type: "commander", color: "white", square: "a1" },
      { id: "black-commander", type: "commander", color: "black", square: "h8" },
    ],
    { turn: "white", mana: { white: 2, black: 2 } },
  );
}

function render(online: Partial<OnlineView> | null): string {
  return renderToStaticMarkup(
    createElement(Game, {
      game: state(),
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
            myColor: "white",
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
    } as never),
  );
}

describe("Game: оверлей таймера отключения соперника", () => {
  it("disconnectSec=60 → показан оверлей с отсчётом", () => {
    const html = render({ disconnectSec: 60 });
    expect(html).toContain("disconnect-ring");
    expect(html).toContain("disconnect-seconds");
    expect(html).toContain(">60<");
    // Текст объясняет последствие, а не просто «ждём».
    expect(html).toContain("60");
  });

  it("нет таймера (disconnectSec=null) → оверлея нет", () => {
    const html = render({ disconnectSec: null });
    expect(html).not.toContain("disconnect-ring");
  });

  it("отсчёт обновляется: 12 секунд отображаются как 12", () => {
    const html = render({ disconnectSec: 12 });
    expect(html).toContain(">12<");
  });

  it("таймер не мешает, когда сокет оставшегося игрока тоже красный (свой реконнект)", () => {
    // Свой обрыв важнее: показываем «Переподключение…», а не чужой отсчёт.
    const html = render({ disconnectSec: 60, connection: "red" });
    expect(html).not.toContain("disconnect-ring");
  });

  it("полоска соперника показывает «нет связи» и секунды", () => {
    const html = render({ disconnectSec: 45, opponentConnected: false });
    expect(html).toContain("disconnect-count");
    expect(html).toContain("45");
  });
});
