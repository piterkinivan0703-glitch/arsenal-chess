import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { applyTurn, enumerateLegalTurns } from "@arsenal/rules-engine";
import type { ArmyUnit, Cast, Color, GameEvent, GameState, Move } from "@arsenal/rules-engine";
import Builder from "./Builder";
import Game from "./Game";
import TutorialOverlay from "./TutorialOverlay";
import { makePreset } from "./data";
import { isBuilderReplacement, phaseAt, phaseMarks, tutorialSteps } from "./tutorialSteps";
import type { TutorialPhase, TutorialTriggerEvent } from "./tutorialSteps";
import { trackEvent } from "./analytics";

/**
 * Интерактивное обучение: 7 шагов на реальном движке в режиме песочницы.
 *
 * Шаг больше не статичен: внутри шага есть ФАЗЫ (tutorialSteps.ts), и каждая
 * фаза переключается действием игрока — выбрал фигуру, нажал способность,
 * кликнул клетку, нажал кнопку, применил каст. Подсветка считается по
 * текущей фазе: только дракон → все ходы дракона → «Подтвердить ход».
 *
 * Шаг меняется только после валидации действия; ошибка — мягкий шейк и
 * повтор подсказки, без «провала».
 */

type Props = {
  onComplete: () => void;
  onSkip: () => void;
  /**
   * Стартовый шаг (0-based). Только для тестов: прод всегда начинает с 1-го
   * шага (значение по умолчанию), пользователь не может «перескочить» обучение.
   */
  startAt?: number;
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
  !!item &&
  (!!item.builder ||
    [item.target, ...item.phases.map((phase) => phase.target ?? "")].some((id) =>
      id.startsWith("piece-card-"),
    ));

/** Последняя фаза шага — «висящая» цель ошибки (куда ставить лучника и т.п.). */
const lastPhase = (step: typeof tutorialSteps[number]): TutorialPhase =>
  phaseAt(step, step.phases.length - 1);

export default function Tutorial({ onComplete, onSkip, startAt = 0 }: Props) {
  const [index, setIndex] = useState(startAt);
  const step = tutorialSteps[index]!;
  const builder = needsBuilder(step);

  const [phaseIndex, setPhaseIndex] = useState(0);
  const [builderSelected, setBuilderSelected] = useState(false);
  const [builderNudge, setBuilderNudge] = useState(false);
  const onBuilderSelectionChange = useCallback((value: boolean) => { setBuilderSelected(value); if (!value) setPhaseIndex(0); }, []);

  useEffect(() => {
    trackEvent("tutorial_step", { step: index + 1, total: tutorialSteps.length });
  }, [index]);

  const [game, setGame] = useState<GameState | null>(() => firstState(startAt));
  const [pending, setPending] = useState<Cast[]>([]);
  const [move, setMove] = useState<Move | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [targeting, setTargeting] = useState(false);
  const [events, setEvents] = useState<GameEvent[]>([]);
  const [previous, setPrevious] = useState<GameState | null>(null);
  const [captures, setCaptures] = useState(0);
  const [casts, setCasts] = useState(0);

  const [army, setArmy] = useState<ArmyUnit[]>(() => firstArmy(startAt));
  const [blackArmy] = useState<ArmyUnit[]>(() => makePreset("Классика", "black"));

  const [shakeKey, setShakeKey] = useState(0);
  const [hintKey, setHintKey] = useState(0);
  const [flash, setFlash] = useState<string | null>(null);
  /**
   * Ошибка фазы: неправильная фигура/клетка. Подсветка возвращается на цель
   * задания, подсказка уточняет, что нужно сделать (шаг «Конструктор»:
   * «Поставь лучника на клетку a2»).
   */
  const [phaseError, setPhaseError] = useState<string | null>(null);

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
    setPhaseIndex(0);
    setBuilderSelected(false);
    setBuilderNudge(false);
    setPhaseError(null);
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
      setPhaseIndex(0);
      setPhaseError(null);
    }, 420);
  };

  /**
   * Переход к фазе по триггеру. Фаза меняется только вперёд: повторное
   * действие на уже открытой фазе ничего не ломает (игрок может передумать
   * и выбрать другую фигуру — подсветка снова станет фазой выбора).
   */
  const advancePhase = (event: TutorialTriggerEvent) => {
    const current = phaseAt(step, phaseIndex);
    if (current.trigger !== event.type) return;
    if (phaseIndex >= step.phases.length - 1) return;
    setPhaseIndex((value) => Math.min(value + 1, step.phases.length - 1));
    setPhaseError(null);
  };

  /**
   * Клик по фигуре на доске: смена выбора — начало шага.
   *
   * Важно: в фазе all-moves выбор фигуры НЕ должен двигать фазу. Там игрок уже
   * выбрал фигуру (иначе ходов бы не было), а клик по другой фигуре — это лишь
   * смена объекта подсветки. Иначе фаза «покажи ходы» перескакивала бы на
   * «Подтвердить ход» без выбора клетки — ровно тот баг, когда хинт «можно
   * пойти» висел, а подтверждение уже стояло.
   */
  const handleSelect = useCallback(
    (id: string | null) => {
      setSelected(id);
      setPhaseError(null);
      if (!id) return;
      if (phaseAt(step, phaseIndex).mode === "all-moves") return;
      // Игрок кликнул фигуру, когда подсказка этого и ждала, — следующая фаза.
      advancePhase({ type: "figure-selected", pieceId: id });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [phaseIndex, step],
  );

  /**
   * Клик по клетке доски — клетка хода выбрана, переходим к подтверждению.
   *
   * Переход ДЕТЕРМИНИРОВАН фактом выбора, а не валидацией этапа: даже если
   * клетка не приводит к мату, фаза уступает место кнопке «Подтвердить ход»,
   * а «не то действие» покажет commit (retry). Иначе на этапах 1/2/4/6 фаза
   * all-moves оставалась активной, и spotlight/хинт врали.
   *
   * ИСКЛЮЧЕНИЕ — фаза mate-moves («поставь мат в 1 ход»): там подсвечены
   * только матующие клетки, и клик по любой другой — это ошибка выбора, а не
   * «ход, который потом не засчитается». Игрок не должен ни попадать на
   * подтверждение с гарантированно неверным ходом, ни застревать: сразу
   * показываем «Не то действие» и оставляем фазу на месте, чтобы он выбрал
   * подсвеченную клетку.
   *
   * Если текущая фаза ждёт не клетку, а что-то другое (например, cast-applied),
   * обычный триггер-путь сохраняется: advancePhase сам сверит тип.
   */
  const handleChooseMove = useCallback(
    (next: Move) => {
      const current = phaseAt(step, phaseIndex);
      if (current.mode === "mate-moves" && game) {
        // Матующие клетки фазы считает тот же phaseMarks, что рисует кольца:
        // никакого второго списка «правильных» ходов.
        const winning = phaseMarks(step, phaseIndex, { state: game, pending, selected });
        if (!winning.includes(next.to)) {
          setMove(null);
          setPhaseError("tutorial.notMatingMove");
          setFlash("Не то действие — попробуй ещё раз");
          setShakeKey((key) => key + 1);
          setHintKey((key) => key + 1);
          return;
        }
      }
      setMove(next);
      setPhaseError(null);
      if (phaseIndex < step.phases.length - 1 && current.mode === "all-moves") {
        setPhaseIndex((value) => Math.min(value + 1, step.phases.length - 1));
        return;
      }
      advancePhase({ type: "square-selected", square: next.to });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [phaseIndex, step, game, pending, selected],
  );

  /** Нажатие кнопки способности (targeting включается — ждём цель). */
  const handleTargeting = useCallback(
    (value: boolean) => {
      setTargeting(value);
      if (value) advancePhase({ type: "ability-activated" });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [phaseIndex, step],
  );

  function commit(chosen: Move | null = move) {
    if (!game || !chosen || advancing.current) return;
    const turn = { casts: pending, move: chosen };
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
    advancePhase({ type: "button-clicked", id: "cmd-confirm" });

    const after = result.state;
    const valid = step.validate({ before: game, after, turn, events: result.events });
    if (valid) succeed();
    else retry("Не то действие — попробуй ещё раз");
  }

  function addCast(cast: Cast) {
    if (!game || advancing.current) return;
    const next = [...pending, cast];

    setPending(next);
    setMove(null);
    setTargeting(false);
    // Каст применён: цель исчезла с доски (выстрел) — её подсветка гаснет сама,
    // а фаза переходит к следующей (в этапе 4 — снова выбор лучника для хода).
    advancePhase({ type: "cast-applied", square: cast.target ?? undefined });
  }

  // Шаг конструктора: как только армия стала валидной — шаг засчитан.
  // Зависимости армии и шага: после drag&drop setArmy обновляет армию,
  // эффект срабатывает заново и переводит на следующий шаг (раньше при
  // перетаскивании this не происходило).
  useEffect(() => {
    if (!step.builder || advancing.current) return;
    if (step.builder.isValid(army)) succeed();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [army, step]);

  /*
   * Смена армии в конструкторе на шаге задания.
   *
   * Здесь же — ОТКАТ неверных действий: на шаге «Конструктор» допустима ровно
   * одна правка — замена пешки на a2 лучником. Любое другое изменение
   * (лучник на другой клетке, добавление фигуры без удаления, удаление фигуры,
   * перевес) откатывается к стартовой армии задания и сопровождается вспышкой
   * ошибки. Без отката армия накапливала лишние фигуры (9 фигур, вес 27/24),
   * и шаг становился невыполнимым: isValid требует ровно 8 фигур.
   *
   * Стабильная ссылка (useCallback) сохраняет перерисовку палитры вместе с доской.
   */
  const setTutorialArmy = useCallback(
    (color: Color, units: ArmyUnit[]) => {
      if (color !== "white") return;
      if (!step.builder) {
        setArmy(units);
        return;
      }
      const expected = step.builder.army;
      // Правильная правка: ровно замена пешки на клетке задания лучником.
      if (isBuilderReplacement(units, step.builder)) {
        setArmy(units);
        return;
      }
      // Любая другая правка — откат к армии задания, шаг не проваливается.
      // Вспышка и шейк — как у неверного хода (retry для builder не подходит:
      // у шага нет state, восстанавливать позицию нечем).
      setArmy(expected);
      setFlash("Поставь лучника на клетку A2");
      setShakeKey((key) => key + 1);
      setHintKey((key) => key + 1);
      if (timer.current) window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setFlash(null), 1600);
    },
    // retry/step меняются вместе с шагом — ссылка стабильна внутри шага.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [step, index, phaseIndex],
  );


  /**
   * Клик по карточке каталога (шаг «Конструктор», фаза 1): фаза ждёт выбора
   * лучника. Клик по другой карточке — ошибка с подсказкой, без провала.
   */
  const handleCatalogPick = useCallback(
    (type: string) => {
      if (!step.builder) {
        const current = phaseAt(step, phaseIndex);
        if (current.mode === "single" && current.target === `piece-card-${type}`) {
          setPhaseError(null);
          advancePhase({ type: "figure-selected", pieceType: type });
        } else if (current.target?.startsWith("piece-card-")) {
          setPhaseError("tutorial.builderWrongPiece");
          setShakeKey((key) => key + 1);
        }
        return;
      }
      if (type !== "archer") {
        setPhaseError("tutorial.builderWrongPiece");
        setBuilderNudge(true);
        setFlash("Выбери лучника");
        if (timer.current) window.clearTimeout(timer.current);
        timer.current = window.setTimeout(() => setFlash(null), 1600);
        document.querySelector<HTMLElement>('[data-tutorial-target="piece-card-archer"]')?.scrollIntoView?.({ block: "nearest" });
        return;
      }
      setBuilderNudge(false);
      setPhaseError(null);
      setFlash(null);
      if (timer.current) window.clearTimeout(timer.current);
      if (phaseAt(step, phaseIndex).mode === "single") advancePhase({ type: "figure-selected", pieceType: type });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [phaseIndex, step],
  );

  /*
   * Клетки-метки фазы. В builder-шаге game === null, поэтому состояние для
   * расчёта берётся из задания: targetSquare — клетка, куда ставить фигуру.
   * Раньше здесь стояла проверка `game ? ... : []`, и в конструкторе метки
   * не считались вообще: клетка a2 оставалась без кольца.
   */
  const builderTarget = step.builder?.targetSquare ?? null;
  const marks = useMemo(
    () =>
      game
        ? phaseMarks(step, phaseIndex, { state: game, pending, selected })
        : builderTarget
          ? [builderTarget]
          : [],
    [game, pending, selected, phaseIndex, step, builderTarget],
  );

  const currentPhase = phaseAt(step, phaseIndex);
  /*
   * Цель подсветки — цель фазы как есть: кнопка (cmd-*), карточка каталога
   * (piece-card-*), клетка (square-*) или фигура (piece-<клетка>). Оверлей сам
   * решает, что это: для клетки он ставит рамку на неё, для UI-цели — на UI.
   * Раньше здесь отбрасывались square-*, и спотлайт застревал на карточке.
   */
  const phaseTarget = currentPhase.target ?? step.target;

  return (
    <div className={`tutorial-root${builder ? " tutorial-builder" : ""}`}>
      <TutorialOverlay
        step={step}
        index={index}
        total={tutorialSteps.length}
        phaseIndex={phaseIndex}
        phaseTarget={phaseTarget}
        marks={marks}
        markSquare={currentPhase.markSquare ?? null}
        phaseMode={currentPhase.mode}
        phaseHint={currentPhase.hint ?? null}
        phaseError={phaseError}
        builderStatus={builder && step.builder ? `${step.builder.progress(army)} · ${lastPhase(step).mode === "target-only"
          ? `Задание: поставь лучника на клетку ${step.builder.targetSquare?.toUpperCase() ?? "a2"}.`
          : "Задание: замени пешку на лучника, не превысив лимит веса."}` : null}
        shakeKey={shakeKey}
        hintKey={hintKey}
        onSkip={onSkip}
      />
      {builder ? (
        <Builder
          armies={{ white: army, black: blackArmy }}
          limit={step.builder?.limit ?? DEFAULT_BUILDER_LIMIT}
          side="white"
          setSide={() => undefined}
          setLimit={() => undefined}
          setArmy={setTutorialArmy}
          start={() => undefined}
          onPickPiece={handleCatalogPick}
          tutorialDropSquare={builderSelected ? step.builder?.targetSquare ?? null : null}
          tutorialOnlyPiece={step.builder ? "archer" : undefined}
          tutorialRingPiece={step.builder ? (!builderSelected || builderNudge ? "archer" : null) : phaseTarget.startsWith("piece-card-") ? phaseTarget.slice("piece-card-".length) : null}
          onTutorialSelectionChange={step.builder ? onBuilderSelectionChange : undefined}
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
          select={handleSelect}
          setTargeting={handleTargeting}
          addCast={addCast}
          removeCast={(indexToCut) => {
            setPending((list) => list.slice(0, indexToCut));
            setMove(null);
          }}
          chooseMove={handleChooseMove}
          // Финальный сценарий обучает комбинации: каст мага, затем ход
          // дракона. Не сбрасываем учебный каст и фазу при смене фигуры.
          retainCastsOnSwitch
          resetDraftForSwitch={() => {
            setMove(null);
            setTargeting(false);
          }}
          clear={() => {
            setPending([]);
            setMove(null);
            setSelected(null);
            setTargeting(false);
            setPhaseError(null);
            setPhaseIndex(0);
          }}
          playMove={(next) => {
            const current = phaseAt(step, phaseIndex);
            if (current.mode === "mate-moves" && game && !phaseMarks(step, phaseIndex, { state: game, pending, selected }).includes(next.to)) {
              handleChooseMove(next);
              return;
            }
            commit(next);
          }}
          commit={() => commit()}
          continueTurn={() => undefined}
          togglePass={() => undefined}
          exit={() => undefined}
          rematch={() => undefined}
          exitLabel=""
          hideExit
        />
      ) : null}



      {flash && (
        <div className={`tutorial-flash${flash === "Верно!" ? " ok" : ""}`} role="status">
          {flash}
        </div>
      )}


    </div>
  );
}
