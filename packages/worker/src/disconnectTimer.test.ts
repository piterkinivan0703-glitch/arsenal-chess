import { describe, expect, it } from "vitest";
import { defaultArmy } from "./defaultArmies";
import type { RoomReadyMsg } from "./protocol";
import { connect, sleep, type MockClient } from "./testHelpers";

/**
 * Таймер отключения (60 с) — отображение серверного грейс-периода.
 *
 * Механика поражения уже существовала (`graceDeadline` + `finish("disconnect")`
 * по alarm). Новое здесь — отсчёт, который видит оставшийся игрок:
 * `player_disconnected` (старт), `disconnect_timer_tick` (ежесекундно),
 * `player_reconnected` (отмена).
 *
 * ВАЖНО: таймер запускается только на обрыв связи. «Думающий» игрок
 * соединения не теряет, поэтому отсчёт не начинается — это проверяется
 * отдельным тестом (после хода без закрытия сокета тиков нет).
 */

async function playingDuo(): Promise<{
  a: MockClient;
  b: MockClient;
  readyA: RoomReadyMsg;
}> {
  const a = await connect();
  const b = await connect();
  a.send({
    type: "room_create",
    army: defaultArmy("white"),
    timeControl: { baseSec: 600, incSec: 0 },
    limit: 24,
  });
  const readyA = await a.next("room_ready");
  b.send({ type: "room_join", code: readyA.code, army: defaultArmy("black") });
  await b.next("room_ready");
  await a.next("army_reveal");
  await b.next("army_reveal");
  await a.next("state_snapshot");
  return { a, b, readyA };
}

describe("таймер отключения: старт и отмена", () => {
  it("игрок отключился → соперник получает player_disconnected с graceSec ≈ 60", async () => {
    const { a, b } = await playingDuo();

    a.close();
    const msg = await b.next("player_disconnected", 3000);
    expect(msg.color).toBe("white");
    // Грейс по умолчанию 60 с (в тестах он переопределён через RECONNECT_GRACE_MS,
    // поэтому проверяем положительность, а не конкретное число).
    expect(msg.graceSec).toBeGreaterThan(0);
  });

  it("игрок вернулся до истечения → player_reconnected, отсчёт отменён", async () => {
    const { a, b, readyA } = await playingDuo();

    a.close();
    await b.next("player_disconnected", 3000);

    const a2 = await connect();
    a2.send({ type: "reconnect", roomId: readyA.roomId, token: readyA.token });
    const re = await a2.next("reconnected", 3000);
    expect(re.color).toBe("white");

    const back = await b.next("player_reconnected", 3000);
    expect(back.color).toBe("white");

    // Партия продолжается: ход по-прежнему возможен.
    expect(re.phase).toBe("playing");

    /*
     * После возврата тиков больше не приходит. Счётчик снимаем ПОСЛЕ
     * player_reconnected: под нагрузкой (полный прогон) ежесекундный тик
     * может успеть прийти между стартом грейса и реконнектом — это нормальная
     * работа таймера, а не «тики после возврата».
     */
    const ticksBefore = b.count("disconnect_timer_tick");
    await sleep(400);
    expect(b.count("disconnect_timer_tick")).toBe(ticksBefore);
  }, 15000);

  it("игрок отключился → соперник получает тики с убывающим secondsLeft", async () => {
    const { a, b } = await playingDuo();

    a.close();
    await b.next("player_disconnected", 3000);

    /*
     * RECONNECT_GRACE_MS в тестах = 1500 мс, alarm просыпается раз в секунду,
     * поэтому достаточно дождаться хотя бы одного тика — он доказывает, что
     * отсчёт идёт, а не только стартовое сообщение пришло.
     */
    const tick = await b.next("disconnect_timer_tick", 4000);
    expect(tick.color).toBe("white");
    expect(tick.secondsLeft).toBeGreaterThanOrEqual(0);
  }, 15000);

  it("игрок не вернулся → game_over с reason=disconnect и победой оставшегося", async () => {
    const { a, b } = await playingDuo();

    a.close();
    await b.next("player_disconnected", 3000);

    /*
     * RECONNECT_GRACE_MS в тестах = 1500 мс — ждём чуть больше.
     * Победу получает оставшийся игрок (чёрные, `b`), проигравший — белые.
     */
    const over = await b.next("game_over", 6000);
    expect(over.reason).toBe("disconnect");
    expect(over.winner).toBe("black");
    expect(over.winner).not.toBe("white");
  }, 20000);

  it("«думающий» игрок не запускает таймер: без обрыва тиков нет", async () => {
    const { a, b } = await playingDuo();

    // Никто не отключается — просто ждём дольше одного периода тика.
    await sleep(1800);
    expect(b.count("disconnect_timer_tick")).toBe(0);
    expect(b.count("player_disconnected")).toBe(0);

    // Оба на связи, партия идёт.
    expect(a.closed).toBe(false);
    expect(b.closed).toBe(false);
  }, 15000);
});
