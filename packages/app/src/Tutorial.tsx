import { useCallback, useEffect, useRef, useState } from "react";
import { applyTurn, enumerateLegalTurns, previewCasts } from "@arsenal/rules-engine";
import type { ArmyUnit, Cast, Color, GameEvent, GameState, Move } from "@arsenal/rules-engine";
import Builder from "./Builder";
import Game from "./Game";
import TutorialOverlay from "./TutorialOverlay";
import { makePreset } from "./data";
import { tutorialSteps } from "./tutorialSteps";
import { trackEvent } from "./analytics";

/**
 * Интерактивное обучение: 8 шагов на реальном движке в режиме песочницы.
 * Шаг меняется только после валидации действия; ошибка — мягкий шейк и
 * повтор подсказки, без «провала».
 */

type Props = {
  onComplete: () => void;
  onSkip: () => void;
};

const firstState = (index: number): GameState | null => tutorialSteps[index]?.state ?? null;
const firstArmy = (index: number): ArmyUnit[] => tutorialSteps[index]?.builder?.army ?? [];

/** Лимит веса конструктора для шагов без задания (карточка каталога). */
const DEFAULT_BUILDER_LIMIT = 24;

/**
 * Шагу нужен конструктор: либо это шаг задания, либо шаг ссылается на карточку
 * каталога (`piece-card-*`). Второе гарантирует, что у подсветки всегда есть
 * видимая цель — кнопка/карточка отрисована в тот же момент, что и шаг.
 */
const needsBuilder = (item: typeof tutorialSteps[number] | undefined): boolean =>
  !!item && (!!item.builder || [item.target, ...(item.focus ?? [])].some((id) => id.startsWith("piece-card-")));

export default function Tutorial({ onComplete, onSkip }: Props) {
  const [index, setIndex] = useState(0);
  const step = tutorialSteps[index]!;
  const builder = needsBuilder(step);

  useEffect(() => {
    trackEvent("tutorial_step", { step: index + 1, total: tutorialSteps.length });
  }, [index]);

  const [game, setGame] = useState<GameState | null>(() => firstState(0));
  const [pending, setPending] = useState<Cast[]>([]);
  const [move, setMove] = useState<Move | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [targeting, setTargeting] = useState(false);
  const [events, setEvents] = useState<GameEvent[]>([]);
  const [previous, setPrevious] = useState<GameState | null>(null);
  const [captures, setCaptures] = useState(0);
  const [casts, setCasts] = useState(0);

  const [army, setArmy] = useState<ArmyUnit[]>(() => firstArmy(6));
  const [blackArmy] = useState<ArmyUnit[]>(() => makePreset("Классика", "black"));

  const [shakeKey, setShakeKey] = useState(0);
  const [hintKey, setHintKey] = useState(0);
  const [flash, setFlash] = useState<string | null>(null);

  const timer = useRef<number | null>(null);
  const advancing = useRef(false);

  useEffect(
    () => () => {
      if (timer.current) window.clearTimeout(timer.current);
    },
    [],
  );

  // Армия конструктора готовится ДО первого кадра шага, иначе палитра (и цель
  // подсветки `piece-card-*`) появится на кадр позже и spotlight «прыгнет».
  useEffect(() => {
    if (builder && step.builder) setArmy(step.builder.army);
  }, [builder, step]);

  const resetPosition = (nextIndex: number) => {
    const next = tutorialSteps[nextIndex];
    setGame(next?.state ?? null);
    setPending([]);
    setMove(null);
    setSelected(null);
    setTargeting(false);
    setEvents([]);
    setPrevious(null);
    setCaptures(0);
    setCasts(0);
    if (next?.builder) setArmy(next.builder.army);
  };

  const advance = () => {
    advancing.current = false;
    const next = index + 1;
    if (next >= tutorialSteps.length) {
      setFlash(null);
      onComplete();
      return;
    }
    setIndex(next);
    resetPosition(next);
    setFlash(null);
  };

  const succeed = () => {
    if (advancing.current) return;
    advancing.current = true;
    setFlash("Верно!");
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(advance, 750);
  };

  const retry = (message: string) => {
    setFlash(message);
    setShakeKey((key) => key + 1);
    setHintKey((key) => key + 1);
    if (timer.current) window.clearTimeout(timer.current);
    const restore = step.state;
    if (!restore) return;
    timer.current = window.setTimeout(() => {
      setGame(restore);
      setPending([]);
      setMove(null);
      setSelected(null);
      setTargeting(false);
    }, 420);
  };

  function commit() {
    if (!game || !move || advancing.current) return;
    const turn = { casts: pending, move };
    const result = applyTurn(game, turn);
    if (!result.ok) {
      retry(result.error.message);
      return;
    }
    setPrevious(game);
    setGame(result.state);
    setEvents(result.events);
    setCaptures((value) => value + result.events.filter((event) => event.type === "capture").length);
    setCasts((value) => value + result.events.filter((event) => event.type === "cast").length);
    setPending([]);
    setMove(null);
    setSelected(null);
    setTargeting(false);

    let after = result.state;
    const allEvents = [...result.events];
    // Шаг про КД: КД тикает в начале хода владельца, поэтому прокручиваем
    // ответ соперника — иначе уменьшение кулдауна не увидеть за один ход.
    if (step.autoReply && after.status === "ongoing") {
      const replies = enumerateLegalTurns(after, 4);
      const reply = replies[0];
      if (reply) {
        const next = applyTurn(after, reply);
        if (next.ok) {
          after = next.state;
          allEvents.push(...next.events);
        }
      }
    }

    const valid = step.validate({ before: game, after, turn, events: allEvents });
    if (valid) succeed();
    else retry("Не то действие — попробуй ещё раз");
  }

  function addCast(cast: Cast) {
    if (!game || advancing.current) return;
    const next = [...pending, cast];
    if (step.id === 4) {
      const preview = previewCasts(game, next);
      const after = "state" in preview ? preview.state : game;
      if (step.validate({ before: game, after, events: [], pendingCasts: next })) {
        setPending(next);
        setMove(null);
        setTargeting(false);
        succeed();
        return;
      }
    }
    setPending(next);
    setMove(null);
    setTargeting(false);
  }

  // Шаг конструктора: как только армия стала валидной — шаг засчитан.
  useEffect(() => {
    if (!step.builder || advancing.current) return;
    if (step.builder.isValid(army)) succeed();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [army, step]);

  // Смена армии в конструкторе на шаге задания. Стабильная ссылка, чтобы
  // палитра каталога перерисовывалась вместе с доской, а не после неё.
  const setTutorialArmy = useCallback((color: Color, units: ArmyUnit[]) => {
    if (color === "white") setArmy(units);
  }, []);

  return (
    <div className="tutorial-root">
      {builder ? (
        <Builder
          armies={{ white: army, black: blackArmy }}
          limit={step.builder?.limit ?? DEFAULT_BUILDER_LIMIT}
          side="white"
          setSide={() => undefined}
          setLimit={() => undefined}
          setArmy={setTutorialArmy}
          start={() => undefined}
        />
      ) : game ? (
        <Game
          game={game}
          pending={pending}
          move={move}
          selected={selected}
          targeting={targeting}
          lastEvents={events}
          previous={previous}
          captures={captures}
          castCount={casts}
          handoff={false}
          passEnabled={false}
          select={setSelected}
          setTargeting={setTargeting}
          addCast={addCast}
          removeCast={(indexToCut) => {
            setPending((list) => list.slice(0, indexToCut));
            setMove(null);
          }}
          chooseMove={setMove}
          clear={() => {
            setPending([]);
            setMove(null);
            setSelected(null);
            setTargeting(false);
          }}
          commit={commit}
          continueTurn={() => undefined}
          togglePass={() => undefined}
          exit={() => undefined}
          rematch={() => undefined}
          exitLabel=""
          hideExit
        />
      ) : null}

      <TutorialOverlay
        step={step}
        index={index}
        total={tutorialSteps.length}
        shakeKey={shakeKey}
        hintKey={hintKey}
        onSkip={onSkip}
      />

      {flash && (
        <div className={`tutorial-flash${flash === "Верно!" ? " ok" : ""}`} role="status">
          {flash}
        </div>
      )}

      {builder && step.builder && (
        <div className="tutorial-builder-status">
          {step.builder.progress(army)} · Задание: замени пехотинца на лучника, не превысив лимит веса.
        </div>
      )}
    </div>
  );
}
