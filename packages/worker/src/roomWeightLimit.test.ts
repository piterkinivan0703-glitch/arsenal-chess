import { describe, expect, it } from "vitest";
import type { ArmyUnit } from "@arsenal/rules-engine";
import { defaultArmy } from "./defaultArmies";
import type { RoomReadyMsg } from "./protocol";
import { connect } from "./testHelpers";

/**
 * Единый лимит веса комнаты.
 *
 * Баг с прода: в комнате на 24 у второго игрока был активен лимит 36 и его
 * армия 36/36 проходила. Причина — сервер принимал `limit` из `army_submit`
 * и перезаписывал им лимит комнаты. Теперь лимит задаётся один раз при
 * создании, а присланный клиентом игнорируется.
 */

/**
 * Армия весом 33 при 12 фигурах, вся в стартовой зоне (ряды 1–2).
 *
 * Расстановка корректна, ошибка ровно одна — перевес над лимитом комнаты.
 * Так тест проверяет именно лимит, а не зону.
 */
function armyOver24(color: "white" | "black" = "white"): ArmyUnit[] {
  const types = [
    "commander", "dragon", "iceMage", "manaCrystal",
    "knight", "archer", "shieldbearer", "striker",
    "priest", "pawn", "pawn", "pawn",
  ];
  const files = ["e", "b", "g", "c", "f", "a", "h", "d"];
  // Для Циан стартовая зона — ряды 7–8 (доска перевёрнута).
  const back = color === "white" ? 1 : 8;
  const front = color === "white" ? 2 : 7;
  return types.map((type, i) => ({
    type,
    square: `${files[i % 8]}${i < 8 ? back : front}`,
  }));
}

async function room24(): Promise<{ creator: Awaited<ReturnType<typeof connect>>; code: string }> {
  const creator = await connect();
  creator.send({
    type: "room_create",
    timeControl: { baseSec: 600, incSec: 0 },
    limit: 24,
    nickname: "Алиса",
  });
  const ready: RoomReadyMsg = await creator.next("room_ready");
  expect(ready.limit).toBe(24);
  return { creator, code: ready.code };
}

describe("лимит комнаты: армия сверх лимита отклоняется", () => {
  it("army_submit с армией тяжелее 24 → ошибка про лимит комнаты", async () => {
    const { creator, code } = await room24();

    const guest = await connect();
    guest.send({ type: "room_join", code, nickname: "Боб" });
    await guest.next("room_ready");
    await creator.next("room_update", 4000);

    guest.send({ type: "army_submit", army: armyOver24("black"), limit: 50 });
    const error = await guest.next("error", 4000);
    expect(error.code).toBe("WEIGHT_EXCEEDED");
    // Сообщение обязано называть лимит КОМНАТЫ, а не присланный клиентом.
    expect(error.message).toContain("24");
    expect(error.message).toContain("Лимит веса комнаты");
  }, 25000);

  it("армия ровно 24/24 принимается", async () => {
    const { creator, code } = await room24();

    const guest = await connect();
    guest.send({ type: "room_join", code, nickname: "Боб" });
    await guest.next("room_ready");
    await creator.next("room_update", 4000);

    guest.send({ type: "army_submit", army: defaultArmy("black"), limit: 50 });
    creator.send({ type: "army_submit", army: defaultArmy("white"), limit: 24 });

    // Обе армии прошли: партия стартует, ни одной ошибки валидации нет.
    const reveal = await guest.next("army_reveal", 6000);
    expect(reveal.armies.black.length).toBeGreaterThan(0);
    expect(reveal.armies.white.length).toBeGreaterThan(0);
    expect(guest.count("error")).toBe(0);
    expect(creator.count("error")).toBe(0);
  }, 25000);

  it("присланный клиентом limit не меняет лимит комнаты", async () => {
    const { creator, code } = await room24();

    const guest = await connect();
    guest.send({ type: "room_join", code, nickname: "Боб" });
    const guestReady = await guest.next("room_ready");
    // Вошедший видит лимит комнаты, а не свой локальный.
    expect(guestReady.limit).toBe(24);
    await creator.next("room_update", 4000);

    // Гость пытается «поднять» лимит до 50 и прислать тяжёлую армию.
    guest.send({ type: "army_submit", army: armyOver24("black"), limit: 50 });
    const error = await guest.next("error", 4000);
    expect(error.code).toBe("WEIGHT_EXCEEDED");

    // Лимит комнаты остался 24: армия под 36 (тяжелее 24) по-прежнему не проходит.
    guest.send({ type: "army_submit", army: armyOver24("black"), limit: 36 });
    const error2 = await guest.next("error", 4000);
    expect(error2.code).toBe("WEIGHT_EXCEEDED");
  }, 25000);
});

describe("вошедший получает лимит комнаты, а не свой", () => {
  it("room_join с limit=50 в комнату на 24 → room_ready.limit = 24", async () => {
    const { code } = await room24();

    const guest = await connect();
    guest.send({ type: "room_join", code, limit: 50, nickname: "Боб" });
    const guestReady = await guest.next("room_ready");

    expect(guestReady.limit).toBe(24);
    expect(guestReady.phase).toBe("army");
  }, 25000);

  it("room_join с limit=16 в комнату на 36 → room_ready.limit = 36", async () => {
    const creator = await connect();
    creator.send({
      type: "room_create",
      timeControl: { baseSec: 600, incSec: 0 },
      limit: 36,
      nickname: "Алиса",
    });
    const ready: RoomReadyMsg = await creator.next("room_ready");
    expect(ready.limit).toBe(36);

    const guest = await connect();
    guest.send({ type: "room_join", code: ready.code, limit: 16, nickname: "Боб" });
    const guestReady = await guest.next("room_ready");
    expect(guestReady.limit).toBe(36);
  }, 25000);
});
