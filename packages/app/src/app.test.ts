import { describe, expect, it } from "vitest";
import { enumerateLegalTurns } from "@arsenal/rules-engine";
import { appReducer, initialAppState } from "./App";
import type { BotMove } from "@arsenal/bot";

/**
 * Проверяем связку экранов и редьюсер без DOM: хотсит, ход бота, сдача.
 */

const hotseat = (() => {
  let state = appReducer(initialAppState, { type: "screen", value: "builder" });
  state = appReducer(state, { type: "start" });
  return state;
})();

describe("App: интеграция режимов", () => {
  it("хотсит стартует из конструктора и передаёт телефон", () => {
    expect(hotseat.screen).toBe("game");
    expect(hotseat.mode).toBe("hotseat");
    expect(hotseat.game?.turn).toBe("white");
    expect(hotseat.passEnabled).toBe(false);

    const turn = enumerateLegalTurns(hotseat.game!)[0]!;
    let state = appReducer(hotseat, { type: "pass" });
    state = appReducer(state, { type: "move", value: turn.move! });
    state = appReducer(state, { type: "commit" });
    expect(state.game?.turn).toBe("black");
    expect(state.handoffPending).toBe(true);
    state = appReducer(state, { type: "handoff" });
    expect(state.handoff).toBe(true);
    state = appReducer(state, { type: "continue" });
    expect(state.handoff).toBe(false);
  });

  it("партия с ботом: бот играет чёрными, затем слово игроку", () => {
    let state = appReducer(initialAppState, { type: "botStart", level: "novice" });
    expect(state.screen).toBe("game");
    expect(state.mode).toBe("bot");
    expect(state.botLevel).toBe("novice");
    expect(state.passEnabled).toBe(false);
    expect(state.game?.turn).toBe("white");

    // Игрок ходит белыми.
    const whiteTurn = enumerateLegalTurns(state.game!)[0]!;
    state = appReducer(state, { type: "move", value: whiteTurn.move! });
    state = appReducer(state, { type: "commit" });
    expect(state.game?.turn).toBe("black");
    expect(state.handoffPending).toBe(false);

    // Воркер вернул ход бота.
    const botTurn: BotMove = enumerateLegalTurns(state.game!)[0]!;
    state = appReducer(state, { type: "botTurn", turn: botTurn });
    expect(state.game?.turn).toBe("white");
    expect(state.game?.totalHalfmoves).toBe(2);
  });

  it("сдача заканчивает партию с ботом", () => {
    let state = appReducer(initialAppState, { type: "botStart", level: "master" });
    state = appReducer(state, { type: "resign", color: "white" });
    expect(state.game?.status).toBe("resignation");
    expect(state.game?.winner).toBe("black");
  });

  it("реванш в режиме бота сбрасывает партию", () => {
    let state = appReducer(initialAppState, { type: "botStart", level: "casual" });
    state = appReducer(state, { type: "resign", color: "white" });
    state = appReducer(state, { type: "rematch" });
    expect(state.game?.status).toBe("ongoing");
    expect(state.game?.totalHalfmoves).toBe(0);
    expect(state.mode).toBe("bot");
  });

  it("после партии с ботом хотсит оставляет передачу выключенной", () => {
    let state = appReducer(initialAppState, { type: "botStart", level: "casual" });
    expect(state.passEnabled).toBe(false);
    state = appReducer(state, { type: "screen", value: "builder" });
    state = appReducer(state, { type: "start" });
    expect(state.passEnabled).toBe(false);
    expect(state.mode).toBe("hotseat");
  });
});
