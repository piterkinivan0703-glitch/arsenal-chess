import { describe, expect, it } from "vitest";
import { defaultArmy } from "./defaultArmies";
import type { RoomReadyMsg, RoomUpdateMsg } from "./protocol";
import { connect, sleep } from "./testHelpers";

/**
 * Десинхрон фаз при входе по коду.
 *
 * Баг с прода: создатель видел «Выбор армии вслепую», а вошедший по коду
 * оставался на «Ожидаем второго игрока». Причина — `roomReadyMsg()`
 * формировался ДО `startArmyPhase()`, поэтому `phase: room.phase` успевал
 * зафиксироваться как "waiting". Фаза обязана меняться до формирования
 * ответа вошедшему.
 */

const ARMY_MS = 5000; // ARMY_PHASE_MS в vitest.config.ts

async function createRoom(): Promise<{ creator: Awaited<ReturnType<typeof connect>>; ready: RoomReadyMsg }> {
  const creator = await connect();
  creator.send({
    type: "room_create",
    army: defaultArmy("white"),
    timeControl: { baseSec: 600, incSec: 0 },
    limit: 24,
    nickname: "Алиса",
  });
  const ready = await creator.next("room_ready");
  return { creator, ready };
}

describe("join: вошедший получает phase=army, а не waiting", () => {
  it("room_ready вошедшему содержит phase=army и armyPhaseMs", async () => {
    const { ready } = await createRoom();

    const guest = await connect();
    guest.send({ type: "room_join", code: ready.code, nickname: "Боб" });
    const guestReady = await guest.next("room_ready");

    // РЕГРЕССИЯ: раньше здесь приходило "waiting", и клиент зависал.
    expect(guestReady.phase).toBe("army");
    expect(guestReady.armyPhaseMs).toBeGreaterThan(0);
    expect(guestReady.color).toBe("black");
    // Оба игрока видны сразу — экран армии рисует обе стороны.
    expect(guestReady.players.white).not.toBeNull();
    expect(guestReady.players.black).not.toBeNull();
  }, 20000);

  it("создатель получает room_update с phase=army", async () => {
    const { creator, ready } = await createRoom();

    const guest = await connect();
    guest.send({ type: "room_join", code: ready.code, nickname: "Боб" });
    await guest.next("room_ready");

    const update: RoomUpdateMsg = await creator.next("room_update", 4000);
    expect(update.phase).toBe("army");
    expect(update.players.black).not.toBeNull();
  }, 20000);

  it("создатель НЕ получает room_ready повторно с phase=waiting после входа", async () => {
    const { creator, ready } = await createRoom();

    const guest = await connect();
    guest.send({ type: "room_join", code: ready.code, nickname: "Боб" });
    await guest.next("room_ready");
    await creator.next("room_update", 4000);

    // Создатель уже был в армии; повторных room_ready быть не должно.
    await sleep(300);
    expect(creator.count("room_ready")).toBe(1);
  }, 20000);
});

describe("ожидание второго игрока не закрывает комнату", () => {
  it("никто не зашёл: комната жива дольше ARMY_PHASE_MS, ошибок нет", async () => {
    const { creator, ready } = await createRoom();

    /*
     * Раньше здесь срабатывал waitDeadline и комната закрывалась через
     * ARMY_PHASE_MS (в проде — 60 с). Теперь ожидание бессрочное: комната
     * обязана дождаться второго игрока.
     */
    await sleep(ARMY_MS + 1500);

    // Комната обязана быть жива — её никто не закрывает по таймауту ожидания.
    expect(creator.closed).toBe(false);

    // И в неё по-прежнему можно войти.
    const guest = await connect();
    guest.send({ type: "room_join", code: ready.code, nickname: "Боб" });
    const guestReady = await guest.next("room_ready", 4000);
    expect(guestReady.phase).toBe("army");
  }, 25000);
});

describe("сквозной сценарий: create → join → армии → reveal → партия", () => {
  it("оба в фазе армии, отправка армий стартует партию у обоих", async () => {
    const { creator, ready } = await createRoom();

    const guest = await connect();
    guest.send({ type: "room_join", code: ready.code, army: defaultArmy("black") });
    const guestReady = await guest.next("room_ready");
    expect(guestReady.phase).toBe("army");
    await creator.next("room_update", 4000);

    // Создатель отправляет армию вторым — только теперь обе армии готовы.
    creator.send({ type: "submit_army", army: defaultArmy("white") });

    const revealA = await creator.next("army_reveal", 6000);
    const revealB = await guest.next("army_reveal", 6000);
    // «Классика» — 12 фигур на сторону; главное — армии дошли обе.
    expect(revealA.armies.white.length).toBeGreaterThan(0);
    expect(revealB.armies.black.length).toBeGreaterThan(0);
    expect(revealA.armies.white.length).toBe(revealA.armies.black.length);

    const snapA = await creator.next("state_snapshot", 6000);
    const snapB = await guest.next("state_snapshot", 6000);
    expect(snapA.phase).toBe("playing");
    expect(snapB.phase).toBe("playing");
    expect(snapA.state.pieces.length).toBeGreaterThan(0);
    expect(snapA.state.turn).toBe("white");
  }, 25000);

  it("одна сторона молчит → сервер берёт Классику по ARMY_PHASE_MS и партия стартует", async () => {
    const { creator, ready } = await createRoom();

    // Гость заходит, но армию НЕ отправляет.
    const guest = await connect();
    guest.send({ type: "room_join", code: ready.code, nickname: "Боб" });
    await guest.next("room_ready");

    /*
     * Создатель армию тоже не отправляет. По истечении armyDeadline
     * tickArmyPhase подставляет defaultArmy обоим (это уже работало).
     */
    const snap = await creator.next("state_snapshot", ARMY_MS + 6000);
    expect(snap.phase).toBe("playing");
    expect(snap.state.pieces.length).toBeGreaterThan(0);

    // Второму игроку тоже приходит состояние — партия реально идёт у обоих.
    const snapGuest = await guest.next("state_snapshot", ARMY_MS + 6000);
    expect(snapGuest.phase).toBe("playing");
  }, 30000);
});
