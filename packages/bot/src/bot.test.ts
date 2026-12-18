import { describe, expect, it } from "vitest";
import { applyTurn, createGame, createTestState, enumerateLegalTurns } from "@arsenal/rules-engine";
import type { ArmyUnit, GameState, Turn } from "@arsenal/rules-engine";
import {
  BOT_LEVEL_ORDER,
  BOT_LEVELS,
  evaluatePosition,
  getBotMove,
  materialBalance,
  materialScore,
} from "./index";
import type { BotLevel } from "./index";

function apply(state: GameState, turn: Turn): GameState | null {
  const result = applyTurn(state, turn);
  return result.ok ? result.state : null;
}

/** Все ходы, после которых у соперника не остаётся легальных ответов и он под шахом. */
function matingTurns(state: GameState): Turn[] {
  return enumerateLegalTurns(state).filter((turn) => {
    const next = apply(state, turn);
    return next !== null && next.status === "checkmate";
  });
}

/** Мат в 1 ход белых. */
function mateInOneExists(state: GameState): boolean {
  return matingTurns(state).length > 0;
}

/** Ходы белых, гарантирующие мат следующим ходом (мат в 2). */
function forcedMateInTwo(state: GameState): Turn[] {
  const winners: Turn[] = [];
  if (state.status !== "ongoing") return winners;
  for (const turn of enumerateLegalTurns(state)) {
    const afterOwn = apply(state, turn);
    if (!afterOwn || afterOwn.status !== "ongoing") continue;
    const replies = enumerateLegalTurns(afterOwn);
    if (replies.length === 0) continue;
    const forced = replies.every((reply) => {
      const afterReply = apply(afterOwn, reply);
      return afterReply !== null && afterReply.status === "ongoing" && mateInOneExists(afterReply);
    });
    if (forced) winners.push(turn);
  }
  return winners;
}

function presetArmy(color: "white" | "black"): ArmyUnit[] {
  const types = [
    "commander",
    "knight",
    "archer",
    "shieldbearer",
    "striker",
    "pawn",
    "pawn",
    "pawn",
    "pawn",
    "pawn",
    "pawn",
    "pawn",
  ];
  const files = ["e", "b", "g", "c", "f", "a", "h", "d"];
  return types.map((type, i) => ({
    type,
    square: `${files[i % 8]}${color === "white" ? (i < 8 ? 1 : 2) : i < 8 ? 8 : 7}`,
  }));
}

/** Позиция из партии: 10 полуходов детерминированной «разминки». */
function midgamePosition(): GameState {
  let state = createGame(
    { white: presetArmy("white"), black: presetArmy("black") },
    { weightLimit: 24 },
  );
  for (let i = 0; i < 10; i++) {
    const turns = enumerateLegalTurns(state);
    const next = apply(state, turns[(i * 7) % turns.length]!);
    if (!next) throw new Error("Разминка сломалась");
    state = next;
  }
  return state;
}

const sameMove = (turn: Turn, move: { pieceId: string; to: string } | undefined): boolean =>
  !!move && turn.move?.pieceId === move.pieceId && turn.move?.to === move.to;

describe("оценка позиции", () => {
  // Белый конь d5 может взять чёрного ферзя на b6 или пешку на c7.
  const position = createTestState([
    { type: "commander", color: "white", square: "e1" },
    { type: "knight", color: "white", square: "d5" },
    { type: "commander", color: "black", square: "e8" },
    { type: "queen", color: "black", square: "b6" },
    { type: "pawn", color: "black", square: "c7" },
  ]);

  it("ценит ферзя выше пешки и предпочитает взятие ферзя", () => {
    const knight = position.pieces.find((piece) => piece.type === "knight")!;
    const queenCapture = enumerateLegalTurns(position).find(
      (turn) => turn.move?.pieceId === knight.id && turn.move?.to === "b6",
    );
    const pawnCapture = enumerateLegalTurns(position).find(
      (turn) => turn.move?.pieceId === knight.id && turn.move?.to === "c7",
    );
    expect(queenCapture).toBeDefined();
    expect(pawnCapture).toBeDefined();

    const afterQueen = apply(position, queenCapture!);
    const afterPawn = apply(position, pawnCapture!);
    expect(afterQueen).not.toBeNull();
    expect(afterPawn).not.toBeNull();
    // Из белой перспективы взятие ферзя лучше, из чёрной — хуже.
    expect(evaluatePosition(afterQueen!, "white")).toBeGreaterThan(
      evaluatePosition(afterPawn!, "white"),
    );
    expect(materialBalance(afterQueen!, "white")).toBeGreaterThan(
      materialBalance(afterPawn!, "white"),
    );
    expect(materialScore(afterQueen!, "white")).toBe(materialScore(afterPawn!, "white"));

    const chosen = getBotMove(position, "casual", 500);
    expect(chosen).not.toBeNull();
    expect(chosen!.move ?? undefined).toEqual({ pieceId: knight.id, to: "b6" });
    expect(apply(position, chosen!)?.pieces.some((p) => p.type === "queen")).toBe(false);
  });
});

describe("уровни бота", () => {
  const mateInOne = createTestState([
    { type: "commander", color: "white", square: "f7" },
    { type: "dragon", color: "white", square: "f6" },
    { type: "commander", color: "black", square: "h8" },
  ]);

  it("все 5 уровней описаны и возвращают легальный ход", () => {
    expect(BOT_LEVEL_ORDER).toHaveLength(5);
    for (const level of BOT_LEVEL_ORDER) {
      expect(BOT_LEVELS[level].name.length).toBeGreaterThan(0);
      expect(BOT_LEVELS[level].difficulty).toBeGreaterThanOrEqual(1);
      expect(BOT_LEVELS[level].difficulty).toBeLessThanOrEqual(5);
    }
    const position = midgamePosition();
    for (const level of BOT_LEVEL_ORDER) {
      const move = getBotMove(position, level, 800);
      expect(move, level).not.toBeNull();
      expect(applyTurn(position, move!).ok, level).toBe(true);
    }
  });

  it("novice делает легальный ход и предпочитает взятия", () => {
    const position = createTestState([
      { type: "commander", color: "white", square: "e1" },
      { type: "knight", color: "white", square: "d5" },
      { type: "commander", color: "black", square: "e8" },
      { type: "queen", color: "black", square: "b6" },
      { type: "pawn", color: "black", square: "c7" },
    ]);
    for (let attempt = 0; attempt < 10; attempt++) {
      const move = getBotMove(position, "novice", 300);
      expect(move).not.toBeNull();
      const result = applyTurn(position, move!);
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.events.some((event) => event.type === "capture")).toBe(true);
      }
    }
  });

  it("tactician находит мат в 2 на глубине 3", () => {
    // Мана 2: дыхание дракона стоит 4, а доход теперь +1 (task 29), поэтому
    // с нуля оно не «заряжается» — на следующий ход не хватает. С маной 2
    // мат в 2 есть (дракон f5 → c5), мата в 1 нет.
    const position = createTestState([
      { type: "commander", color: "white", square: "h6" },
      { type: "dragon", color: "white", square: "f5" },
      { type: "commander", color: "black", square: "a5" },
    ], { mana: { white: 2, black: 0 } });
    expect(mateInOneExists(position)).toBe(false);
    const winners = forcedMateInTwo(position);
    expect(winners.length).toBeGreaterThan(0);

    const chosen = getBotMove(position, "tactician", 900);
    expect(chosen).not.toBeNull();
    const inWinners = winners.some((turn) => sameMove(turn, chosen!.move ?? undefined));
    expect(inWinners, `Выбран ход ${chosen!.move?.pieceId}->${chosen!.move?.to}`).toBe(true);
  });

  it("находит мат в 1 напрямую", () => {
    for (const level of ["tactician", "master", "grandmaster"] as BotLevel[]) {
      const chosen = getBotMove(mateInOne, level, 900);
      expect(chosen).not.toBeNull();
      const after = apply(mateInOne, chosen!);
      expect(after?.status, level).toBe("checkmate");
    }
  });

  it("корректно тратит ману и не кастует способность на КД", () => {
    // Лучник готов: цель в радиусе, маны ровно на выстрел.
    const ready = createTestState([
      { type: "commander", color: "white", square: "a1" },
      { type: "archer", color: "white", square: "d4" },
      { type: "commander", color: "black", square: "h8" },
      { type: "pawn", color: "black", square: "d6" },
    ], { mana: { white: 4, black: 0 } });
    const chosen = getBotMove(ready, "casual", 500);
    expect(chosen).not.toBeNull();
    expect(chosen!.casts).toHaveLength(1);
    expect(chosen!.casts[0]!.abilityId).toBe("shot");
    expect(chosen!.casts[0]!.target).toBe("d6");
    const result = applyTurn(ready, chosen!);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.state.mana.white).toBe(1); // 4 − 3 маны (выстрел лучника с task 29 стоит 3)
    const archerBefore = ready.pieces.find((p) => p.type === "archer")!;
    const archerAfter = result.state.pieces.find((p) => p.id === archerBefore.id)!;
    // КД лучника с task 29 — 3.
    expect(archerAfter.cooldowns["shot"]).toBe(3);

    // Тот же лучник на перезарядке — кастовать нельзя ни одному уровню.
    const cooling = createTestState([
      { type: "commander", color: "white", square: "a1" },
      { type: "archer", color: "white", square: "d4", cooldowns: { shot: 2 } },
      { type: "commander", color: "black", square: "h8" },
      { type: "pawn", color: "black", square: "d6" },
    ], { mana: { white: 10, black: 0 } });
    for (const level of BOT_LEVEL_ORDER) {
      const move = getBotMove(cooling, level, 700);
      expect(move, level).not.toBeNull();
      expect(
        move!.casts.some((cast) => cast.pieceId === "white-archer-d4-1"),
        level,
      ).toBe(false);
      expect(applyTurn(cooling, move!).ok, level).toBe(true);
    }
  });

  it("master думает меньше 2 секунд на типичной позиции", () => {
    const position = midgamePosition();
    const started = Date.now();
    const move = getBotMove(position, "master", 1600);
    const elapsed = Date.now() - started;
    expect(move).not.toBeNull();
    expect(applyTurn(position, move!).ok).toBe(true);
    expect(elapsed).toBeLessThan(2000);
  });

  it("tactician думает меньше секунды и не портит состояние", () => {
    const position = midgamePosition();
    const snapshot = JSON.stringify(position);
    const started = Date.now();
    const move = getBotMove(position, "tactician", 900);
    const elapsed = Date.now() - started;
    expect(move).not.toBeNull();
    expect(elapsed).toBeLessThan(1000);
    // Состояние не мутируется поиском.
    expect(JSON.stringify(position)).toBe(snapshot);
  });

  it("играет полную партию без нелегальных ходов (бот против бота)", () => {
    let state = createGame(
      { white: presetArmy("white"), black: presetArmy("black") },
      { weightLimit: 24 },
    );
    const levels: BotLevel[] = ["casual", "tactician"];
    for (let ply = 0; ply < 24 && state.status === "ongoing"; ply++) {
      const level = levels[ply % levels.length]!;
      const move = getBotMove(state, level, 250);
      expect(move, `полуход ${ply}`).not.toBeNull();
      const result = applyTurn(state, move!);
      expect(result.ok, `полуход ${ply}`).toBe(true);
      if (!result.ok) break;
      state = result.state;
    }
    expect(state.totalHalfmoves).toBeGreaterThan(0);
    expect(state.mana.white).toBeLessThanOrEqual(10);
    expect(state.mana.black).toBeLessThanOrEqual(10);
  });

  it("возвращает null на завершённой партии или без легальных ходов", () => {
    const finished = createTestState([
      { type: "commander", color: "white", square: "a1" },
      { type: "commander", color: "black", square: "h8" },
    ]);
    expect(finished.status).toBe("ongoing");
    const resigned = { ...finished, status: "resignation" as const, winner: "black" as const };
    for (const level of BOT_LEVEL_ORDER) {
      expect(getBotMove(resigned, level, 300), level).toBeNull();
    }
  });
});
