import { describe, expect, it } from "vitest";
import { applyTurn, enumerateLegalTurns, previewCasts } from "@arsenal/rules-engine";
import type { GameState, Turn } from "@arsenal/rules-engine";
import { tutorialSteps } from "./tutorialSteps";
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
  it("содержит 8 шагов с подсказками и целями", () => {
    expect(tutorialSteps).toHaveLength(8);
    for (const item of tutorialSteps) {
      expect(item.hint.length).toBeGreaterThan(10);
      expect(item.target.length).toBeGreaterThan(0);
      expect(item.state || item.builder).toBeTruthy();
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

  it("шаг 5: ход другой фигурой уменьшает КД лучника", () => {
    const s = step(5);
    const state = s.state!;
    const archer = state.pieces.find((piece) => piece.type === "archer")!;
    const turn = firstValid(state, (candidate) => candidate.move.pieceId !== archer.id);
    const afterOwn = mustApply(state, turn);
    // Как в Tutorial: прокручиваем ответ соперника, чтобы КД тикнул.
    const reply = enumerateLegalTurns(afterOwn, 4)[0];
    expect(reply).toBeDefined();
    const after = reply ? mustApply(afterOwn, reply) : afterOwn;
    expect(
      s.validate({ before: state, after, turn, events: [] }),
    ).toBe(true);
    expect(after.pieces.find((piece) => piece.id === archer.id)?.cooldowns["shot"]).toBe(1);
  });

  it("шаг 6: каст и ход в одном ходу", () => {
    const s = step(6);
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

  it("шаг 7: замена пехотинца на лучника укладывается в вес", () => {
    const task = step(7).builder!;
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

  it("шаг 8: заморозка защитника и мат драконом", () => {
    const s = step(8);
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
