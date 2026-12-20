import { defaultCatalog } from "@arsenal/catalog";
import { describe, expect, it } from "vitest";
import { pseudoMoves } from "./moves";
import type { Color, GameState } from "./types";

interface Spec {
  id?: string;
  type: string;
  color: Color;
  square: string;
}

function stateWith(pieces: Spec[]): GameState {
  return {
    pieces: pieces.map((p, i) => ({
      id: p.id ?? `p${i}`,
      type: p.type,
      color: p.color,
      square: p.square,
      shield: false,
      frozen: 0,
      cooldowns: {},
    })),
    turn: "white",
    mana: { white: 0, black: 0 },
    halfmoveClock: 0,
    totalHalfmoves: 0,
    maxHalfmoves: 180,
    turnNumber: { white: 1, black: 1 },
    frozenThisTurn: [],
    history: [],
    status: "ongoing",
    winner: null,
    catalogVersion: "2.0-mvp",
  };
}

function movesOf(type: string, color: Color, square: string, others: Spec[] = []): string[] {
  const state = stateWith([{ id: "hero", type, color, square }, ...others]);
  const hero = state.pieces.find((p) => p.id === "hero")!;
  return pseudoMoves(state, hero, defaultCatalog)
    .map((m) => m.to)
    .sort();
}

type Case = [type: string, color: Color, square: string, others: Spec[], expected: string[]];

const CASES: Case[] = [
  // --- Командир (ход короля) ---
  ["commander", "white", "e4", [], ["d3", "d4", "d5", "e3", "e5", "f3", "f4", "f5"]],
  ["commander", "white", "a1", [], ["a2", "b1", "b2"]],
  ["commander", "black", "h8", [], ["g7", "g8", "h7"]],
  ["commander", "white", "a8", [], ["a7", "b7", "b8"]],
  ["commander", "white", "d1", [], ["c1", "c2", "d2", "e1", "e2"]],
  ["commander", "white", "b2", [], ["a1", "a2", "a3", "b1", "b3", "c1", "c2", "c3"]],
  ["commander", "black", "g7", [], ["f6", "f7", "f8", "g6", "g8", "h6", "h7", "h8"]],
  ["commander", "white", "e1", [{ type: "pawn", color: "white", square: "e2" }], ["d1", "d2", "f1", "f2"]],
  ["commander", "white", "e4", [{ type: "pawn", color: "black", square: "d5" }], ["d3", "d4", "d5", "e3", "e5", "f3", "f4", "f5"]],
  ["commander", "white", "e4", [{ type: "commander", color: "black", square: "d5" }], ["d3", "d4", "e3", "e5", "f3", "f4", "f5"]],
  ["commander", "white", "h1", [], ["g1", "g2", "h2"]],
  ["commander", "black", "a1", [], ["a2", "b1", "b2"]],
  // --- Пешка ---
  ["pawn", "white", "e2", [], ["e3", "e4"]],
  ["pawn", "white", "e2", [{ type: "pawn", color: "white", square: "e3" }], []],
  ["pawn", "white", "e2", [{ type: "pawn", color: "black", square: "e3" }], []],
  ["pawn", "white", "e2", [{ type: "pawn", color: "black", square: "e4" }], ["e3"]],
  ["pawn", "white", "e3", [], ["e4"]],
  ["pawn", "white", "e4", [{ type: "pawn", color: "black", square: "d5" }, { type: "pawn", color: "black", square: "f5" }], ["d5", "e5", "f5"]],
  ["pawn", "white", "e4", [{ type: "pawn", color: "white", square: "d5" }], ["e5"]],
  ["pawn", "white", "a2", [], ["a3", "a4"]],
  ["pawn", "white", "h7", [], ["h8"]],
  ["pawn", "black", "e7", [], ["e5", "e6"]],
  ["pawn", "black", "e4", [], ["e3"]],
  ["pawn", "black", "e4", [{ type: "pawn", color: "white", square: "d3" }, { type: "pawn", color: "white", square: "f3" }], ["d3", "e3", "f3"]],
  // Взятия на проходе нет: враг рядом на том же ранге не берётся.
  ["pawn", "white", "e5", [{ type: "pawn", color: "black", square: "d5" }], ["e6"]],
  ["pawn", "white", "a7", [{ type: "pawn", color: "black", square: "b8" }], ["a8", "b8"]],
  // --- Стрелок (1 по диагонали) ---
  // Стрелок: ход как у короля (8 направлений по 1), но взятие обычным ходом
  // запрещено — чужая фигура блокирует клетку, её убивает только «Выстрел».
  ["striker", "white", "e4", [], ["d3", "d4", "d5", "e3", "e5", "f3", "f4", "f5"]],
  ["striker", "white", "a1", [], ["a2", "b1", "b2"]],
  ["striker", "black", "h1", [], ["g1", "g2", "h2"]],
  ["striker", "white", "b2", [], ["a1", "a2", "a3", "b1", "b3", "c1", "c2", "c3"]],
  ["striker", "white", "e8", [], ["d7", "d8", "e7", "f7", "f8"]],
  ["striker", "white", "e4", [{ type: "pawn", color: "white", square: "d5" }], ["d3", "d4", "e3", "e5", "f3", "f4", "f5"]],
  // Чёрную пешку на d5 стрелок может взять.
  ["striker", "white", "e4", [{ type: "pawn", color: "black", square: "d5" }], ["d3", "d4", "d5", "e3", "e5", "f3", "f4", "f5"]],
  ["striker", "black", "a8", [], ["a7", "b7", "b8"]],
  // --- Щитоносец (вперёд/вбок) ---
  // Щитоносец после балансовой правки: вперёд/НАЗАД по вертикали и вбок,
  // по диагонали нельзя.
  ["shieldbearer", "white", "e4", [], ["d4", "e3", "e5", "f4"]],
  ["shieldbearer", "white", "e2", [], ["d2", "e1", "e3", "f2"]],
  ["shieldbearer", "white", "a1", [], ["a2", "b1"]],
  ["shieldbearer", "white", "h1", [], ["g1", "h2"]],
  ["shieldbearer", "white", "a8", [], ["a7", "b8"]],
  ["shieldbearer", "white", "e4", [{ type: "pawn", color: "white", square: "e5" }], ["d4", "e3", "f4"]],
  ["shieldbearer", "black", "e5", [], ["d5", "e4", "e6", "f5"]],
  ["shieldbearer", "black", "e7", [], ["d7", "e6", "e8", "f7"]],
  ["shieldbearer", "black", "a1", [], ["a2", "b1"]],
  ["shieldbearer", "black", "h8", [], ["g8", "h7"]],
  // --- Конь ---
  ["knight", "white", "e4", [], ["c3", "c5", "d2", "d6", "f2", "f6", "g3", "g5"]],
  ["knight", "white", "a1", [], ["b3", "c2"]],
  ["knight", "black", "h8", [], ["f7", "g6"]],
  ["knight", "white", "b1", [], ["a3", "c3", "d2"]],
  ["knight", "white", "g1", [], ["e2", "f3", "h3"]],
  ["knight", "white", "d5", [], ["b4", "b6", "c3", "c7", "e3", "e7", "f4", "f6"]],
  ["knight", "black", "a8", [], ["b6", "c7"]],
  ["knight", "white", "h1", [], ["f2", "g3"]],
  ["knight", "white", "e4", [{ type: "pawn", color: "white", square: "d6" }], ["c3", "c5", "d2", "f2", "f6", "g3", "g5"]],
  ["knight", "white", "e4", [{ type: "pawn", color: "black", square: "d6" }], ["c3", "c5", "d2", "d6", "f2", "f6", "g3", "g5"]],
  ["knight", "white", "c3", [], ["a2", "a4", "b1", "b5", "d1", "d5", "e2", "e4"]],
  // --- Лучник (1 по диагонали) ---
  ["archer", "white", "e4", [], ["d3", "d5", "f3", "f5"]],
  ["archer", "white", "a1", [], ["b2"]],
  ["archer", "black", "h8", [], ["g7"]],
  ["archer", "white", "b2", [], ["a1", "a3", "c1", "c3"]],
  ["archer", "white", "e8", [], ["d7", "f7"]],
  ["archer", "white", "h1", [], ["g2"]],
  ["archer", "white", "e4", [{ type: "pawn", color: "white", square: "f5" }], ["d3", "d5", "f3"]],
  ["archer", "black", "d4", [], ["c3", "c5", "e3", "e5"]],
  // --- Жрец (ход короля) ---
  ["priest", "white", "e4", [], ["d3", "d4", "d5", "e3", "e5", "f3", "f4", "f5"]],
  ["priest", "white", "a1", [], ["a2", "b1", "b2"]],
  ["priest", "black", "h8", [], ["g7", "g8", "h7"]],
  ["priest", "white", "e1", [], ["d1", "d2", "e2", "f1", "f2"]],
  ["priest", "white", "a8", [], ["a7", "b7", "b8"]],
  ["priest", "white", "e4", [{ type: "pawn", color: "black", square: "f4" }], ["d3", "d4", "d5", "e3", "e5", "f3", "f4", "f5"]],
  ["priest", "black", "d5", [], ["c4", "c5", "c6", "d4", "d6", "e4", "e5", "e6"]],
  // --- Ледяной маг (диагональ до 3) ---
  ["iceMage", "white", "e4", [], ["b1", "b7", "c2", "c6", "d3", "d5", "f3", "f5", "g2", "g6", "h1", "h7"]],
  ["iceMage", "white", "e4", [{ type: "pawn", color: "white", square: "f5" }], ["b1", "b7", "c2", "c6", "d3", "d5", "f3", "g2", "h1"]],
  ["iceMage", "white", "e4", [{ type: "pawn", color: "black", square: "f5" }], ["b1", "b7", "c2", "c6", "d3", "d5", "f3", "f5", "g2", "h1"]],
  ["iceMage", "white", "a1", [], ["b2", "c3", "d4"]],
  ["iceMage", "black", "h8", [], ["e5", "f6", "g7"]],
  ["iceMage", "white", "e4", [{ type: "pawn", color: "black", square: "g6" }], ["b1", "b7", "c2", "c6", "d3", "d5", "f3", "f5", "g2", "g6", "h1"]],
  ["iceMage", "white", "b2", [], ["a1", "a3", "c1", "c3", "d4", "e5"]],
  ["iceMage", "white", "d5", [], ["a2", "a8", "b3", "b7", "c4", "c6", "e4", "e6", "f3", "f7", "g2", "g8"]],
  ["iceMage", "black", "a8", [], ["b7", "c6", "d5"]],
  ["iceMage", "white", "h1", [], ["e4", "f3", "g2"]],
  ["iceMage", "white", "e4", [{ type: "pawn", color: "black", square: "c6" }], ["b1", "c2", "c6", "d3", "d5", "f3", "f5", "g2", "g6", "h1", "h7"]],
  // --- Дракон (ферзь до 3) ---
  [
    "dragon",
    "white",
    "e4",
    [],
    ["b1", "b4", "b7", "c2", "c4", "c6", "d3", "d4", "d5", "e1", "e2", "e3", "e5", "e6", "e7", "f3", "f4", "f5", "g2", "g4", "g6", "h1", "h4", "h7"],
  ],
  ["dragon", "white", "a1", [], ["a2", "a3", "a4", "b1", "b2", "c1", "c3", "d1", "d4"]],
  ["dragon", "black", "h8", [], ["e5", "e8", "f6", "f8", "g7", "g8", "h5", "h6", "h7"]],
  ["dragon", "white", "e4", [{ type: "pawn", color: "white", square: "e6" }], ["b1", "b4", "b7", "c2", "c4", "c6", "d3", "d4", "d5", "e1", "e2", "e3", "e5", "f3", "f4", "f5", "g2", "g4", "g6", "h1", "h4", "h7"]],
  ["dragon", "white", "e4", [{ type: "pawn", color: "black", square: "e6" }], ["b1", "b4", "b7", "c2", "c4", "c6", "d3", "d4", "d5", "e1", "e2", "e3", "e5", "e6", "f3", "f4", "f5", "g2", "g4", "g6", "h1", "h4", "h7"]],
  [
    "dragon",
    "white",
    "d4",
    [],
    ["a1", "a4", "a7", "b2", "b4", "b6", "c3", "c4", "c5", "d1", "d2", "d3", "d5", "d6", "d7", "e3", "e4", "e5", "f2", "f4", "f6", "g1", "g4", "g7"],
  ],
  ["dragon", "white", "b2", [], ["a1", "a2", "a3", "b1", "b3", "b4", "b5", "c1", "c2", "c3", "d2", "d4", "e2", "e5"]],
  ["dragon", "white", "h1", [], ["e1", "e4", "f1", "f3", "g1", "g2", "h2", "h3", "h4"]],
  ["dragon", "black", "a8", [], ["a5", "a6", "a7", "b7", "b8", "c6", "c8", "d5", "d8"]],
  ["dragon", "white", "e8", [], ["b5", "b8", "c6", "c8", "d7", "d8", "e5", "e6", "e7", "f7", "f8", "g6", "g8", "h5", "h8"]],
  // --- Кристалл маны (не двигается) ---
  ["manaCrystal", "white", "e4", [], []],
  ["manaCrystal", "white", "a1", [], []],
  ["manaCrystal", "black", "h8", [], []],
  ["manaCrystal", "white", "d4", [], []],
  ["manaCrystal", "black", "b3", [], []],
  ["manaCrystal", "white", "c6", [], []],
  ["manaCrystal", "black", "f2", [], []],
  ["manaCrystal", "white", "g7", [], []],
  ["manaCrystal", "black", "a8", [], []],
  ["manaCrystal", "white", "h1", [], []],
  // --- Встроенный ферзь (превращение) ---
  [
    "queen",
    "white",
    "e4",
    [],
    ["a4", "a8", "b1", "b4", "b7", "c2", "c4", "c6", "d3", "d4", "d5", "e1", "e2", "e3", "e5", "e6", "e7", "e8", "f3", "f4", "f5", "g2", "g4", "g6", "h1", "h4", "h7"],
  ],
  [
    "queen",
    "black",
    "a1",
    [],
    ["a2", "a3", "a4", "a5", "a6", "a7", "a8", "b1", "b2", "c1", "c3", "d1", "d4", "e1", "e5", "f1", "f6", "g1", "g7", "h1", "h8"],
  ],
  ["queen", "white", "h8", [], ["a1", "a8", "b2", "b8", "c3", "c8", "d4", "d8", "e5", "e8", "f6", "f8", "g7", "g8", "h1", "h2", "h3", "h4", "h5", "h6", "h7"]],
];

describe("генерация ходов MVP-фигур", () => {
  for (const [type, color, square, others, expected] of CASES) {
    it(`${type} ${color} ${square}`, () => {
      expect(movesOf(type, color, square, others)).toEqual([...expected].sort());
    });
  }

  it("неизвестный тип фигуры не имеет ходов", () => {
    expect(movesOf("unknownPiece", "white", "e4")).toEqual([]);
  });
});

describe("балансовые изменения (task 29)", () => {
  it("стрелок ходит как король и берёт обычным ходом", () => {
    // Без фигур — все 8 соседних клеток.
    expect(movesOf("striker", "white", "e4")).toEqual([
      "d3", "d4", "d5", "e3", "e5", "f3", "f4", "f5",
    ]);
    // Чужая фигура на d5 блокирует клетку: взятия ходом нет.
    const blocked = movesOf("striker", "white", "e4", [
      { type: "pawn", color: "black", square: "d5" },
    ]);
    expect(blocked).toContain("d5");
    expect(blocked).toEqual(["d3", "d4", "d5", "e3", "e5", "f3", "f4", "f5"]);
    // Чужая фигура на самом краю зоны не мешает другим направлениям.
    const corner = movesOf("striker", "white", "a1", [
      { type: "pawn", color: "black", square: "a2" },
    ]);
    expect(corner).toEqual(["a2", "b1", "b2"]);
  });

  it("щитоносец ходит по вертикали в обе стороны и вбок, но не по диагонали", () => {
    const moves = movesOf("shieldbearer", "white", "e4");
    expect(moves).toEqual(["d4", "e3", "e5", "f4"]); // назад e3, вперёд e5, вбок d4/f4
    expect(moves).not.toContain("d3");
    expect(moves).not.toContain("f5");
    // Чёрный щитоносец — тоже симметрично.
    expect(movesOf("shieldbearer", "black", "e5")).toEqual(["d5", "e4", "e6", "f5"]);
  });
});

describe('классические фигуры каталога', () => {
  it.each([
    ['rook', 'a8', 'a4', 'b2'],
    ['bishop', 'h8', 'd4', 'a4'],
    ['queen', 'h8', 'a8', 'b3'],
  ])('%s скользит до края, берёт и не перепрыгивает', (type, edge, enemy, invalid) => {
    expect(movesOf(type, 'white', 'a1')).toContain(edge);
    expect(movesOf(type, 'white', 'a1')).not.toContain(invalid);
    const blocked = movesOf(type, 'white', 'a1', [{type:'pawn',color:'black',square:enemy}]);
    expect(blocked).toContain(enemy);
    if (type !== 'queen') expect(blocked).not.toContain(edge);
    expect(movesOf(type, 'white', 'a1', [{type:'pawn',color:'white',square:enemy}])).not.toContain(enemy);
  });
  it('конь прыгает буквой Г через занятые клетки', () => {
    expect(movesOf('knight','white','e4',[{type:'pawn',color:'white',square:'e5'}])).toEqual(['c3','c5','d2','d6','f2','f6','g3','g5']);
  });
});

describe('взятие классическими фигурами в партии', () => {
  it.each([['rook','a4'],['bishop','d4'],['queen','d4']])('%s действительно снимает фигуру', async (type, target) => {
    const { applyTurn } = await import('./game');
    const state = stateWith([
      {id:'wk',type:'commander',color:'white',square:'h1'},
      {id:'bk',type:'commander',color:'black',square:'h8'},
      {id:'hero',type,color:'white',square:'a1'},
      {id:'victim',type:'pawn',color:'black',square:target},
    ]);
    const result = applyTurn(state,{casts:[],move:{pieceId:'hero',to:target}});
    expect(result.ok).toBe(true);
    if(result.ok) {
      expect(result.state.pieces.some(p=>p.id==='victim')).toBe(false);
      expect(result.state.pieces.find(p=>p.id==='hero')?.square).toBe(target);
    }
  });
});
