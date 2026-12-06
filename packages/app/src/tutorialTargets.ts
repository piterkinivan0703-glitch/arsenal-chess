import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { GameState } from "@arsenal/rules-engine";
import Game from "./Game";
import Builder from "./Builder";
import { makePreset } from "./data";
import { tutorialSteps } from "./tutorialSteps";

/**
 * Разметка экранов обучения для самопроверки целей в тестах.
 *
 * Полный прогон обучения идёт через Tutorial, но серверный рендер не выполняет
 * эффекты; поэтому для каждого шага собираем разметку его экрана (доска или
 * конструктор) и проверяем, что все цели `data-tutorial-target` уже в DOM —
 * так ловится шаг, чья кнопка отрисовывается позже, чем показывается шаг.
 */

const noop = () => undefined;

function renderGame(state: GameState): string {
  return renderToStaticMarkup(
    createElement(Game, {
      game: state,
      pending: [],
      move: null,
      selected: null,
      targeting: false,
      lastEvents: [],
      previous: null,
      captures: 0,
      castCount: 0,
      handoff: false,
      passEnabled: false,
      select: noop,
      setTargeting: noop,
      addCast: noop,
      removeCast: noop,
      chooseMove: noop,
      clear: noop,
      commit: noop,
      continueTurn: noop,
      togglePass: noop,
      exit: noop,
      rematch: noop,
      hideExit: true,
    }),
  );
}

function renderBuilder(limit: number, units: ReturnType<typeof makePreset>): string {
  return renderToStaticMarkup(
    createElement(Builder, {
      armies: { white: units, black: makePreset("Классика", "black") },
      limit,
      side: "white",
      setSide: noop,
      setLimit: noop,
      setArmy: noop,
      start: noop,
    }),
  );
}

/** Разметка доски партии на позиции шага (первый игровой шаг). */
export function renderTutorialTargets(): { board: string; builder: string } {
  const boardStep = tutorialSteps.find((item) => item.state)!;
  const builderStep = tutorialSteps.find((item) => item.builder)!;
  return {
    board: renderGame(boardStep.state!),
    builder: renderBuilder(builderStep.builder!.limit, builderStep.builder!.army),
  };
}
