import { describe, expect, it } from "vitest";
import { defaultArmy } from "./defaultArmies";
import type { RoomReadyMsg, SnapshotMsg } from "./protocol";
import { connect, sleep, type MockClient } from "./testHelpers";

/**
 * «Выйти» из партии = отключение с 60-секундным грейсом, а не сдача.
 *
 * Баг с прода: кнопка «Выйти» вызывала resign(), партия мгновенно
 * заканчивалась поражением, а `close()` стирал сессию — вернуться было
 * нельзя. Теперь клиент делает detach (закрывает сокет, сессию сохраняет),
 * сервер ставит graceDeadline и ждёт возврата.
 *
 * На уровне протокола detach — это просто закрытие WebSocket, поэтому тесты
 * используют `client.close()`.
 */

const GRACE_MS = 1500; // RECONNECT_GRACE_MS в vitest.config.ts

async function playingDuo(): Promise<{
  a: MockClient;
  b: MockClient;
  readyA: RoomReadyMsg;
  snap: SnapshotMsg;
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
  const snap = await a.next("state_snapshot");
  return { a, b, readyA, snap };
}

describe("detach в фазе playing → грейс, а не мгновенная сдача", () => {
  it("явный выход и возврат сохраняют состояние и не отключают сокет", async () => {
    const {a,b}=await playingDuo();
    a.send({type:"game_exit"});
    const waiting=await a.next("return_wait",4000);
    expect(waiting.deadline).toBeGreaterThan(Date.now());
    await b.next("player_disconnected",4000);
    a.send({type:"game_return"});
    const back=await a.next("reconnected",4000);
    expect(back.phase).toBe("playing"); expect(back.mode).toBe("casual"); expect(back.players.white?.connected).toBe(true);
    await b.next("player_reconnected",4000);
    a.close(); b.close();
  },20000);

  it("при явном выходе результат доставляется вышедшему после дедлайна", async () => {
    const {a,b}=await playingDuo();
    a.send({type:"game_exit"}); await a.next("return_wait",4000);
    const over=await a.next("game_over",GRACE_MS+5000);
    expect(over.reason).toBe("disconnect"); expect(over.winner).toBe("black");
    a.close(); b.close();
  },20000);

  it("выход даёт player_disconnected с грейсом и тики, партия НЕ заканчивается", async () => {
    const { a, b, snap } = await playingDuo();

    expect(snap.phase).toBe("playing");

    // detach = закрытие сокета без resign.
    a.close();

    const disconn = await b.next("player_disconnected", 3000);
    expect(disconn.color).toBe("white");
    expect(disconn.graceSec).toBeGreaterThan(0);

    // Тики обратного отсчёта оставшемуся игроку.
    const tick = await b.next("disconnect_timer_tick", 3000);
    expect(tick.color).toBe("white");
    expect(tick.secondsLeft).toBeGreaterThanOrEqual(0);

    /*
     * ГЛАВНОЕ: партия жива. Раньше здесь приходил game_over(resignation) —
     * выход приравнивался к сдаче.
     */
    expect(b.count("game_over")).toBe(0);
    b.close();
  }, 20000);

  it("возврат до дедлайна → reconnected с состоянием, тики прекращаются", async () => {
    const { a, b, readyA } = await playingDuo();

    a.close();
    await b.next("player_disconnected", 3000);

    // Возврат внутри грейса.
    const a2 = await connect();
    a2.send({ type: "reconnect", roomId: readyA.roomId, token: readyA.token });
    const re = await a2.next("reconnected", 4000);

    expect(re.phase).toBe("playing");
    expect(re.state).not.toBeNull();
    expect(re.gameOver).toBeNull();
    expect(re.players.white?.connected).toBe(true);

    // Соперник видит возврат.
    const recon = await b.next("player_reconnected", 4000);
    expect(recon.color).toBe("white");

    // Партия продолжается — game_over не приходит.
    await sleep(GRACE_MS + 500);
    expect(b.count("game_over")).toBe(0);

    a2.close();
    b.close();
  }, 25000);

  it("дедлайн истёк → game_over(disconnect) обоим-выжившему с победой", async () => {
    const { a, b } = await playingDuo();

    a.close();
    await b.next("player_disconnected", 3000);

    // Ждём грейс: сервер засчитывает техническое поражение.
    const over = await b.next("game_over", GRACE_MS + 5000);
    expect(over.reason).toBe("disconnect");
    expect(over.winner).toBe("black");
    b.close();
  }, 25000);

  it("сдача остаётся сдачей: resign → game_over(resignation) сразу", async () => {
    const { a, b } = await playingDuo();

    // Это отдельная кнопка «Сдаться» — она НЕ должна попадать в грейс.
    a.send({ type: "resign" });
    const over = await b.next("game_over", 4000);
    expect(over.reason).toBe("resignation");
    expect(over.winner).toBe("black");

    a.close();
    b.close();
  }, 20000);
});

describe("reconnect в завершённую по грейсу партию", () => {
  it("reconnected приходит с gameOver, а не со снимком партии", async () => {
    const { a, b, readyA } = await playingDuo();

    a.close();
    await b.next("player_disconnected", 3000);
    // Ждём, пока сервер завершит партию по отключению.
    await b.next("game_over", GRACE_MS + 5000);

    // Игрок возвращается уже после дедлайна.
    const a2 = await connect();
    a2.send({ type: "reconnect", roomId: readyA.roomId, token: readyA.token });
    const re = await a2.next("reconnected", 5000);

    /*
     * Комната ещё жива (TTL после game_over), поэтому reconnected приходит,
     * но с gameOver — клиент по этому полю покажет «Поражение по отключению»
     * и очистит сессию.
     */
    expect(re.gameOver).not.toBeNull();
    expect(re.gameOver?.reason).toBe("disconnect");
    expect(re.gameOver?.winner).toBe("black");
    // Фаза уже не playing — играть нечего.
    expect(re.phase).not.toBe("playing");

    a2.close();
    b.close();
  }, 30000);

  it("вернуться после грейса можно только чтобы узнать результат", async () => {
    const { a, b, readyA } = await playingDuo();

    // Оба вышли — комната доживает грейс и завершается по отключению.
    a.close();
    b.close();
    await sleep(GRACE_MS + 1500);

    const a2 = await connect();
    a2.send({ type: "reconnect", roomId: readyA.roomId, token: readyA.token });
    const re = await a2.next("reconnected", 6000);

    /*
     * Возвращаться в игру уже нельзя: либо gameOver (партия завершена по
     * грейсу), либо фаза не playing. Клиент именно по этим признакам
     * показывает «Поражение по отключению» и чистит сессию.
     */
    const cannotPlay = re.gameOver !== null || re.phase !== "playing";
    expect(cannotPlay).toBe(true);
    a2.close();
  }, 30000);
});
