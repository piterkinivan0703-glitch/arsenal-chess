import { getBotMove } from "@arsenal/bot";
import type { BotLevel, BotMove } from "@arsenal/bot";
import type { GameState } from "@arsenal/rules-engine";

/** Запрос к воркеру: позиция, уровень и бюджет времени на ход. */
export interface BotWorkerRequest {
  state: GameState;
  level: BotLevel;
  timeLimitMs: number;
}

/** Ответ воркера: ход бота (или null, если ходов нет) и потраченное время. */
export interface BotWorkerResponse {
  turn: BotMove | null;
  level: BotLevel;
  elapsedMs: number;
}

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
  const started = Date.now();
  let turn: BotMove | null = null;
  try {
    turn = getBotMove(state, level, timeLimitMs);
  } catch {
    turn = null;
  }
  workerScope.postMessage({ turn, level, elapsedMs: Date.now() - started });
};
