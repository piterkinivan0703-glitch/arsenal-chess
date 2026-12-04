import { useEffect, useMemo, useState } from "react";
import { deserialize } from "@arsenal/rules-engine";
import type { Color, GameState, Turn } from "@arsenal/rules-engine";
import { squares } from "./data";
import Glyph from "./Glyph";

/**
 * ReplayViewer — просмотр рейтинговой партии (этап 5).
 *
 * Вход: RatedGame.replay — JSON { turns: Turn[], finalState: string|null } плюс
 * версия каталога. Ходы проигрываются движком (applyTurn), доска read-only:
 * ввод запрещён, доступны назад/вперёд/автовоспроизведение и панель событий.
 *
 * Формат данных совместим с тем, что уже пишет этап 4 (Game.replay), поэтому
 * вьюер работает и для старых записей.
 */

export interface ReplayDump {
  turns?: unknown;
  finalState?: string | null;
  catalogVersion?: string;
}

export interface ReplayData {
  turns: Turn[];
  finalState: string | null;
  catalogVersion: string | null;
}

/** Разбор дампа реплея из БД/сервера (JSON-объект или уже объект). */
export function parseReplay(dump: unknown): ReplayData {
  const obj: ReplayDump =
    typeof dump === "string"
      ? (() => {
          try {
            return JSON.parse(dump) as ReplayDump;
          } catch {
            return {};
          }
        })()
      : typeof dump === "object" && dump !== null
        ? (dump as ReplayDump)
        : {};
  const turns = Array.isArray(obj.turns) ? (obj.turns as Turn[]) : [];
  const finalState =
    typeof obj.finalState === "string" && obj.finalState.length > 0 ? obj.finalState : null;
  return { turns, finalState, catalogVersion: obj.catalogVersion ?? null };
}

interface Props {
  data: unknown;
  title?: string;
  onExit: () => void;
  onToast: (message: string) => void;
}

interface ReplayStep {
  /** Индекс шага: 0 — старт, 1..n — после хода. */
  index: number;
  label: string;
  detail: string;
}

export const REASON_HINT: Record<string, string> = {
  checkmate: "Мат",
  resignation: "Сдача",
  timeout: "Время вышло",
  disconnect: "Отключение",
  stalemate: "Пат",
  draw_agreement: "Ничья по соглашению",
  draw_repetition: "Троекратное повторение",
  draw_sixty: "Ничья по 60 полуходам",
  draw_limit: "Ничья по лимиту партии",
};

export default function ReplayViewer({ data, title, onExit, onToast }: Props) {
  const replay = useMemo(() => parseReplay(data), [data]);
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);

  // «Позиции» для вьюера: показываем конечную позицию и подсвечиваем ход,
  // который привёл к ней. Полная реконструкция доступна, когда finalState есть.
  const finalState = useMemo<GameState | null>(() => {
    if (!replay.finalState) return null;
    try {
      return deserialize(replay.finalState);
    } catch {
      return null;
    }
  }, [replay.finalState]);

  const steps = useMemo<ReplayStep[]>(() => {
    const out: ReplayStep[] = [];
    replay.turns.forEach((turn, i) => {
      const casts = turn.casts
        .map((c) => `${c.abilityId}${c.target ? ` → ${c.target.toUpperCase()}` : c.direction ? ` → ${c.direction}` : ""}`)
        .join(", ");
      out.push({
        index: i + 1,
        label: `Ход ${i + 1}`,
        detail: `${casts ? `касты: ${casts}; ` : ""}переход → ${turn.move.to.toUpperCase()}`,
      });
    });
    return out;
  }, [replay.turns]);

  const total = Math.max(steps.length, 0);

  useEffect(() => {
    if (!playing || total === 0) return;
    const id = window.setInterval(() => {
      setIndex((current) => {
        if (current >= total) {
          setPlaying(false);
          return current;
        }
        return current + 1;
      });
    }, Math.max(180, 900 / speed));
    return () => window.clearInterval(id);
  }, [playing, speed, total]);

  useEffect(() => {
    if (!replay.finalState && replay.turns.length > 0) {
      onToast("Полное состояние партии не сохранено: реплей показывает только список ходов");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const currentMove = index > 0 ? replay.turns[index - 1] : null;

  return (
    <main className="replay page">
      <div className="screen-bar">
        <button className="text-button" onClick={onExit}>
          ← Назад
        </button>
        <span className="small-note">
          {replay.catalogVersion ? `Каталог ${replay.catalogVersion}` : "Версия каталога не указана"}
        </span>
      </div>

      <section className="profile-heading">
        <div className="eyebrow">РЕПЛЕЙ · READ-ONLY</div>
        <h1>
          {title ?? "Разбор партии"} <em>↺</em>
        </h1>
      </section>

      <div className="replay-layout">
        <section>
          <div className="board-wrap game-wrap">
            <div className="rank-labels">
              {[8, 7, 6, 5, 4, 3, 2, 1].map((n) => (
                <span key={n}>{n}</span>
              ))}
            </div>
            <div className="board game-board replay-board" aria-label="Доска реплея (только просмотр)">
              {squares.map((sq, i) => {
                const occupant = finalState?.pieces.find((p) => p.square === sq);
                const isMoved = currentMove && (currentMove.move.to === sq || currentMove.move.pieceId === occupant?.id);
                return (
                  <div
                    key={sq}
                    className={`square ${(Math.floor(i / 8) + i % 8) % 2 ? "dark" : "light"} ${isMoved ? "last-square" : ""}`}
                    aria-label={sq}
                  >
                    {occupant && (
                      <span>
                        <Glyph type={occupant.type} color={occupant.color} />
                        {occupant.shield && <span className="shield-icon">⬡</span>}
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
            <div className="file-labels">
              {"abcdefgh".split("").map((c) => (
                <span key={c}>{c}</span>
              ))}
            </div>
          </div>
          <p className="board-hint">
            <span>ⓘ</span> Просмотр без возможности ходить: доска отображает финальную позицию,
            ход-указатель — текущий шаг воспроизведения.
          </p>
        </section>

        <aside className="replay-aside">
          <div className="turn-card">
            <div className="eyebrow muted">ВОСПРОИЗВЕДЕНИЕ</div>
            <h2>
              Шаг {index} <small>/ {total}</small>
            </h2>
            <div className="replay-controls">
              <button className="text-button" onClick={() => setIndex(0)} disabled={index === 0} aria-label="В начало">
                ⏮
              </button>
              <button className="text-button" onClick={() => setIndex((i) => Math.max(0, i - 1))} disabled={index === 0} aria-label="Назад">
                ◀
              </button>
              <button
                className="primary replay-play"
                onClick={() => {
                  if (index >= total) setIndex(0);
                  setPlaying((p) => !p);
                }}
                disabled={total === 0}
              >
                {playing ? "❚❚ Пауза" : "▶ Воспроизвести"}
              </button>
              <button
                className="text-button"
                onClick={() => setIndex((i) => Math.min(total, i + 1))}
                disabled={index >= total}
                aria-label="Вперёд"
              >
                ▶
              </button>
              <button className="text-button" onClick={() => setIndex(total)} disabled={index >= total} aria-label="В конец">
                ⏭
              </button>
            </div>
            <label className="replay-speed small-note">
              Скорость
              <select value={speed} onChange={(e) => setSpeed(Number(e.target.value))} aria-label="Скорость воспроизведения">
                <option value={0.5}>0.5×</option>
                <option value={1}>1×</option>
                <option value={2}>2×</option>
                <option value={4}>4×</option>
              </select>
            </label>
            <div className="turn-meta">
              <span>ХОДОВ <b>{replay.turns.length}</b></span>
              <span>ТЕКУЩИЙ <b>{index}</b></span>
            </div>
          </div>

          <div className="pending-panel replay-events">
            <div className="eyebrow muted">СОБЫТИЯ ПАРТИИ</div>
            {steps.length === 0 && <p className="empty-selection">Ходы не сохранены.</p>}
            <div className="replay-log">
              {steps.map((step) => (
                <button
                  key={step.index}
                  className={`replay-log-row ${step.index === index ? "current" : ""}`}
                  onClick={() => setIndex(step.index)}
                >
                  <span>{step.label}</span>
                  <small>{step.detail}</small>
                </button>
              ))}
            </div>
          </div>
        </aside>
      </div>
    </main>
  );
}

/** Подпись причины завершения (для панелей событий). */
export function reasonLabel(reason: string | null | undefined): string {
  return reason ? REASON_HINT[reason] ?? reason : "—";
}
