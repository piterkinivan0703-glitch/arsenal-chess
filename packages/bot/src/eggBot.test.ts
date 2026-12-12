import { describe, expect, it } from "vitest";
import { applyTurn, createTestState } from "@arsenal/rules-engine";
import { getBotMove } from "./index";

/**
 * Self-способности бота: «Пробуждение» яйца не требует поля target, движок
 * принимает каст без цели, а поиск не зависает и продолжает партию.
 */

function eggState(turn: "white" | "black" = "white") {
  return createTestState(
    [
      { id: "wc", type: "commander", color: "white", square: "a1" },
      { id: "egg", type: "egg", color: "white", square: "h1", phase: 1 },
      { id: "wp", type: "pawn", color: "white", square: "b2" },
      { id: "bc", type: "commander", color: "black", square: "h8" },
      { id: "bp", type: "pawn", color: "black", square: "g7" },
    ],
    { turn, mana: { white: 10, black: 10 } },
  );
}

describe("Бот и self-способности яйца", () => {
  it("все уровни возвращают ход, партия идёт дальше 12 полуходов", () => {
    let state = eggState();
    for (let i = 0; i < 12 && state.status === "ongoing"; i++) {
      const bot = getBotMove(state, "grandmaster", 150);
      expect(bot, `полуход ${i}`).not.toBeNull();
      for (const cast of bot!.casts) expect(cast.abilityId).toBeTypeOf("string");
      const result = applyTurn(state, bot!);
      expect(result.ok, `полуход ${i}: ${result.ok ? "" : result.error.code}`).toBe(true);
      if (!result.ok) break;
      state = result.state;
    }
    expect(state.status).toBe("ongoing");
  });

  it("self-каст «Пробуждение» применяется движком без поля target", () => {
    const state = eggState();
    // Новичок ходит случайно — перебираем, пока не попадётся каст яйца.
    let awakened = false;
    for (let i = 0; i < 40 && !awakened; i++) {
      const bot = getBotMove(state, "novice", 100)!;
      const cast = bot.casts.find((c) => c.abilityId === "awakening");
      if (!cast) continue;
      expect(cast.target).toBeUndefined();
      const result = applyTurn(state, bot);
      expect(result.ok, result.ok ? "" : result.error.code).toBe(true);
      if (result.ok) awakened = result.state.pieces.find((p) => p.id === "egg")!.phase === 2;
    }
    expect(awakened).toBe(true);
  });
});
