import { describe, expect, it } from "vitest";
import { applyTurn, enumerateLegalTurns, previewCasts } from "@arsenal/rules-engine";
import type { GameState, Turn } from "@arsenal/rules-engine";
import { phaseAt, phaseMarks, tutorialSteps } from "./tutorialSteps";
import { checkTutorialTargets } from "./tutorialHighlight";
import { renderTutorialTargets } from "./tutorialTargets";

/**
 * Проходим обучение «как игрок»: каждый шаг валидируется тем же движком,
 * что и в интерфейсе. Тест доказывает, что сценарий проходим до конца.
 */

const step = (id: number) => tutorialSteps.find((item) => item.id === id)!;

function mustApply(state: GameState, turn: Turn): GameState {
  const result = applyTurn(state, turn);
  if (!result.ok) throw new Error(`Ход отклонён: ${result.error.code}`);
  return result.state;
}

function firstValid(state: GameState, predicate: (turn: Turn) => boolean): Turn {
  const turn = enumerateLegalTurns(state).find(predicate);
  if (!turn) throw new Error("Подходящий ход не найден");
  return turn;
}

describe("сценарий обучения", () => {
  it("содержит 7 шагов с подсказками, целями и фазами", () => {
    // Этап «Кулдаун» удалён: КД объясняется в шаге «Мана» текстом подсказки,
    // а отдельный шаг про тикающий КД больше не нужен.
    expect(tutorialSteps).toHaveLength(7);
    expect(tutorialSteps.map((item) => item.id)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(tutorialSteps.some((item) => /кулдаун/i.test(item.title))).toBe(false);
    for (const item of tutorialSteps) {
      expect(item.hint.length).toBeGreaterThan(10);
      expect(item.target.length).toBeGreaterThan(0);
      expect(item.state || item.builder).toBeTruthy();
      expect(item.phases.length).toBeGreaterThan(0);
      // Первая фаза — стартовая точка шага: всегда с целью.
      expect(item.phases[0]!.trigger).toBeTruthy();
    }
  });

  it("у каждого шага цель и все watches есть в DOM шага (DOM-прогон)", () => {
    // Полный прогон: на каждом шаге нативный текст цели присутствует в разметке
    // текущего экрана — так ловится шаг, чья кнопка ещё не отрисована.
    const markup = renderTutorialTargets();
    for (const item of tutorialSteps) {
      // Экран шага: конструктор — только для шагов с заданием/карточкой каталога.
      const isBuilderStep = !!item.builder || item.target.startsWith("piece-card-");
      const screen = isBuilderStep ? markup.builder : markup.board;
      expect(checkTutorialTargets(screen, item), `шаг ${item.id}`).toEqual([]);
      // Цели фаз проверяем на той позиции, которая реально отрендерена:
      // в markup.board — только доска первого игрового шага, остальные шаги
      // проверяются ниже, на своих позициях (phaseMarks + mountBoard).
      if (!isBuilderStep && item.state === tutorialSteps.find((entry) => entry.state)!.state) {
        for (const phase of item.phases) {
          if (!phase.target) continue;
          expect(
            screen.includes(`data-tutorial-target="${phase.target}"`),
            `шаг ${item.id}: цель фазы ${phase.target}`,
          ).toBe(true);
        }
      }
    }
  });

  it("шаг 1: мат в 1 засчитывается", () => {
    const s = step(1);
    const state = s.state!;
    const turn = firstValid(state, (candidate) => {
      const next = applyTurn(state, candidate);
      return next.ok && next.state.status === "checkmate";
    });
    const result = applyTurn(state, turn);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(s.validate({ before: state, after: result.state, turn, events: result.events })).toBe(true);

    // Не-матовый ход не засчитывается.
    const quiet = firstValid(state, (candidate) => candidate.move.to !== turn.move.to);
    const quietResult = applyTurn(state, quiet);
    if (quietResult.ok) {
      expect(
        s.validate({ before: state, after: quietResult.state, turn: quiet, events: quietResult.events }),
      ).toBe(false);
    }
  });

  it("шаг 2: засчитывается только ход конём", () => {
    const s = step(2);
    const state = s.state!;
    const knight = state.pieces.find((piece) => piece.type === "knight")!;
    const knightTurn = firstValid(state, (turn) => turn.move.pieceId === knight.id);
    const knightResult = applyTurn(state, knightTurn);
    expect(knightResult.ok).toBe(true);
    if (!knightResult.ok) return;
    expect(
      s.validate({ before: state, after: knightResult.state, turn: knightTurn, events: knightResult.events }),
    ).toBe(true);

    const commander = state.pieces.find((piece) => piece.type === "commander")!;
    const commanderTurn = firstValid(state, (turn) => turn.move.pieceId === commander.id);
    const commanderResult = applyTurn(state, commanderTurn);
    if (commanderResult.ok) {
      expect(
        s.validate({
          before: state,
          after: commanderResult.state,
          turn: commanderTurn,
          events: commanderResult.events,
        }),
      ).toBe(false);
    }
  });

  it("шаг 3: нужно взятие с шахом", () => {
    const s = step(3);
    const state = s.state!;
    const turn = firstValid(state, (candidate) => {
      const next = applyTurn(state, candidate);
      return (
        next.ok &&
        next.events.some((event) => event.type === "capture") &&
        next.events.some((event) => event.type === "check")
      );
    });
    const result = applyTurn(state, turn);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(s.validate({ before: state, after: result.state, turn, events: result.events })).toBe(true);
  });

  it("шаг 4: выстрел лучника списывает ману", () => {
    const s = step(4);
    const state = s.state!;
    const archer = state.pieces.find((piece) => piece.type === "archer")!;
    const cast = {
      pieceId: archer.id,
      abilityId: "shot",
      target: state.pieces.find((piece) => piece.type === "pawn")!.square,
    };
    const pending = [cast];
    const preview = previewCasts(state, pending);
    expect("state" in preview).toBe(true);
    if (!("state" in preview)) return;
    expect(preview.state.mana.white).toBe(state.mana.white - 2);
    expect(
      s.validate({ before: state, after: preview.state, events: [], pendingCasts: pending }),
    ).toBe(true);
    // Пустой список кастов не проходит.
    expect(s.validate({ before: state, after: state, events: [], pendingCasts: [] })).toBe(false);
  });

  it("шаг 5: каст и ход в одном ходу", () => {
    const s = step(5);
    const state = s.state!;
    const turn = firstValid(state, (candidate) => candidate.casts.length >= 1);
    const result = applyTurn(state, turn);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(s.validate({ before: state, after: result.state, turn, events: result.events })).toBe(true);

    const plain = firstValid(state, (candidate) => candidate.casts.length === 0);
    const plainResult = applyTurn(state, plain);
    if (plainResult.ok) {
      expect(
        s.validate({ before: state, after: plainResult.state, turn: plain, events: plainResult.events }),
      ).toBe(false);
    }
  });

  it("шаг 6: замена пехотинца на лучника укладывается в вес", () => {
    const task = step(6).builder!;
    const base = task.army;
    expect(task.isValid(base)).toBe(false);

    // Добавили лучника, не убрав пехотинца — перевес.
    const overweight = [...base, { type: "archer", square: "h1" }];
    expect(task.isValid(overweight)).toBe(false);

    // Заменили одного пехотинца лучником.
    const replaced = base
      .filter((unit, index) => !(unit.type === "pawn" && index === base.findIndex((u) => u.type === "pawn")))
      .concat([{ type: "archer", square: "a2" }]);
    expect(replaced).toHaveLength(base.length);
    expect(task.isValid(replaced)).toBe(true);
  });

  it("шаг 7: заморозка защитника и мат драконом", () => {
    const s = step(7);
    const state = s.state!;
    const mage = state.pieces.find((piece) => piece.type === "iceMage")!;
    const dragon = state.pieces.find((piece) => piece.type === "dragon")!;
    const turn: Turn = {
      casts: [{ pieceId: mage.id, abilityId: "freeze", target: "h6" }],
      move: { pieceId: dragon.id, to: "g7" },
    };
    const result = applyTurn(state, turn);
    expect(result.ok, result.ok ? "" : result.error.code).toBe(true);
    if (!result.ok) return;
    expect(result.state.status).toBe("checkmate");
    expect(s.validate({ before: state, after: result.state, turn, events: result.events })).toBe(true);

    // Без заморозки защитник просто съедает дракона — мата нет.
    const withoutFreeze: Turn = { casts: [], move: { pieceId: dragon.id, to: "g7" } };
    const noFreeze = applyTurn(state, withoutFreeze);
    expect(noFreeze.ok).toBe(true);
    if (noFreeze.ok) {
      expect(noFreeze.state.status).toBe("ongoing");
      expect(s.validate({ before: state, after: noFreeze.state, turn: withoutFreeze, events: noFreeze.events })).toBe(false);
    }
  });
});

describe("динамические фазы: подсветка следует за действием игрока", () => {
  const marksOf = (id: number, phase: number, overrides: { selected?: string | null } = {}) => {
    const item = step(id);
    return phaseMarks(item, phase, {
      state: item.state!,
      pending: [],
      selected: overrides.selected ?? null,
    });
  };

  it("этап 1 фаза 1 — только дракон g5, без командиров f7/h8", () => {
    const marks = marksOf(1, 0);
    expect(marks).toContain("g5");
    expect(marks).not.toContain("f7");
    expect(marks).not.toContain("h8");
    expect(marks).toHaveLength(1);
  });

  it("этап 1 фаза 2 — все ходы дракона, включая матовый g8", () => {
    const marks = marksOf(1, 1);
    // Дракон g5: вертикаль g, горизонталь 5 и обе диагонали в пределах доски.
    for (const square of ["g6", "g7", "g8", "f6", "h6", "f4", "f5", "h4", "h5"]) {
      expect(marks, `ход ${square}`).toContain(square);
    }
    // Своих фигур и выходов за доску нет.
    expect(marks).not.toContain("g5");
    expect(marks).not.toContain("g9");
  });

  it("этап 2 фаза 2 — все три хода коня", () => {
    expect(marksOf(2, 1)).toEqual(["e2", "f3", "h3"]);
  });

  it("этап 3 фаза 2 — ТОЛЬКО f7, а не все ходы коня", () => {
    const marks = marksOf(3, 1);
    expect(marks).toEqual(["f7"]);
    // Прочие легальные ходы коня (f5/g4/g8) в этой фазе не подсвечены.
    for (const square of ["g8", "f5", "g4"]) expect(marks).not.toContain(square);
  });

  it("этап 4: фаза 1 — только лучник d4; фаза 3 — d6 и весь диапазон способности", () => {
    expect(marksOf(4, 0)).toEqual(["d4"]);

    const range = marksOf(4, 2);
    // Цель выстрела + фиолетовые клетки диапазона (8 направлений × 3).
    expect(range).toContain("d6");
    for (const square of ["a4", "g4", "d1", "d7", "g7", "a1"]) {
      expect(range, `диапазон ${square}`).toContain(square);
    }
    // Диапазон способности шире «клетки-цели»: у выстрела это все 24 клетки
    // на дистанции ≤ 3 по прямой/диагонали — ровно то, что рисует доска
    // партии (фиолетовые клетки). Это предупреждение и объясняет подсказка.
    expect(range).toHaveLength(24);
    // А вот клетки вне дистанции 3 и свои фигуры в диапазон не входят.
    expect(range).not.toContain("a8");
    expect(range).not.toContain("h1");
  });

  it("этап 5 фаза 4 — после каста ходы лучника, а d6 больше не подсвечена", () => {
    const item = step(5);
    // Пешка d6 уничтожена выстрелом — позиция для фазы «ходи лучником».
    const after = previewCasts(item.state!, [
      {
        pieceId: item.state!.pieces.find((piece) => piece.type === "archer")!.id,
        abilityId: "shot",
        target: "d6",
      },
    ]);
    expect("state" in after).toBe(true);
    if (!("state" in after)) return;
    const marks = phaseMarks(item, 3, { state: after.state, pending: [], selected: null });
    for (const square of ["c3", "c5", "e3", "e5"]) expect(marks).toContain(square);
    // Пешки d6 на доске нет — подсветка гаснет сама.
    expect(marks).not.toContain("d6");
    expect(after.state.pieces.some((piece) => piece.square === "d6")).toBe(false);
  });

  it("этап 6: фаза drag&drop целится в клетку первого пехотинца", () => {
    const item = step(6);
    const task = item.builder!;
    const firstPawn = task.army.find((unit) => unit.type === "pawn")!;
    expect(task.targetSquare).toBe(firstPawn.square);
    expect(item.phases[1]!.mode).toBe("target-only");
    expect(item.phases[1]!.target).toBe(`square-${firstPawn.square}`);
    // Клетка, куда ставить лучника, — в стартовой зоне Янтаря (ряды 1–2).
    expect(Number(firstPawn.square[1])).toBeLessThanOrEqual(2);
  });

  it("этап 7: фаза 3 — только h6; после заморозки — все ходы дракона", () => {
    expect(marksOf(7, 2)).toEqual(["h6"]);

    const item = step(7);
    const mage = item.state!.pieces.find((piece) => piece.type === "iceMage")!;
    const frozen = previewCasts(item.state!, [
      { pieceId: mage.id, abilityId: "freeze", target: "h6" },
    ]);
    expect("state" in frozen).toBe(true);
    if (!("state" in frozen)) return;
    const marks = phaseMarks(item, 4, { state: frozen.state, pending: [], selected: null });
    // Дракон g5: g6/g7/g8, f6, h6 (замороженный защитник), f5/f4, h5/h4 —
    // кроме клеток, занятых своими фигурами (f4 — маг, f7 — командир).
    for (const square of ["g6", "g7", "g8", "f6", "h6", "f5", "h5", "h4"]) {
      expect(marks, `ход ${square}`).toContain(square);
    }
    expect(marks).not.toContain("f4"); // свой маг
    expect(marks).not.toContain("f7"); // свой командир
  });

  it("hint фазы перекрывает hint шага и задаётся ключом i18n", () => {
    expect(phaseAt(step(1), 1).hint).toBe("tutorial.anyHighlightedSquare");
    expect(phaseAt(step(4), 2).hint).toBe("tutorial.rangeExplanation");
    expect(phaseAt(step(5), 3).hint).toBe("tutorial.anyPlayableSquare");
    // У первой фазы своего текста нет — показывается hint шага.
    expect(phaseAt(step(1), 0).hint).toBeUndefined();
  });

  it("фаза не уходит за границы шага (лишние клики безопасны)", () => {
    const item = step(2);
    expect(phaseAt(item, -3)).toBe(item.phases[0]);
    expect(phaseAt(item, 99)).toBe(item.phases[item.phases.length - 1]);
  });
});
