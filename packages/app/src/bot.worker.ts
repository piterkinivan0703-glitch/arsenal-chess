import { getBotMove } from "@arsenal/bot";
import type { BotLevel, BotMove } from "@arsenal/bot";
import type { GameState } from "@arsenal/rules-engine";

/** Запрос к воркеру: позиция, уровень и бюджет времени на ход. */
export interface BotWorkerRequest {
  state: GameState;
  level: BotLevel;
  timeLimitMs: number;
}

/** Ответ воркера: выбранный ход `{ casts, move }` или null, если ходов нет. */
export type BotWorkerResponse = BotMove | null;

/**
 * Воркер не дёргает DOM: только движок и поиск. Поэтому UI не фризит даже
 * на гроссмейстере с итеративным углублением.
 */
const workerScope = self as unknown as {
  onmessage: ((event: MessageEvent<BotWorkerRequest>) => void) | null;
  postMessage: (message: BotWorkerResponse) => void;
};

workerScope.onmessage = (event: MessageEvent<BotWorkerRequest>) => {
  const { state, level, timeLimitMs } = event.data;
  let turn: BotMove | null = null;
  try {
    turn = getBotMove(state, level, timeLimitMs);
  } catch {
    turn = null;
  }
  workerScope.postMessage(turn);
};
