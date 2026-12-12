import { describe, expect, it } from "vitest";
import { defaultCatalog } from "@arsenal/catalog";
import type { Catalog } from "@arsenal/catalog";
import {
  applyTurn,
  createTestState,
  getStatus,
  isInCheck,
  legalTurnExists,
  listCasts,
  listMoves,
  serialize,
} from "./index";
import { mustApply, piece, pieceAt } from "./testUtils";

describe("лимит кастов и мана", () => {
  function twoStrikers(mana: number) {
    return createTestState(
      [
        { id: "wc", type: "commander", color: "white", square: "a1" },
        { id: "ws1", type: "striker", color: "white", square: "e4" },
        { id: "ws2", type: "striker", color: "white", square: "a4" },
        { id: "wp", type: "pawn", color: "white", square: "h2" },
        { id: "bc", type: "commander", color: "black", square: "h8" },
        { id: "b1", type: "pawn", color: "black", square: "e6" },
        { id: "b2", type: "pawn", color: "black", square: "a6" },
        { id: "bp", type: "pawn", color: "black", square: "h7" },
      ],
      { turn: "white", mana: { white: mana, black: 0 } },
    );
  }

  it("два каста за ход разрешены", () => {
    const s = twoStrikers(5);
    const r = applyTurn(s, {
      casts: [
        { pieceId: "ws1", abilityId: "shot", target: "e6" },
        { pieceId: "ws2", abilityId: "shot", target: "a6" },
      ],
      move: { pieceId: "wp", to: "h3" },
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(pieceAt(r.state, "e6")).toBeUndefined();
    expect(pieceAt(r.state, "a6")).toBeUndefined();
    expect(r.state.mana.white).toBe(3);
  });

  it("три каста отклоняются целиком", () => {
    const s = twoStrikers(10);
    const before = serialize(s);
    const r = applyTurn(s, {
      casts: [
        { pieceId: "ws1", abilityId: "shot", target: "e6" },
        { pieceId: "ws2", abilityId: "shot", target: "a6" },
        { pieceId: "ws1", abilityId: "shot", target: "e6" },
      ],
      move: { pieceId: "wp", to: "h3" },
    });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe("TOO_MANY_CASTS");
    expect(serialize(s)).toBe(before);
  });

  it("нехватка маны отклоняет каст; listCasts пуст при 0 маны", () => {
    const s = twoStrikers(0);
    expect(listCasts(s)).toEqual([]);
    const r = applyTurn(s, {
      casts: [{ pieceId: "ws1", abilityId: "shot", target: "e6" }],
      move: { pieceId: "wp", to: "h3" },
    });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe("INSUFFICIENT_MANA");
  });

  it("мана проверяется последовательно: второй каст без маны отклоняет весь ход", () => {
    const s = twoStrikers(1);
    const before = serialize(s);
    const r = applyTurn(s, {
      casts: [
        { pieceId: "ws1", abilityId: "shot", target: "e6" },
        { pieceId: "ws2", abilityId: "shot", target: "a6" },
      ],
      move: { pieceId: "wp", to: "h3" },
    });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe("INSUFFICIENT_MANA");
    expect(serialize(s)).toBe(before); // первый каст не применился
    expect(pieceAt(s, "e6")?.id).toBe("b1");
  });

  it("listCasts с двумя pending-кастами пуст", () => {
    const s = twoStrikers(10);
    const pending = [
      { pieceId: "ws1", abilityId: "shot", target: "e6" },
      { pieceId: "ws2", abilityId: "shot", target: "a6" },
    ];
    expect(listCasts(s, pending)).toEqual([]);
  });

  it("способность со стоимостью 0 работает без маны (фикстура каталога), КД всё равно ставится", () => {
    const fixture: Catalog = JSON.parse(JSON.stringify(defaultCatalog)) as Catalog;
    const striker = fixture.pieces.find((p) => p.type === "striker")!;
    striker.abilities[0]!.cost = 0;
    const s = createTestState(
      [
        { id: "wc", type: "commander", color: "white", square: "a1" },
        { id: "ws", type: "striker", color: "white", square: "e4" },
        { id: "wp", type: "pawn", color: "white", square: "a2" },
        { id: "bc", type: "commander", color: "black", square: "h8" },
        { id: "bt", type: "pawn", color: "black", square: "e6" },
      ],
      { turn: "white", mana: { white: 0, black: 0 }, catalog: fixture },
    );
    expect(listCasts(s, [], { catalog: fixture }).length).toBeGreaterThan(0);
    const r = applyTurn(
      s,
      {
        casts: [{ pieceId: "ws", abilityId: "shot", target: "e6" }],
        move: { pieceId: "wp", to: "a3" },
      },
      { catalog: fixture },
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(pieceAt(r.state, "e6")).toBeUndefined();
    expect(piece(r.state, "ws").cooldowns["shot"]).toBe(2);
  });
});

describe("атомарность хода", () => {
  // Белый командир e1; чёрный лучник e4 угрожает по файлу e, но линия закрыта
  // чёрной пешкой e3. Выстрел по пешке открывает линию — нужен закрывающий ход.
  function opener() {
    return createTestState(
      [
        { id: "wc", type: "commander", color: "white", square: "e1" },
        { id: "ws", type: "striker", color: "white", square: "c3" },
        { id: "wp", type: "pawn", color: "white", square: "a2" },
        { id: "bc", type: "commander", color: "black", square: "h8" },
        { id: "ba", type: "archer", color: "black", square: "e4" },
        { id: "bb", type: "pawn", color: "black", square: "e3" },
        { id: "bp", type: "pawn", color: "black", square: "h7" },
      ],
      { turn: "white", mana: { white: 10, black: 2 } },
    );
  }

  it("каст открыл командира, ход закрыл — легально", () => {
    const s = opener();
    expect(isInCheck(s, "white", defaultCatalog)).toBe(false);
    const r = applyTurn(s, {
      casts: [{ pieceId: "ws", abilityId: "shot", target: "e3" }],
      move: { pieceId: "wc", to: "d1" },
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(pieceAt(r.state, "e3")).toBeUndefined();
    expect(piece(r.state, "wc").square).toBe("d1");
  });

  it("в конце хода командир под боем — весь ход отклонён, состояние не изменилось", () => {
    const s = opener();
    const before = serialize(s);
    const r = applyTurn(s, {
      casts: [{ pieceId: "ws", abilityId: "shot", target: "e3" }],
      move: { pieceId: "wp", to: "a3" },
    });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe("COMMANDER_IN_CHECK");
    expect(serialize(s)).toBe(before);
    expect(pieceAt(s, "e3")?.id).toBe("bb"); // каст не применился
    expect(s.mana.white).toBe(10);
  });

  it("невалидный каст в середине отклоняет весь ход", () => {
    const s = createTestState(
      [
        { id: "wc", type: "commander", color: "white", square: "a1" },
        { id: "ws1", type: "striker", color: "white", square: "e4" },
        { id: "ws2", type: "striker", color: "white", square: "a4" },
        { id: "wp", type: "pawn", color: "white", square: "h2" },
        { id: "bc", type: "commander", color: "black", square: "h8" },
        { id: "b1", type: "pawn", color: "black", square: "e6" },
        { id: "b2", type: "pawn", color: "black", square: "a6" },
      ],
      { turn: "white", mana: { white: 10, black: 2 } },
    );
    const before = serialize(s);
    const r = applyTurn(s, {
      casts: [
        { pieceId: "ws1", abilityId: "shot", target: "e6" },
        { pieceId: "ws1", abilityId: "shot", target: "e6" }, // тот же стрелок: КД уже стоит
      ],
      move: { pieceId: "wp", to: "h3" },
    });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe("COOLDOWN_ACTIVE");
    expect(serialize(s)).toBe(before);
  });

  it("ход вражеской фигурой и ход замороженной отклоняются", () => {
    const s = opener();
    const r1 = applyTurn(s, { casts: [], move: { pieceId: "bp", to: "h6" } });
    expect(r1.ok).toBe(false);
    if (!r1.ok) expect(r1.error.code).toBe("WRONG_COLOR");
    const frozen = createTestState(
      [
        { id: "wc", type: "commander", color: "white", square: "a1" },
        { id: "wp", type: "pawn", color: "white", square: "a2", frozen: 1 },
        { id: "bc", type: "commander", color: "black", square: "h8" },
        { id: "bp", type: "pawn", color: "black", square: "h7" },
      ],
      { turn: "white", mana: { white: 0, black: 0 }, frozenThisTurn: ["wp"] },
    );
    const r2 = applyTurn(frozen, { casts: [], move: { pieceId: "wp", to: "a3" } });
    expect(r2.ok).toBe(false);
    if (!r2.ok) expect(r2.error.code).toBe("FROZEN_PIECE");
  });
});

describe("снятие шаха кастом", () => {
  it("убийство атакующего выстрелом снимает шах", () => {
    const s = createTestState(
      [
        { id: "wc", type: "commander", color: "white", square: "e1" },
        { id: "ws", type: "striker", color: "white", square: "c4" },
        { id: "wp", type: "pawn", color: "white", square: "a2" },
        { id: "bc", type: "commander", color: "black", square: "h8" },
        { id: "ba", type: "archer", color: "black", square: "e4" },
        { id: "bp", type: "pawn", color: "black", square: "h7" },
      ],
      { turn: "white", mana: { white: 10, black: 2 } },
    );
    expect(isInCheck(s, "white", defaultCatalog)).toBe(true);
    // Ход без каста не снимает шах:
    const bad = applyTurn(s, { casts: [], move: { pieceId: "wp", to: "a3" } });
    expect(bad.ok).toBe(false);
    const s2 = mustApply(s, {
      casts: [{ pieceId: "ws", abilityId: "shot", target: "e4" }],
      move: { pieceId: "wp", to: "a3" },
    });
    expect(pieceAt(s2, "e4")).toBeUndefined();
    expect(isInCheck(s2, "white", defaultCatalog)).toBe(false);
    expect(s2.status).toBe("ongoing");
  });

  it("заморозка атакующего снимает угрозу на его ближайший ход", () => {
    const s = createTestState(
      [
        { id: "wc", type: "commander", color: "white", square: "e1" },
        { id: "wm", type: "iceMage", color: "white", square: "c3" },
        { id: "wp", type: "pawn", color: "white", square: "a2" },
        { id: "bc", type: "commander", color: "black", square: "h8" },
        { id: "ba", type: "archer", color: "black", square: "e4" },
        { id: "bp", type: "pawn", color: "black", square: "h7" },
      ],
      { turn: "white", mana: { white: 10, black: 2 } },
    );
    expect(isInCheck(s, "white", defaultCatalog)).toBe(true);
    // Без каста тот же ход пешкой не снимает шах и отклоняется:
    const bad = applyTurn(s, { casts: [], move: { pieceId: "wp", to: "a3" } });
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.error.code).toBe("COMMANDER_IN_CHECK");
    // С заморозкой ход легален: лучник пропустит ближайший ход чёрных.
    const s2 = mustApply(s, {
      casts: [{ pieceId: "wm", abilityId: "freeze", target: "e4" }],
      move: { pieceId: "wp", to: "a3" },
    });
    expect(s2.status).toBe("ongoing");
    expect(s2.frozenThisTurn).toContain("ba");
    // Честная проекция (D9): на следующем после пропущенного ходу чёрных
    // лучник разморозится — стояночный isInCheck снова true. Снят был шах
    // ровно на тот ход, который лучник пропускает.
    expect(isInCheck(s2, "white", defaultCatalog)).toBe(true);
  });

  it("мат не объявляется, пока шах можно снять заморозкой атакующего", () => {
    // Командир a1 под шахом от лучника c3; все клетки отхода под боем,
    // обычных ходов нет. Единственное спасение — заморозка лучника магом d3
    // (радиус заморозки 2, c3 от d3 — 1 клетка).
    const position = (whiteMana: number) =>
      createTestState(
        [
          { id: "wc", type: "commander", color: "white", square: "a1" },
          { id: "wm", type: "iceMage", color: "white", square: "d3" },
          { id: "wp", type: "pawn", color: "white", square: "h2" },
          { id: "bc", type: "commander", color: "black", square: "h8" },
          { id: "ba", type: "archer", color: "black", square: "c3" },
          { id: "bb", type: "pawn", color: "black", square: "b3" },
          { id: "b0", type: "pawn", color: "black", square: "a2" },
        ],
        // Чёрным нужно ≥2 маны, чтобы лучник c3 честно угрожал (cost 3, доход +1).
        { turn: "white", mana: { white: whiteMana, black: 2 } },
      );
    const saved = position(10);
    expect(isInCheck(saved, "white", defaultCatalog)).toBe(true);
    expect(listMoves(saved)).toEqual([]); // без кастов спасения нет
    expect(legalTurnExists(saved)).toBe(true); // заморозка спасает
    expect(getStatus(saved)).toEqual({ status: "ongoing", winner: null });
    const s2 = mustApply(saved, {
      casts: [{ pieceId: "wm", abilityId: "freeze", target: "c3" }],
      move: { pieceId: "wp", to: "h3" },
    });
    expect(s2.status).toBe("ongoing");
    expect(s2.frozenThisTurn).toContain("ba");
    // Та же позиция без маны на заморозку — настоящий мат.
    const doomed = position(0);
    expect(legalTurnExists(doomed)).toBe(false);
    expect(getStatus(doomed)).toEqual({ status: "checkmate", winner: "black" });
  });

  it("мат только без учёта спасительных кастов НЕ объявляется", () => {
    // Командир a1 под шахом от лучника c3; все клетки отхода под боем,
    // обычных ходов нет, но стрелок c5 убивает лучника выстрелом.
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
      { turn: "white", mana: { white: 10, black: 2 } },
    );
    expect(isInCheck(s, "white", defaultCatalog)).toBe(true);
    expect(listMoves(s)).toEqual([]); // без кастов спасения нет
    expect(legalTurnExists(s)).toBe(true); // с кастом — есть
    expect(getStatus(s)).toEqual({ status: "ongoing", winner: null });
    const s2 = mustApply(s, {
      casts: [{ pieceId: "ws", abilityId: "shot", target: "c3" }],
      move: { pieceId: "wp", to: "h3" },
    });
    expect(s2.status).toBe("ongoing");
    expect(isInCheck(s2, "white", defaultCatalog)).toBe(false);
  });
});
