import { describe, expect, it } from "vitest";
import { defaultArmy } from "./defaultArmies";
import type { RoomReadyMsg } from "./protocol";
import { connect, sleep, type MockClient } from "./testHelpers";

/**
 * Лобби до начала партии: выход соперника и таймаут ожидания.
 *
 * Баг: игрок 2 заходил в комнату и выходил, а игрок 1 продолжал видеть
 * «Ожидаем второго игрока» бесконечно. Причина — на закрытие сокета до фазы
 * `playing` сервер вызывал только `disconnect()` (ставил грейс-дедлайн) и
 * никогда не сообщал оставшемуся, что соперник ушёл. События `player_left`
 * в протоколе не существовало.
 */

const ARMY_MS = 5000; // ARMY_PHASE_MS в vitest.config.ts

describe("лобби: player_left до начала партии", () => {
  it("создатель ждёт → второй заходит и выходит → создатель получает player_left", async () => {
    const creator = await connect();
    creator.send({
      type: "room_create",
      army: defaultArmy("white"),
      timeControl: { baseSec: 600, incSec: 0 },
      limit: 24,
      nickname: "Алиса",
    });
    const ready = await creator.next("room_ready");

    // Фаза армий у создателя уже идёт; второй игрок заходит и сразу уходит.
    /*
     * Гость НЕ отправляет армию: иначе `armiesReady()` сразу стартует
     * партию, и закрытие сокета станет обрывом связи (disconnect), а не
     * выходом из лобби. Нам нужен именно выход ДО начала игры.
     */
    const guest = await connect();
    guest.send({ type: "room_join", code: ready.code, nickname: "Гость" });
    await guest.next("room_ready");

    guest.close();

    const left = await creator.next("player_left", 4000);
    expect(left.color).toBe("black");
    expect(left.reason).toBe("exit");
  }, 20000);

  it("выход до фазы армий (второй игрок не успел присоединиться к playing)", async () => {
    const creator = await connect();
    creator.send({
      type: "room_create",
      army: defaultArmy("white"),
      timeControl: { baseSec: 600, incSec: 0 },
      limit: 24,
    });
    const ready = await creator.next("room_ready");

    const guest = await connect();
    guest.send({ type: "room_join", code: ready.code, nickname: "Гость" });
    await guest.next("room_ready");

    guest.close();
    const left = await creator.next("player_left", 4000);
    expect(left.color).toBe("black");
  }, 20000);

  it("после player_left комната закрыта: новый игрок уже не войдёт", async () => {
    const creator = await connect();
    creator.send({
      type: "room_create",
      army: defaultArmy("white"),
      timeControl: { baseSec: 600, incSec: 0 },
      limit: 24,
    });
    const ready = await creator.next("room_ready");

    const guest = await connect();
    guest.send({ type: "room_join", code: ready.code, nickname: "Гость" });
    await guest.next("room_ready");
    guest.close();
    await creator.next("player_left", 4000);

    // Комната закрыта — третий участник получит отказ, а не «зависание».
    const late = await connect();
    late.send({ type: "room_join", code: ready.code, army: defaultArmy("black") });
    const failure = await late.next("error", 4000);
    expect(["ROOM_NOT_FOUND", "ROOM_OVER", "ROOM_FULL"]).toContain(failure.code);
  }, 20000);

  it("выход ВО ВРЕМЯ партии — это обрыв с грейсом, а не player_left", async () => {
    const a = await connect();
    const b = await connect();
    a.send({
      type: "room_create",
      army: defaultArmy("white"),
      timeControl: { baseSec: 600, incSec: 0 },
      limit: 24,
    });
    const ready: RoomReadyMsg = await a.next("room_ready");
    b.send({ type: "room_join", code: ready.code, army: defaultArmy("black") });
    await b.next("room_ready");
    await a.next("army_reveal");
    await b.next("army_reveal");
    await a.next("state_snapshot");

    a.close();
    // В идущей партии ждём именно player_disconnected (есть шанс вернуться).
    const disconn = await b.next("player_disconnected", 4000);
    expect(disconn.color).toBe("white");
    expect(b.count("player_left")).toBe(0);
  }, 20000);
});

describe("лобби: room_timeout ожидания второго игрока", () => {
  it("никто не зашёл → создатель получает room_timeout", async () => {
    const creator = await connect();
    creator.send({
      type: "room_create",
      army: defaultArmy("white"),
      timeControl: { baseSec: 600, incSec: 0 },
      limit: 24,
    });
    await creator.next("room_ready");

    /*
     * ARMY_PHASE_MS в тестах = 5000 мс — это же значение используется как
     * дедлайн ожидания, поэтому ждём чуть больше. В проде это 60 секунд.
     */
    const timeout = await creator.next("room_timeout", ARMY_MS + 4000);
    expect(timeout.reason).toBe("waiting");
  }, 25000);

  it("второй игрок успел зайти → room_timeout не приходит", async () => {
    const creator = await connect();
    creator.send({
      type: "room_create",
      army: defaultArmy("white"),
      timeControl: { baseSec: 600, incSec: 0 },
      limit: 24,
    });
    const ready = await creator.next("room_ready");

    const guest = await connect();
    guest.send({ type: "room_join", code: ready.code, army: defaultArmy("black") });
    await guest.next("room_ready");

    // Ждём дольше дедлайна — комната не должна закрыться по таймауту.
    await sleep(ARMY_MS + 1500);
    expect(creator.count("room_timeout")).toBe(0);
    expect(guest.closed).toBe(false);
  }, 25000);

  it("после room_timeout комната закрыта для новых входов", async () => {
    const creator = await connect();
    creator.send({
      type: "room_create",
      army: defaultArmy("white"),
      timeControl: { baseSec: 600, incSec: 0 },
      limit: 24,
    });
    const ready = await creator.next("room_ready");
    await creator.next("room_timeout", ARMY_MS + 4000);

    const late = await connect();
    late.send({ type: "room_join", code: ready.code, army: defaultArmy("black") });
    const failure = await late.next("error", 4000);
    expect(["ROOM_NOT_FOUND", "ROOM_OVER"]).toContain(failure.code);
  }, 25000);
});
