import { describe, expect, it } from "vitest";
import { applyTurn, createTestState, listMoves } from "./index";
import { mustApply, piece } from "./testUtils";

describe("пешка в партии", () => {
  it("двойной ход только с начального ранга", () => {
    const s = createTestState(
      [
        { id: "wc", type: "commander", color: "white", square: "e1" },
        { id: "wp", type: "pawn", color: "white", square: "a3" },
        { id: "bc", type: "commander", color: "black", square: "e8" },
        { id: "bp", type: "pawn", color: "black", square: "h7" },
      ],
      { turn: "white", mana: { white: 0, black: 0 } },
    );
    const targets = listMoves(s).filter((m) => m.pieceId === "wp").map((m) => m.to);
    expect(targets).toEqual(["a4"]); // a5 недоступна: пешка не на начальном ранге
  });

  it("двойной ход блокируется фигурой на промежуточной клетке", () => {
    const s = createTestState(
      [
        { id: "wc", type: "commander", color: "white", square: "e1" },
        { id: "wp", type: "pawn", color: "white", square: "a2" },
        { id: "wb", type: "pawn", color: "white", square: "a3" },
        { id: "bc", type: "commander", color: "black", square: "e8" },
      ],
      { turn: "white", mana: { white: 0, black: 0 } },
    );
    expect(listMoves(s).filter((m) => m.pieceId === "wp")).toEqual([]);
  });

  it("превращение ходом на последний ранг: событие и ходы ферзя", () => {
    let s = createTestState(
      [
        { id: "wc", type: "commander", color: "white", square: "e1" },
        { id: "wp", type: "pawn", color: "white", square: "a7" },
        { id: "bc", type: "commander", color: "black", square: "g8" },
        { id: "bp", type: "pawn", color: "black", square: "h7" },
      ],
      { turn: "white", mana: { white: 0, black: 0 } },
    );
    const r = applyTurn(s, { casts: [], move: { pieceId: "wp", to: "a8" } });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(piece(r.state, "wp").type).toBe("queen");
    expect(r.events.some((e) => e.type === "promotion" && e.pieceId === "wp")).toBe(true);
    // Новый ферзь даёт шах по 8-му рангу — чёрный командир уходит.
    s = mustApply(r.state, { casts: [], move: { pieceId: "bc", to: "g7" } });
    // Ферзь ходит на любую дальность: с a8 доступна, например, клетка a3 и h1.
    const targets = listMoves(s).filter((m) => m.pieceId === "wp").map((m) => m.to);
    expect(targets).toContain("a3");
    expect(targets).toContain("h1");
    s = mustApply(s, { casts: [], move: { pieceId: "wp", to: "a3" } });
    expect(piece(s, "wp").square).toBe("a3");
    expect(piece(s, "wp").type).toBe("queen");
  });

  it("превращение взятием на последний ранг", () => {
    const s = createTestState(
      [
        { id: "wc", type: "commander", color: "white", square: "e1" },
        { id: "wp", type: "pawn", color: "white", square: "b7" },
        { id: "bc", type: "commander", color: "black", square: "g8" },
        { id: "bt", type: "pawn", color: "black", square: "a8" },
        { id: "bp", type: "pawn", color: "black", square: "h7" },
      ],
      { turn: "white", mana: { white: 0, black: 0 } },
    );
    const s2 = mustApply(s, { casts: [], move: { pieceId: "wp", to: "a8" } });
    expect(piece(s2, "wp").type).toBe("queen");
    expect(s2.pieces.some((p) => p.id === "bt")).toBe(false);
  });

  it("взятия на проходе нет: после двойного хода врага диагональ на пустую клетку недоступна", () => {
    let s = createTestState(
      [
        { id: "wc", type: "commander", color: "white", square: "e1" },
        { id: "wp", type: "pawn", color: "white", square: "e5" },
        { id: "bc", type: "commander", color: "black", square: "e8" },
        { id: "bp", type: "pawn", color: "black", square: "f7" },
      ],
      { turn: "black", mana: { white: 0, black: 0 } },
    );
    s = mustApply(s, { casts: [], move: { pieceId: "bp", to: "f5" } }); // двойной ход
    const targets = listMoves(s).filter((m) => m.pieceId === "wp").map((m) => m.to);
    expect(targets).toContain("e6");
    expect(targets).not.toContain("f6"); // en passant не существует
  });

  it("чёрная пешка превращается на первом ранге", () => {
    const s = createTestState(
      [
        { id: "wc", type: "commander", color: "white", square: "e8" },
        { id: "wp", type: "pawn", color: "white", square: "h2" },
        { id: "bc", type: "commander", color: "black", square: "g1" },
        { id: "bp", type: "pawn", color: "black", square: "a2" },
      ],
      { turn: "black", mana: { white: 0, black: 0 } },
    );
    const s2 = mustApply(s, { casts: [], move: { pieceId: "bp", to: "a1" } });
    expect(piece(s2, "bp").type).toBe("queen");
  });
});

describe('выбор превращения', () => {
  it.each(['bishop','knight','rook','queen'] as const)('превращает пешку в %s и меняет её ходы', type => {
    const state=createTestState([{id:'wc',type:'commander',color:'white',square:'h1'},{id:'wp',type:'pawn',color:'white',square:'d7'},{id:'bc',type:'commander',color:'black',square:'h8'}]);
    const result=applyTurn(state,{casts:[],move:{pieceId:'wp',to:'d8',promotionPiece:type}});
    expect(result.ok).toBe(true);if(!result.ok)return;
    expect(piece(result.state,'wp').type).toBe(type);
    expect(result.events).toContainEqual({type:'promotion',pieceId:'wp',from:'pawn',to:type});
    const forWhite={...result.state,status:'ongoing' as const,turn:'white' as const};
    const targets=listMoves(forWhite).filter(m=>m.pieceId==='wp').map(m=>m.to);
    if(type==='knight') { expect(targets).toContain('e6'); expect(targets).not.toContain('d5'); }
    if(type==='bishop') { expect(targets).toContain('a5'); expect(targets).not.toContain('d5'); }
    if(type==='rook') { expect(targets).toContain('d5'); expect(targets).not.toContain('a5'); }
    if(type==='queen') { expect(targets).toContain('d5'); expect(targets).toContain('a5'); }
  });
  it('отклоняет неизвестный тип и сохраняет ферзя по умолчанию',()=>{
    const state=createTestState([{id:'wc',type:'commander',color:'white',square:'h1'},{id:'wp',type:'pawn',color:'white',square:'d7'},{id:'bc',type:'commander',color:'black',square:'h8'}]);
    expect(applyTurn(state,{casts:[],move:{pieceId:'wp',to:'d8',promotionPiece:'dragon' as never}}).ok).toBe(false);
    const result=applyTurn(state,{casts:[],move:{pieceId:'wp',to:'d8'}});expect(result.ok).toBe(true);
    if(result.ok)expect(piece(result.state,'wp').type).toBe('queen');
  });
});
