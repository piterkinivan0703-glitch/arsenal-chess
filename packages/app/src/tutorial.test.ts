import { describe, expect, it } from "vitest";
import { applyTurn, enumerateLegalTurns, listMoves, previewCasts } from "@arsenal/rules-engine";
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
  it("содержит 6 шагов с подсказками, целями и фазами", () => {
    // Было 8: «Кулдаун» удалён (КД объясняется в «Мане»), «Свободные касты»
    // объединены с «Маной» — каст выстрела и ход в одном ходу.
    expect(tutorialSteps).toHaveLength(6);
    expect(tutorialSteps.map((item) => item.id)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(tutorialSteps.some((item) => /кулдаун/i.test(item.title))).toBe(false);
    expect(tutorialSteps.some((item) => /свободные/i.test(item.title))).toBe(false);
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
          if (!phase.target || phase.target === "cmd-confirm") continue;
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

  it("шаг 4: засчитывается только каст+ход в одном ходу", () => {
    const s = step(4);
    const state = s.state!;
    const archer = state.pieces.find((piece) => piece.type === "archer")!;
    const pawn = state.pieces.find((piece) => piece.type === "pawn")!;
    const cast = { pieceId: archer.id, abilityId: "shot", target: pawn.square };
    const move = { pieceId: archer.id, to: "e5" as const };
    const turn: Turn = { casts: [cast], move };
    const result = applyTurn(state, turn);
    expect(result.ok, result.ok ? "" : result.error.code).toBe(true);
    if (!result.ok) return;
    // Каст списал ману, ход применён, шаг засчитан.
    // Выстрел лучника стоит 3 (было 2) — баланс task 29.
    expect(result.state.mana.white).toBe(state.mana.white - 3);
    expect(s.validate({ before: state, after: result.state, turn, events: result.events })).toBe(true);

    // Только каст без хода — шаг не пройден (старое поведение было отдельным этапом).
    const castOnly: Turn = {
      casts: [cast],
      move: { pieceId: state.pieces.find((piece) => piece.type === "commander")!.id, to: "a2" },
    };
    const castOnlyResult = applyTurn(state, castOnly);
    if (castOnlyResult.ok) {
      expect(
        s.validate({ before: state, after: castOnlyResult.state, turn: castOnly, events: castOnlyResult.events }),
      ).toBe(false);
    }
  });

  it("шаг 5: замена пехотинца на лучника укладывается в вес", () => {
    const task = step(5).builder!;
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

  it("шаг 6: заморозка защитника и мат драконом", () => {
    const s = step(6);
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

  it("этап 1 фаза 2 — ТОЛЬКО матующие ходы дракона (mate-moves)", () => {
    const item = step(1);
    expect(phaseAt(item, 1).mode).toBe("mate-moves");
    const marks = marksOf(1, 1);
    // Эталон — из движка: применяем каждый ход дракона и смотрим status.
    const dragon = item.state!.pieces.find((piece) => piece.type === "dragon")!;
    const mating = listMoves(item.state!)
      .filter((move) => move.pieceId === dragon.id)
      .filter((move) => {
        const result = applyTurn(item.state!, { casts: [], move });
        return result.ok && result.state.status === "checkmate";
      })
      .map((move) => move.to)
      .sort();
    // У чёрного командира h8 зажаты все поля, поэтому матующих ударов несколько.
    expect(mating.length).toBeGreaterThan(1);
    expect(marks).toEqual(mating);
    // Не-матующие ходы дракона в кольца не попадают.
    for (const square of ["g6", "f6", "f4", "f5", "h4", "d2", "d8"]) {
      expect(marks, `не-матующий ${square}`).not.toContain(square);
    }
    expect(marks).not.toContain("g5");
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

  it("этап 4: фаза 1 — только лучник d4; фаза 3 — ОДНО кольцо на цели d6", () => {
    expect(marksOf(4, 0)).toEqual(["d4"]);

    const marks = marksOf(4, 2);
    // Диапазон способности рисует сама доска (фиолетовые клетки), а кольцо —
    // только у настоящей цели. Раньше в marks уходил весь диапазон (24 клетки).
    expect(marks).toEqual(["d6"]);
    // Диапазон по-прежнему вычисляется, но не попадает в метки.
    const archer = step(4).state!.pieces.find((piece) => piece.type === "archer")!;
    expect(archer.square).toBe("d4");
  });

  it("этап 4 фаза 5 — после каста ходы лучника, а d6 больше не подсвечена", () => {
    const item = step(4);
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
    const marks = phaseMarks(item, 4, { state: after.state, pending: [], selected: null });
    for (const square of ["c3", "c5", "e3", "e5"]) expect(marks).toContain(square);
    // Пешки d6 на доске нет — подсветка гаснет сама.
    expect(marks).not.toContain("d6");
    expect(after.state.pieces.some((piece) => piece.square === "d6")).toBe(false);
  });

  it("этап 5: фаза drag&drop целится в клетку первого пехотинца", () => {
    const item = step(5);
    const task = item.builder!;
    const firstPawn = task.army.find((unit) => unit.type === "pawn")!;
    expect(task.targetSquare).toBe(firstPawn.square);
    expect(item.phases[1]!.mode).toBe("target-only");
    expect(item.phases[1]!.target).toBe(`square-${firstPawn.square}`);
    // Клетка, куда ставить лучника, — в стартовой зоне Янтаря (ряды 1–2).
    expect(Number(firstPawn.square[1])).toBeLessThanOrEqual(2);
  });

  it("этап 6: фаза 3 — только h6; после заморозки — только матующие ходы", () => {
    expect(marksOf(6, 2)).toEqual(["h6"]);

    const item = step(6);
    expect(phaseAt(item, 4).mode).toBe("mate-moves");
    const mage = item.state!.pieces.find((piece) => piece.type === "iceMage")!;
    const casts = [{ pieceId: mage.id, abilityId: "freeze", target: "h6" }];
    const frozen = previewCasts(item.state!, casts);
    expect("state" in frozen).toBe(true);
    if (!("state" in frozen)) return;
    // Касты уходят в phaseMarks как pending — так же, как в реальном Tutorial.
    const marks = phaseMarks(item, 4, { state: item.state!, pending: casts, selected: null });

    const dragon = item.state!.pieces.find((piece) => piece.type === "dragon")!;
    const mating = listMoves(frozen.state, [])
      .filter((move) => move.pieceId === dragon.id)
      .filter((move) => {
        const result = applyTurn(frozen.state, { casts: [], move });
        return result.ok && result.state.status === "checkmate";
      })
      .map((move) => move.to)
      .sort();
    expect(mating.length).toBeGreaterThan(1);
    expect(marks).toEqual(mating);
    // Не-матующие ходы дракона не подсвечены; свои фигуры — тоже.
    for (const square of ["g6", "f6", "f5", "d5", "d8"]) {
      expect(marks, `не-матующий ${square}`).not.toContain(square);
    }
    expect(marks).not.toContain("f4");
    expect(marks).not.toContain("f7");
  });

  it("hint фазы перекрывает hint шага и задаётся ключом i18n", () => {
    // Этап 1 — mate-moves: хинт про мат, а не про «любую подсвеченную клетку».
    expect(phaseAt(step(1), 1).hint).toBe("tutorial.mateMoves");
    // «Любая подсвеченная» осталась только в этапах 2 (все ходы коня).
    expect(phaseAt(step(2), 1).hint).toBe("tutorial.anyHighlightedSquare");
    expect(phaseAt(step(4), 2).hint).toBe("tutorial.rangeExplanation");
    expect(phaseAt(step(4), 4).hint).toBe("tutorial.anyPlayableSquare");
    // У первой фазы своего текста нет — показывается hint шага.
    expect(phaseAt(step(1), 0).hint).toBeUndefined();
  });

  it("фаза не уходит за границы шага (лишние клики безопасны)", () => {
    const item = step(2);
    expect(phaseAt(item, -3)).toBe(item.phases[0]);
    expect(phaseAt(item, 99)).toBe(item.phases[item.phases.length - 1]);
  });
});

describe("исправления прошлой партии", () => {
  const marksOf = (id: number, phase: number, overrides: { selected?: string | null } = {}) => {
    const item = step(id);
    return phaseMarks(item, phase, {
      state: item.state!,
      pending: [],
      selected: overrides.selected ?? null,
    });
  };

  it("баг 1 + mate-moves: этап 1 — только матующие ходы дракона", () => {
    const marks = marksOf(1, 1);
    // Матующие удары дракона (g7/g8/h5/h6) — ровно они в кольцах.
    expect(marks).toEqual(["g7", "g8", "h5", "h6"]);
    // Не-матующие ходы дракона (g6/f6/f4/f5/h4/d2/d8) в кольца не попадают.
    for (const square of ["g6", "f6", "f4", "f5", "h4", "d2", "d8"]) {
      expect(marks, `не-матующий ${square}`).not.toContain(square);
    }
    // Ходы командира f7, которых у дракона быть не может: e8/f8/e6.
    for (const square of ["e8", "f8", "e6"]) {
      expect(marks, `ход командира ${square}`).not.toContain(square);
    }
  });

  it("баг 1 + mate-moves: финал — только матующие ходы дракона", () => {
    const item = step(6);
    const mage = item.state!.pieces.find((piece) => piece.type === "iceMage")!;
    const casts = [{ pieceId: mage.id, abilityId: "freeze", target: "h6" }];
    const marks = phaseMarks(item, 4, { state: item.state!, pending: casts, selected: null });
    // После заморозки матуют g7/g8 (и взятие h6) — ровно они в кольцах.
    expect(marks).toEqual(["g7", "g8", "h6"]);
    // Командир f7 и маг f4 — свои фигуры, в метки попасть не могут.
    expect(marks).not.toContain("f7");
    expect(marks).not.toContain("f4");
    // Ходы командира e8/f8/e6 у дракона недостижимы.
    for (const square of ["e8", "f8", "e6"]) {
      expect(marks, `ход командира ${square}`).not.toContain(square);
    }
  });

  it("баг 1: без выбранной фигуры и без pieceSquare ходов нет вообще", () => {
    // Искусственная фаза all-moves без источника: раньше listMoves вернул бы
    // ходы ВСЕХ фигур текущего цвета, теперь — пусто.
    const item = step(2);
    const fake = {
      ...item,
      phases: [{ mode: "all-moves" as const, trigger: "square-selected" as const }],
    };
    expect(phaseMarks(fake, 0, { state: item.state!, pending: [], selected: null })).toEqual([]);
  });

  it("баг 2: range+target этапа 4 — ровно ОДНО кольцо, диапазон без меток", () => {
    const marks = marksOf(4, 2);
    expect(marks).toEqual(["d6"]);
    // Ни одной клетки диапазона (a4/g4/d1/d7/g7) в метках.
    for (const square of ["a4", "g4", "d1", "d7", "g7", "a1"]) {
      expect(marks).not.toContain(square);
    }
  });

  it("баг 2: range+target финала (заморозка) — кольцо только на h6", () => {
    const marks = marksOf(6, 2);
    expect(marks).toEqual(["h6"]);
  });

  it("баг 3: «Свободные касты» объединены с «Маной», шагов ровно 6", () => {
    expect(tutorialSteps).toHaveLength(6);
    expect(tutorialSteps.map((item) => item.id)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(tutorialSteps.some((item) => item.title === "Свободные касты")).toBe(false);
    // Этап 4 стал комбо: каст + ход лучником в одном ходу.
    const step4 = step(4);
    // Клик по клетке цели заклинания — это каст (cast-applied), а не ход
    // (square-selected): фаза 3 переключается кастом, фаза 4 — повторным
    // выбором лучника, фаза 5 — ВЫБОРОМ КЛЕТКИ хода (иначе она застревала и
    // хинт «можно пойти» висел после выбора), фаза 6 — подтверждением.
    expect(step4.phases.map((phase) => phase.trigger)).toEqual([
      "figure-selected",
      "ability-activated",
      "cast-applied",
      "figure-selected",
      "square-selected",
      "square-selected",
    ]);
  });
});
