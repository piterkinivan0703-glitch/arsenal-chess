import { describe, expect, it } from "vitest";
import {
  applyTurn,
  createTestState,
  isInCheck,
  isSquareAttacked,
  listCasts,
  listMoves,
} from "./index";
import { defaultCatalog } from "@arsenal/catalog";
import { mustApply, piece, pieceAt } from "./testUtils";
import type { GameState } from "./types";

const noOverlap = (s: GameState): void => {
  const squares = s.pieces.map((p) => p.square);
  expect(new Set(squares).size).toBe(squares.length);
};

describe("выстрел стрелка", () => {
  function setup() {
    return createTestState(
      [
        { id: "wc", type: "commander", color: "white", square: "a1" },
        { id: "ws", type: "striker", color: "white", square: "e4" },
        { id: "wp", type: "pawn", color: "white", square: "a2" },
        { id: "bc", type: "commander", color: "black", square: "h8" },
        { id: "bt", type: "pawn", color: "black", square: "e6" },
        { id: "bp", type: "pawn", color: "black", square: "h7" },
      ],
      { turn: "white", mana: { white: 5, black: 0 } },
    );
  }

  it("уничтожает цель ровно на дистанции 2 по ортогонали, стрелок не двигается", () => {
    const s0 = setup();
    const r = applyTurn(s0, {
      casts: [{ pieceId: "ws", abilityId: "shot", target: "e6" }],
      move: { pieceId: "wp", to: "a3" },
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(pieceAt(r.state, "e6")).toBeUndefined();
    expect(piece(r.state, "ws").square).toBe("e4");
    expect(piece(r.state, "ws").cooldowns["shot"]).toBe(2);
    expect(r.state.mana.white).toBe(4);
    expect(r.events.some((e) => e.type === "cast" && e.abilityId === "shot")).toBe(true);
    expect(r.events.some((e) => e.type === "capture" && e.pieceId === "bt")).toBe(true);
    noOverlap(r.state);
  });

  it("цель на дистанции 1 или по диагонали недоступна", () => {
    const s = createTestState(
      [
        { id: "wc", type: "commander", color: "white", square: "a1" },
        { id: "ws", type: "striker", color: "white", square: "e4" },
        { id: "wp", type: "pawn", color: "white", square: "a2" },
        { id: "bc", type: "commander", color: "black", square: "h8" },
        { id: "b1", type: "pawn", color: "black", square: "e5" },
        { id: "b2", type: "pawn", color: "black", square: "f5" },
      ],
      { turn: "white", mana: { white: 5, black: 0 } },
    );
    expect(listCasts(s).filter((c) => c.pieceId === "ws")).toEqual([]);
  });

  it("закрытая линия запрещает выстрел", () => {
    const s = createTestState(
      [
        { id: "wc", type: "commander", color: "white", square: "a1" },
        { id: "ws", type: "striker", color: "white", square: "e4" },
        { id: "wp", type: "pawn", color: "white", square: "e5" },
        { id: "bc", type: "commander", color: "black", square: "h8" },
        { id: "bt", type: "pawn", color: "black", square: "e6" },
      ],
      { turn: "white", mana: { white: 5, black: 0 } },
    );
    expect(listCasts(s).some((c) => c.target === "e6")).toBe(false);
    const r = applyTurn(s, {
      casts: [{ pieceId: "ws", abilityId: "shot", target: "e6" }],
      move: { pieceId: "ws", to: "d3" },
    });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe("INVALID_TARGET");
  });
});

describe("выстрел лучника", () => {
  it("цели на дистанции 1–3 по ортогонали и диагонали", () => {
    const s = createTestState(
      [
        { id: "wc", type: "commander", color: "white", square: "a1" },
        { id: "wa", type: "archer", color: "white", square: "c4" },
        { id: "wp", type: "pawn", color: "white", square: "a2" },
        { id: "bc", type: "commander", color: "black", square: "h8" },
        { id: "b1", type: "pawn", color: "black", square: "c7" },
        { id: "b2", type: "pawn", color: "black", square: "f4" },
        { id: "b3", type: "pawn", color: "black", square: "f7" },
        { id: "b4", type: "pawn", color: "black", square: "b3" },
      ],
      { turn: "white", mana: { white: 10, black: 0 } },
    );
    const targets = listCasts(s)
      .filter((c) => c.pieceId === "wa")
      .map((c) => c.target)
      .sort();
    // b3 (дист. 1 по диагонали), c7 (дист. 3), f4 (дист. 3), f7 (дист. 3 по диагонали)
    expect(targets).toEqual(["b3", "c7", "f4", "f7"]);
  });
});

describe("щит жреца", () => {
  function setup() {
    return createTestState(
      [
        { id: "wc", type: "commander", color: "white", square: "a1" },
        { id: "wpr", type: "priest", color: "white", square: "e4" },
        { id: "wpr2", type: "priest", color: "white", square: "e2" },
        { id: "wp", type: "pawn", color: "white", square: "g4" },
        { id: "bc", type: "commander", color: "black", square: "h8" },
        { id: "bp", type: "pawn", color: "black", square: "h7" },
      ],
      { turn: "white", mana: { white: 10, black: 0 } },
    );
  }

  it("союзник в радиусе 2 получает щит; жрец может защитить себя", () => {
    const s = setup();
    const casts = listCasts(s).filter((c) => c.abilityId === "shield");
    expect(casts.some((c) => c.pieceId === "wpr" && c.target === "g4")).toBe(true);
    expect(casts.some((c) => c.pieceId === "wpr" && c.target === "e4")).toBe(true);
    const s2 = mustApply(s, {
      casts: [{ pieceId: "wpr", abilityId: "shield", target: "g4" }],
      move: { pieceId: "wp", to: "g5" },
    });
    expect(piece(s2, "wp").shield).toBe(true);
    expect(piece(s2, "wp").square).toBe("g5");
  });

  it("повторный щит на уже защищённую цель запрещён", () => {
    const s = setup();
    const first: Parameters<typeof listCasts>[1] = [
      { pieceId: "wpr", abilityId: "shield", target: "g4" },
    ];
    const after = listCasts(s, first);
    expect(after.some((c) => c.abilityId === "shield" && c.target === "g4")).toBe(false);
    const r = applyTurn(s, {
      casts: [
        { pieceId: "wpr", abilityId: "shield", target: "g4" },
        { pieceId: "wpr2", abilityId: "shield", target: "g4" },
      ],
      move: { pieceId: "wp", to: "g5" },
    });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe("INVALID_TARGET");
    expect(piece(s, "wp").shield).toBe(false);
  });

  it("цель вне радиуса 2 недоступна", () => {
    const s = setup();
    expect(
      listCasts(s).some((c) => c.abilityId === "shield" && c.target === "a1"),
    ).toBe(false);
  });

  it("щит на командира запрещён (D4): цель не предлагается, каст отклоняется с особым сообщением", () => {
    const s = createTestState(
      [
        { id: "wc", type: "commander", color: "white", square: "e1" },
        { id: "wpr", type: "priest", color: "white", square: "d2" },
        { id: "wp", type: "pawn", color: "white", square: "a2" },
        { id: "bc", type: "commander", color: "black", square: "h8" },
        { id: "bp", type: "pawn", color: "black", square: "h7" },
      ],
      { turn: "white", mana: { white: 10, black: 0 } },
    );
    // Командир в радиусе 2 от жреца, но целью щита быть не может.
    expect(
      listCasts(s).some((c) => c.abilityId === "shield" && c.target === "e1"),
    ).toBe(false);
    const r = applyTurn(s, {
      casts: [{ pieceId: "wpr", abilityId: "shield", target: "e1" }],
      move: { pieceId: "wp", to: "a3" },
    });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error.code).toBe("INVALID_TARGET");
      expect(r.error.message).toBe("Командир не нуждается в щите.");
    }
    expect(piece(s, "wc").shield).toBe(false);
  });
});

describe("щит поглощает уничтожение", () => {
  it("поглощает убийство способностью и исчезает", () => {
    const s = createTestState(
      [
        { id: "wc", type: "commander", color: "white", square: "a1" },
        { id: "ws", type: "striker", color: "white", square: "e4" },
        { id: "wp", type: "pawn", color: "white", square: "a2" },
        { id: "bc", type: "commander", color: "black", square: "h8" },
        { id: "bt", type: "pawn", color: "black", square: "e6", shield: true },
      ],
      { turn: "white", mana: { white: 5, black: 0 } },
    );
    const r = applyTurn(s, {
      casts: [{ pieceId: "ws", abilityId: "shot", target: "e6" }],
      move: { pieceId: "wp", to: "a3" },
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(piece(r.state, "bt").square).toBe("e6");
    expect(piece(r.state, "bt").shield).toBe(false);
    expect(r.events.some((e) => e.type === "shieldBreak" && e.pieceId === "bt")).toBe(true);
    // Поглощённое уничтожение — это shieldBreak, а не capture.
    expect(r.events.some((e) => e.type === "capture" && e.pieceId === "bt")).toBe(false);
    noOverlap(r.state);
  });

  it("поглощает обычное взятие: цель жива, атакующий не перемещается (D21)", () => {
    const s = createTestState(
      [
        { id: "wc", type: "commander", color: "white", square: "a1" },
        { id: "wp", type: "pawn", color: "white", square: "d4" },
        { id: "bc", type: "commander", color: "black", square: "h8" },
        { id: "bt", type: "pawn", color: "black", square: "e5", shield: true },
        { id: "bp", type: "pawn", color: "black", square: "h7" },
      ],
      { turn: "white", mana: { white: 0, black: 0 }, halfmoveClock: 5 },
    );
    const r = applyTurn(s, { casts: [], move: { pieceId: "wp", to: "e5" } });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(piece(r.state, "bt").square).toBe("e5");
    expect(piece(r.state, "bt").shield).toBe(false);
    expect(piece(r.state, "wp").square).toBe("d4"); // атака израсходована, перемещения нет
    expect(r.state.halfmoveClock).toBe(0); // поглощённое взятие — всё равно взятие (D8)
    // «Удар по щиту» в событиях: отдельный shieldBreak, не capture; ход — на месте.
    expect(r.events.some((e) => e.type === "shieldBreak" && e.pieceId === "bt")).toBe(true);
    expect(r.events.some((e) => e.type === "capture" && e.pieceId === "bt")).toBe(false);
    expect(
      r.events.some((e) => e.type === "move" && e.pieceId === "wp" && e.from === "d4" && e.to === "d4"),
    ).toBe(true);
    noOverlap(r.state);
  });

  it("без щита обычное взятие уничтожает цель", () => {
    const s = createTestState(
      [
        { id: "wc", type: "commander", color: "white", square: "a1" },
        { id: "wp", type: "pawn", color: "white", square: "d4" },
        { id: "bc", type: "commander", color: "black", square: "h8" },
        { id: "bt", type: "pawn", color: "black", square: "e5" },
        { id: "bp", type: "pawn", color: "black", square: "h7" },
      ],
      { turn: "white", mana: { white: 0, black: 0 } },
    );
    const r = applyTurn(s, { casts: [], move: { pieceId: "wp", to: "e5" } });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(pieceAt(r.state, "e5")?.id).toBe("wp");
    expect(r.state.pieces.some((p) => p.id === "bt")).toBe(false);
    noOverlap(r.state);
  });
});

describe("заморозка", () => {
  function setup() {
    return createTestState(
      [
        { id: "wc", type: "commander", color: "white", square: "e1" },
        { id: "wm", type: "iceMage", color: "white", square: "c5" },
        { id: "wp", type: "pawn", color: "white", square: "a2" },
        { id: "bc", type: "commander", color: "black", square: "h8" },
        { id: "ba", type: "archer", color: "black", square: "e3" },
        { id: "bp", type: "pawn", color: "black", square: "h7" },
      ],
      { turn: "white", mana: { white: 10, black: 10 } },
    );
  }

  it("замороженная фигура пропускает ровно 1 свой ход; угроза на её следующий ход проецируется честно", () => {
    let s = setup();
    expect(isInCheck(s, "white", defaultCatalog)).toBe(true); // лучник e3 угрожает e1
    s = mustApply(s, {
      casts: [{ pieceId: "wm", abilityId: "freeze", target: "e3" }],
      move: { pieceId: "wp", to: "a3" },
    });
    // Ход белых выше легален только потому, что замороженный лучник пропускает
    // ближайший ход чёрных и угрозы на него не создаёт. Но честная проекция
    // (D9) смотрит на СЛЕДУЮЩИЙ ход атакующего: там лучник уже разморожен,
    // поэтому стояночный isInCheck снова true.
    expect(s.turn).toBe("black");
    expect(s.frozenThisTurn).toContain("ba");
    expect(isInCheck(s, "white", defaultCatalog)).toBe(true);
    expect(listMoves(s).some((m) => m.pieceId === "ba")).toBe(false);
    expect(listCasts(s).some((c) => c.pieceId === "ba")).toBe(false);
    const r = applyTurn(s, { casts: [], move: { pieceId: "ba", to: "d2" } });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe("FROZEN_PIECE");
    s = mustApply(s, { casts: [], move: { pieceId: "bp", to: "h6" } });
    // Ход белых: лучник уже пропустил свой ход и снова создаёт угрозы,
    // поэтому командир уходит из-под линии выстрела.
    s = mustApply(s, { casts: [], move: { pieceId: "wc", to: "d1" } });
    // Второй ход чёрных: лучник разморожен, может ходить, кастовать и угрожать.
    expect(s.frozenThisTurn).not.toContain("ba");
    expect(listMoves(s).some((m) => m.pieceId === "ba")).toBe(true);
    expect(listCasts(s).some((c) => c.pieceId === "ba")).toBe(true);
    expect(isSquareAttacked(s, "e1", "black", defaultCatalog)).toBe(true);
  });

  it("заморозка требует радиус 3", () => {
    const s = createTestState(
      [
        { id: "wc", type: "commander", color: "white", square: "a1" },
        { id: "wm", type: "iceMage", color: "white", square: "a8" },
        { id: "wp", type: "pawn", color: "white", square: "a2" },
        { id: "bc", type: "commander", color: "black", square: "h8" },
        { id: "bt", type: "pawn", color: "black", square: "h7" },
      ],
      { turn: "white", mana: { white: 10, black: 0 } },
    );
    expect(listCasts(s).some((c) => c.abilityId === "freeze")).toBe(false);
  });
});

describe("дыхание дракона", () => {
  const zones: Record<string, string[]> = {
    N: ["d5", "c6", "e6"],
    S: ["d3", "c2", "e2"],
    E: ["e4", "f3", "f5"],
    W: ["c4", "b3", "b5"],
  };

  for (const [dir, cells] of Object.entries(zones)) {
    it(`направление ${dir}: ровно 3 клетки зоны, враги уничтожены`, () => {
      const specs: Parameters<typeof createTestState>[0] = [
        { id: "wc", type: "commander", color: "white", square: "a1" },
        { id: "wd", type: "dragon", color: "white", square: "d4" },
        { id: "wp", type: "pawn", color: "white", square: "a2" },
        { id: "bc", type: "commander", color: "black", square: "h8" },
        { id: "out", type: "pawn", color: "black", square: "h7" },
        ...cells.map((square, i) => ({
          id: `z${i}`,
          type: "pawn",
          color: "black" as const,
          square,
        })),
      ];
      const s = createTestState(specs, { turn: "white", mana: { white: 10, black: 0 } });
      const r = applyTurn(s, {
        casts: [{ pieceId: "wd", abilityId: "breath", direction: dir as "N" }],
        move: { pieceId: "wp", to: "a3" },
      });
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      for (const sq of cells) expect(pieceAt(r.state, sq)).toBeUndefined();
      expect(piece(r.state, "out").square).toBe("h7");
      expect(piece(r.state, "wd").cooldowns["breath"]).toBe(5);
      noOverlap(r.state);
    });
  }

  it("игнорирует блокировку, щит поглощает, союзники не страдают", () => {
    const s = createTestState(
      [
        { id: "wc", type: "commander", color: "white", square: "a1" },
        { id: "wd", type: "dragon", color: "white", square: "d4" },
        { id: "wp", type: "pawn", color: "white", square: "a2" },
        { id: "wf", type: "pawn", color: "white", square: "c6" },
        { id: "bc", type: "commander", color: "black", square: "h8" },
        { id: "b1", type: "pawn", color: "black", square: "d5" },
        { id: "b2", type: "pawn", color: "black", square: "e6", shield: true },
      ],
      { turn: "white", mana: { white: 10, black: 0 } },
    );
    const r = applyTurn(s, {
      casts: [{ pieceId: "wd", abilityId: "breath", direction: "N" }],
      move: { pieceId: "wp", to: "a3" },
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(pieceAt(r.state, "d5")).toBeUndefined(); // убит, хотя «блокировал» зону
    expect(piece(r.state, "b2").square).toBe("e6"); // за ним — тоже поражён, но щит спас
    expect(piece(r.state, "b2").shield).toBe(false);
    expect(piece(r.state, "wf").square).toBe("c6"); // союзник в зоне не страдает
    noOverlap(r.state);
  });

  it("командир в зоне не умирает, но оказывается под шахом", () => {
    const s = createTestState(
      [
        { id: "wc", type: "commander", color: "white", square: "a1" },
        { id: "wd", type: "dragon", color: "white", square: "d4" },
        { id: "wp", type: "pawn", color: "white", square: "a2" },
        { id: "bc", type: "commander", color: "black", square: "d5" },
        { id: "bp", type: "pawn", color: "black", square: "h7" },
      ],
      { turn: "white", mana: { white: 10, black: 0 } },
    );
    const r = applyTurn(s, {
      casts: [{ pieceId: "wd", abilityId: "breath", direction: "N" }],
      move: { pieceId: "wp", to: "a3" },
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(piece(r.state, "bc").square).toBe("d5");
    expect(isInCheck(r.state, "black", defaultCatalog)).toBe(true);
    expect(r.state.status).toBe("ongoing");
    expect(r.events.some((e) => e.type === "check" && e.color === "black")).toBe(true);
    noOverlap(r.state);
  });

  it("все 4 направления всегда доступны (даже в пустую зону, D2)", () => {
    const s = createTestState(
      [
        { id: "wc", type: "commander", color: "white", square: "a1" },
        { id: "wd", type: "dragon", color: "white", square: "d4" },
        { id: "bc", type: "commander", color: "black", square: "h8" },
      ],
      { turn: "white", mana: { white: 10, black: 0 } },
    );
    const dirs = listCasts(s)
      .filter((c) => c.abilityId === "breath")
      .map((c) => c.direction)
      .sort();
    expect(dirs).toEqual(["E", "N", "S", "W"]);
  });
});

describe("стрелок: способность и обычное взятие", () => {
  const position = () =>
    createTestState(
      [
        { id: "wc", type: "commander", color: "white", square: "a1" },
        { id: "ws", type: "striker", color: "white", square: "e4" },
        { id: "bc", type: "commander", color: "black", square: "h8" },
        { id: "bp", type: "pawn", color: "black", square: "e6" },
        { id: "bp2", type: "pawn", color: "black", square: "d5" },
      ],
      { turn: "white", mana: { white: 5, black: 0 } },
    );

  it("обычным ходом стрелок берёт соседнюю фигуру", () => {
    const s = position();
    const moves = listMoves(s).filter((m) => m.pieceId === "ws");
    expect(moves.map((m) => m.to)).toContain("d5");
    const r=applyTurn(s,{casts:[],move:{pieceId:"ws",to:"d5"}});
    expect(r.ok).toBe(true);
    if(r.ok) expect(r.state.pieces.some(p=>p.id==="bp2")).toBe(false);
    // Ходы по 8 направлениям без взятия есть.
    expect(moves.map((m) => m.to)).toContain("d4");
    expect(moves.map((m) => m.to)).toContain("f4");
  });

  it("«Выстрел» убивает фигуру на дистанции 2 и тратит ману и КД", () => {
    const s = position();
    const r = applyTurn(s, {
      casts: [{ pieceId: "ws", abilityId: "shot", target: "e6" }],
      move: { pieceId: "ws", to: "d4" },
    });
    expect(r.ok, r.ok ? "" : r.error.code).toBe(true);
    if (!r.ok) return;
    expect(r.state.pieces.find((p) => p.id === "bp")).toBeUndefined();
    expect(r.state.pieces.find((p) => p.id === "ws")!.cooldowns["shot"]).toBe(2);
    expect(r.state.mana.white).toBe(4); // 5 − 1 (выстрел)
        // Фигура d5 осталась — обычным ходом её не тронули.
    expect(r.state.pieces.find((p) => p.id === "bp2")?.square).toBe("d5");
  });
});
