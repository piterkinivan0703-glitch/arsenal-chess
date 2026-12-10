import { describe, expect, it } from "vitest";
import type { RoomReadyMsg } from "./protocol";
import { connect, sleep } from "./testHelpers";

/**
 * Старт партии, когда НИ ОДНА сторона не отправила армию.
 *
 * Баг с прода: если оба игрока молчали до конца фазы, партия не начиналась —
 * оба клиента показывали «Не удалось синхронизироваться с сервером». При этом
 * случай «молчит один» работал.
 *
 * Здесь проверяются ТРИ звена, каждое из которых могло обрывать сценарий:
 * 1) сервер автозаполняет ОБЕ армии «Классикой» (зеркально для black);
 * 2) army_reveal уходит обоим;
 * 3) state_snapshot уходит обоим;
 * 4) клиент может ДОЗАПРОСИТЬ состояние (state_request) — экран партии
 *    монтируется уже после стартового снимка.
 */

const ARMY_MS = 5000; // ARMY_PHASE_MS в vitest.config.ts

async function bothInArmyPhase(): Promise<{
  creator: Awaited<ReturnType<typeof connect>>;
  guest: Awaited<ReturnType<typeof connect>>;
}> {
  const creator = await connect();
  // Армию НЕ отправляем — ждём дедлайна, как в проде при «оба молчат».
  creator.send({
    type: "room_create",
    timeControl: { baseSec: 600, incSec: 0 },
    limit: 24,
    nickname: "Алиса",
  });
  const ready: RoomReadyMsg = await creator.next("room_ready");

  const guest = await connect();
  guest.send({ type: "room_join", code: ready.code, nickname: "Боб" });
  const guestReady = await guest.next("room_ready");
  expect(guestReady.phase).toBe("army");
  return { creator, guest };
}

describe("оба не отправили армию → партия стартует", () => {
  it("обоим приходит army_reveal с двумя армиями, у black фигуры в рядах 7–8", async () => {
    const { creator, guest } = await bothInArmyPhase();

    await sleep(ARMY_MS + 2500);

    const revealA = await creator.next("army_reveal", 3000);
    const revealB = await guest.next("army_reveal", 3000);
    expect(revealA.armies.white.length).toBeGreaterThan(0);
    expect(revealB.armies.white.length).toBeGreaterThan(0);

    // Классика для чёрных обязана быть зеркальной: ряды 7–8, не 1–2.
    for (const unit of revealA.armies.black) {
      const rank = Number(unit.square[1]);
      expect(rank).toBeGreaterThanOrEqual(7);
    }
    // Янтарь — в своих рядах 1–2.
    for (const unit of revealA.armies.white) {
      const rank = Number(unit.square[1]);
      expect(rank).toBeLessThanOrEqual(2);
    }
  }, 25000);

  it("обоим приходит state_snapshot с идущей партией", async () => {
    const { creator, guest } = await bothInArmyPhase();

    await sleep(ARMY_MS + 2500);

    const snapA = await creator.next("state_snapshot", 3000);
    const snapB = await guest.next("state_snapshot", 3000);
    expect(snapA.phase).toBe("playing");
    expect(snapB.phase).toBe("playing");
    expect(snapA.state.status).toBe("ongoing");
    expect(snapA.state.pieces.length).toBeGreaterThan(0);
  }, 25000);

  it("state_request досылает актуальный снимок (экран партии монтируется позже)", async () => {
    const { creator, guest } = await bothInArmyPhase();

    // Ждём партию, «проглатываем» стартовый снимок как потерянный клиентом.
    await creator.next("state_snapshot", ARMY_MS + 6000);
    const before = creator.count("state_snapshot");

    creator.send({ type: "state_request" });
    const again = await creator.next("state_snapshot", 4000);
    expect(creator.count("state_snapshot")).toBe(before + 1);
    expect(again.phase).toBe("playing");
    expect(again.state.pieces.length).toBeGreaterThan(0);

    // Второму игроку запрос первого ничего лишнего не шлёт.
    await sleep(300);
    expect(guest.count("state_snapshot")).toBe(1);
  }, 30000);
});

describe("корректная зеркальность классики для black", () => {
  it("Классика black: 12 фигур, все в рядах 7–8, ни одна в 1–2", async () => {
    const { creator, guest } = await bothInArmyPhase();
    await sleep(ARMY_MS + 2500);

    const reveal = await creator.next("army_reveal", 3000);
    const black = reveal.armies.black;
    expect(black).toHaveLength(12);
    expect(black.every((u) => Number(u.square[1]) >= 7)).toBe(true);
    expect(black.some((u) => Number(u.square[1]) <= 2)).toBe(false);

    // У белых — ровно наоборот.
    expect(reveal.armies.white.every((u) => Number(u.square[1]) <= 2)).toBe(true);
    void guest;
  }, 25000);
});
