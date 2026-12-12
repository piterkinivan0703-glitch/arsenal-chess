import { defaultCatalog } from "@arsenal/catalog";
import { describe, expect, it } from "vitest";
import {
  agreeDraw,
  applyTurn,
  createTestState,
  enumerateLegalTurns,
  getStatus,
  hashState,
  isInCheck,
  resign,
  serialize,
} from "./index";
import { mustApply, piece } from "./testUtils";

describe("мат и пат", () => {
  it("мат ходом ферзя: статус checkmate, победитель и событие gameEnd", () => {
    const s = createTestState(
      [
        { id: "wc", type: "commander", color: "white", square: "c6" },
        { id: "wq", type: "queen", color: "white", square: "a6" },
        { id: "bc", type: "commander", color: "black", square: "a8" },
        { id: "bp", type: "pawn", color: "black", square: "h7" },
      ],
      { turn: "white", mana: { white: 0, black: 0 } },
    );
    const r = applyTurn(s, { casts: [], move: { pieceId: "wq", to: "b7" } });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(getStatus(r.state)).toEqual({ status: "checkmate", winner: "white" });
    expect(r.events.some((e) => e.type === "gameEnd" && e.status === "checkmate")).toBe(true);
    // Ходы в завершённой партии отклоняются.
    const r2 = applyTurn(r.state, { casts: [], move: { pieceId: "bp", to: "h6" } });
    expect(r2.ok).toBe(false);
    if (!r2.ok) expect(r2.error.code).toBe("GAME_OVER");
  });

  it("createTestState распознаёт готовый мат", () => {
    const s = createTestState(
      [
        { id: "wc", type: "commander", color: "white", square: "c6" },
        { id: "wq", type: "queen", color: "white", square: "b7" },
        { id: "bc", type: "commander", color: "black", square: "a8" },
      ],
      { turn: "black", mana: { white: 0, black: 0 } },
    );
    expect(getStatus(s)).toEqual({ status: "checkmate", winner: "white" });
  });

  it("пат ходом: статус stalemate, победителя нет", () => {
    const s = createTestState(
      [
        { id: "wc", type: "commander", color: "white", square: "c5" },
        { id: "wq", type: "queen", color: "white", square: "d6" },
        { id: "bc", type: "commander", color: "black", square: "a8" },
      ],
      { turn: "white", mana: { white: 0, black: 0 } },
    );
    const r = applyTurn(s, { casts: [], move: { pieceId: "wq", to: "b6" } });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(getStatus(r.state)).toEqual({ status: "stalemate", winner: null });
  });

  it("createTestState распознаёт готовый пат", () => {
    const s = createTestState(
      [
        { id: "wc", type: "commander", color: "white", square: "c5" },
        { id: "wq", type: "queen", color: "white", square: "b6" },
        { id: "bc", type: "commander", color: "black", square: "a8" },
      ],
      { turn: "black", mana: { white: 0, black: 0 } },
    );
    expect(getStatus(s)).toEqual({ status: "stalemate", winner: null });
  });

  it("enumerateLegalTurns уважает cap и находит спасительный каст", () => {
    const s = createTestState(
      [
        { id: "wc", type: "commander", color: "white", square: "a1" },
        { id: "ws", type: "striker", color: "white", square: "c5" },
        { id: "wp", type: "pawn", color: "white", square: "h2" },
        { id: "bc", type: "commander", color: "black", square: "h8" },
        { id: "ba", type: "archer", color: "black", square: "c3" },
        { id: "bb", type: "pawn", color: "black", square: "b3" },
        { id: "b0", type: "pawn", color: "black", square: "a2" },
        { id: "bp", type: "pawn", color: "black", square: "h7" },
      ],
      { turn: "white", mana: { white: 5, black: 2 } },
    );
    const turns = enumerateLegalTurns(s, 5);
    expect(turns.length).toBeGreaterThan(0);
    expect(turns.length).toBeLessThanOrEqual(5);
    expect(turns.some((t) => t.casts.length === 1 && t.casts[0]!.abilityId === "shot")).toBe(true);
    for (const t of turns) expect(applyTurn(s, t).ok).toBe(true);
  });
});

describe("ничьи", () => {
  function knights(mana: number) {
    return createTestState(
      [
        { id: "wc", type: "commander", color: "white", square: "e1" },
        { id: "wn", type: "knight", color: "white", square: "b1" },
        { id: "bc", type: "commander", color: "black", square: "e8" },
        { id: "bn", type: "knight", color: "black", square: "g8" },
      ],
      { turn: "white", mana: { white: mana, black: mana } },
    );
  }
  const cycle = [
    { pieceId: "wn", to: "c3" },
    { pieceId: "bn", to: "f6" },
    { pieceId: "wn", to: "b1" },
    { pieceId: "bn", to: "g8" },
  ] as const;

  it("троекратное повторение при одинаковой мане (пулы на капе)", () => {
    let s = knights(10);
    for (let round = 0; round < 2; round++) {
      for (const move of cycle) {
        s = mustApply(s, { casts: [], move: { ...move } });
        if (round === 0) expect(s.status).toBe("ongoing"); // только 2-е вхождение
      }
    }
    expect(s.status).toBe("draw_repetition");
    expect(s.winner).toBeNull();
  });

  it("одинаковая доска при разной мане — НЕ повторение", () => {
    let s = knights(0);
    for (let round = 0; round < 2; round++) {
      for (const move of cycle) s = mustApply(s, { casts: [], move: { ...move } });
    }
    // Доска вернулась дважды, но мана менялась (+2 каждый ход) — повтора нет.
    expect(s.status).toBe("ongoing");
  });

  it("hashState различает ману при одинаковой доске", () => {
    const a = knights(3);
    const b = knights(4);
    expect(hashState(a)).not.toBe(hashState(b));
    expect(hashState(a)).toBe(hashState(knights(3)));
  });

  it("60 полуходов без взятий и кастов — ничья", () => {
    const s = createTestState(
      [
        { id: "wc", type: "commander", color: "white", square: "e1" },
        { id: "wn", type: "knight", color: "white", square: "b1" },
        { id: "bc", type: "commander", color: "black", square: "e8" },
        { id: "bn", type: "knight", color: "black", square: "g8" },
      ],
      { turn: "white", mana: { white: 0, black: 0 }, halfmoveClock: 59 },
    );
    const s2 = mustApply(s, { casts: [], move: { pieceId: "wn", to: "c3" } });
    expect(s2.halfmoveClock).toBe(60);
    expect(s2.status).toBe("draw_sixty");
  });

  it("взятие сбрасывает счётчик 60", () => {
    const s = createTestState(
      [
        { id: "wc", type: "commander", color: "white", square: "e1" },
        { id: "wp", type: "pawn", color: "white", square: "d4" },
        { id: "bc", type: "commander", color: "black", square: "e8" },
        { id: "bt", type: "pawn", color: "black", square: "e5" },
      ],
      { turn: "white", mana: { white: 0, black: 0 }, halfmoveClock: 59 },
    );
    const s2 = mustApply(s, { casts: [], move: { pieceId: "wp", to: "e5" } });
    expect(s2.halfmoveClock).toBe(0);
    expect(s2.status).toBe("ongoing");
  });

  it("любой каст сбрасывает счётчик 60", () => {
    const s = createTestState(
      [
        { id: "wc", type: "commander", color: "white", square: "e1" },
        { id: "ws", type: "striker", color: "white", square: "c4" },
        { id: "wp", type: "pawn", color: "white", square: "a2" },
        { id: "bc", type: "commander", color: "black", square: "e8" },
        { id: "bt", type: "pawn", color: "black", square: "e4" },
      ],
      { turn: "white", mana: { white: 5, black: 0 }, halfmoveClock: 59 },
    );
    const s2 = mustApply(s, {
      casts: [{ pieceId: "ws", abilityId: "shot", target: "e4" }],
      move: { pieceId: "wp", to: "a3" },
    });
    expect(s2.halfmoveClock).toBe(0);
    expect(s2.status).toBe("ongoing");
  });

  it("тихий ход увеличивает счётчик", () => {
    const s = knights(0);
    const s2 = mustApply(s, { casts: [], move: { pieceId: "wn", to: "c3" } });
    expect(s2.halfmoveClock).toBe(1);
    expect(piece(s2, "wn").square).toBe("c3");
  });
});

describe("сдача и соглашение", () => {
  it("resign: поражение сдавшегося, идемпотентность", () => {
    const s = createTestState(
      [
        { id: "wc", type: "commander", color: "white", square: "e1" },
        { id: "bc", type: "commander", color: "black", square: "e8" },
      ],
      { turn: "white" },
    );
    const r = resign(s, "black");
    expect(getStatus(r)).toEqual({ status: "resignation", winner: "white" });
    expect(getStatus(resign(r, "white"))).toEqual({ status: "resignation", winner: "white" });
    expect(s.status).toBe("ongoing"); // оригинал не тронут
  });

  it("agreeDraw: ничья по соглашению", () => {
    const s = createTestState(
      [
        { id: "wc", type: "commander", color: "white", square: "e1" },
        { id: "bc", type: "commander", color: "black", square: "e8" },
      ],
      { turn: "white" },
    );
    expect(getStatus(agreeDraw(s))).toEqual({ status: "draw_agreement", winner: null });
  });

  it("событие manaGain показывает фактический доход после капа (D14)", () => {
    const s = createTestState(
      [
        { id: "wc", type: "commander", color: "white", square: "e1" },
        { id: "wp", type: "pawn", color: "white", square: "a2" },
        { id: "bc", type: "commander", color: "black", square: "e8" },
        { id: "bp", type: "pawn", color: "black", square: "h7" },
      ],
      { turn: "white", mana: { white: 0, black: 10 } },
    );
    const r = applyTurn(s, { casts: [], move: { pieceId: "wp", to: "a3" } });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const gain = r.events.find((e) => e.type === "manaGain");
    expect(gain).toEqual({ type: "manaGain", color: "black", amount: 0 });
  });
});

describe("мат/пат с честными угрозами (D9)", () => {
  // Командир a1; дракон b3: клетки отхода a2/b1/b2 накрыты обычными атаками
  // дракона, клетка a1 — только конусом дыхания S. Ходов у белых нет вообще.
  const cornered = (blackMana: number) =>
    createTestState(
      [
        { id: "wc", type: "commander", color: "white", square: "a1" },
        { id: "bd", type: "dragon", color: "black", square: "b3" },
      ],
      { turn: "white", mana: { white: 0, black: blackMana } },
    );

  it("дракон без маны на дыхание не даёт шах: позиция — пат, а не мат", () => {
    const s = cornered(2); // mana' = 2 + 1 = 3 < 4
    expect(isInCheck(s, "white", defaultCatalog)).toBe(false);
    expect(getStatus(s)).toEqual({ status: "stalemate", winner: null });
  });

  it("дракон с маной на дыхание даёт шах: та же позиция — мат", () => {
    const s = cornered(3); // mana' = 3 + 1 = 4
    expect(isInCheck(s, "white", defaultCatalog)).toBe(true);
    expect(getStatus(s)).toEqual({ status: "checkmate", winner: "black" });
  });
});

describe("жёсткий лимит партии (D22)", () => {
  const knightsAt = (totalHalfmoves: number, halfmoveClock = 0) =>
    createTestState(
      [
        { id: "wc", type: "commander", color: "white", square: "e1" },
        { id: "wn", type: "knight", color: "white", square: "b1" },
        { id: "bc", type: "commander", color: "black", square: "e8" },
        { id: "bn", type: "knight", color: "black", square: "g8" },
      ],
      { turn: "white", mana: { white: 0, black: 0 }, halfmoveClock, totalHalfmoves },
    );

  it("draw_limit при достижении 180 полуходов по умолчанию", () => {
    const s2 = mustApply(knightsAt(179), { casts: [], move: { pieceId: "wn", to: "c3" } });
    expect(s2.totalHalfmoves).toBe(180);
    expect(getStatus(s2)).toEqual({ status: "draw_limit", winner: null });
  });

  it("ход до лимита партию не завершает", () => {
    const s2 = mustApply(knightsAt(178), { casts: [], move: { pieceId: "wn", to: "c3" } });
    expect(s2.totalHalfmoves).toBe(179);
    expect(s2.status).toBe("ongoing");
  });

  it("опция maxHalfmoves переопределяет лимит", () => {
    const s = knightsAt(4);
    const hit = applyTurn(s, { casts: [], move: { pieceId: "wn", to: "c3" } }, { maxHalfmoves: 5 });
    expect(hit.ok).toBe(true);
    if (hit.ok) expect(hit.state.status).toBe("draw_limit");
    const miss = applyTurn(s, { casts: [], move: { pieceId: "wn", to: "c3" } }, { maxHalfmoves: 6 });
    expect(miss.ok).toBe(true);
    if (miss.ok) expect(miss.state.status).toBe("ongoing");
  });

  it("приоритет: мат на лимитном ходу — победа, а не draw_limit", () => {
    const s = createTestState(
      [
        { id: "wc", type: "commander", color: "white", square: "c6" },
        { id: "wq", type: "queen", color: "white", square: "a6" },
        { id: "bc", type: "commander", color: "black", square: "a8" },
        { id: "bp", type: "pawn", color: "black", square: "h7" },
      ],
      { turn: "white", mana: { white: 0, black: 0 }, totalHalfmoves: 179 },
    );
    const s2 = mustApply(s, { casts: [], move: { pieceId: "wq", to: "b7" } });
    expect(s2.totalHalfmoves).toBe(180);
    expect(getStatus(s2)).toEqual({ status: "checkmate", winner: "white" });
  });

  it("приоритет: ничья по 60 раньше лимита при одновременном достижении", () => {
    const s2 = mustApply(knightsAt(179, 59), { casts: [], move: { pieceId: "wn", to: "c3" } });
    expect(s2.status).toBe("draw_sixty");
  });

  it("лимит берётся из состояния: реплей без передачи опций детерминирован", () => {
    const start = () =>
      createTestState(
        [
          { id: "wc", type: "commander", color: "white", square: "e1" },
          { id: "wn", type: "knight", color: "white", square: "b1" },
          { id: "bc", type: "commander", color: "black", square: "e8" },
          { id: "bn", type: "knight", color: "black", square: "g8" },
        ],
        { turn: "white", mana: { white: 0, black: 0 }, maxHalfmoves: 4 },
      );
    const sequence = [
      { pieceId: "wn", to: "c3" },
      { pieceId: "bn", to: "f6" },
      { pieceId: "wn", to: "b1" },
      { pieceId: "bn", to: "g8" },
    ] as const;
    const play = () => {
      let s = start();
      expect(s.maxHalfmoves).toBe(4);
      for (const move of sequence) {
        // Никаких опций: лимит читается из состояния.
        s = mustApply(s, { casts: [], move: { ...move } });
      }
      return s;
    };
    const a = play();
    const b = play();
    expect(a.totalHalfmoves).toBe(4);
    expect(getStatus(a)).toEqual({ status: "draw_limit", winner: null });
    expect(serialize(a)).toBe(serialize(b));
    expect(hashState(a)).toBe(hashState(b));
  });
});
