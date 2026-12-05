import { describe, expect, it } from "vitest";
import { listMoves } from "@arsenal/rules-engine";
import type { Color } from "@arsenal/rules-engine";
import type { GameOverMsg, RoomReadyMsg, SnapshotMsg } from "./protocol";
import { connect, sleep, type MockClient } from "./testHelpers";

describe("рейтинговый режим: очередь, партия, рейтинг (Worker + DO + D1)", () => {
  async function ratedDuo(
    idA = `alice-${Math.random().toString(36).slice(2, 8)}`,
    idB = `bob-${Math.random().toString(36).slice(2, 8)}`,
  ): Promise<{ a: MockClient; b: MockClient; readyA: RoomReadyMsg; readyB: RoomReadyMsg }> {
    const a = await connect();
    const b = await connect();
    a.send({ type: "rated_queue_join", playerId: idA, nickname: `Алиса ${idA.slice(0, 5)}` });
    await a.next("queue_update", 3000, (m) => m.status === "queued");
    b.send({ type: "rated_queue_join", playerId: idB, nickname: `Боб ${idB.slice(0, 5)}` });
    const matchedA = await a.next("queue_update", 3000, (m) => m.status === "matched");
    const matchedB = await b.next("queue_update", 3000, (m) => m.status === "matched");
    expect(matchedA.code).toBe(matchedB.code);
    const readyA = await a.next("room_ready", 3000);
    const readyB = await b.next("room_ready", 3000);
    return { a, b, readyA, readyB };
  }

  it("два игрока в rated-очереди: матч с едиными часами 5+3 и лимитом 36", async () => {
    const { a, b, readyA, readyB } = await ratedDuo();
    expect(readyA.mode).toBe("rated");
    expect(readyB.mode).toBe("rated");
    expect(readyA.timeControl).toEqual({ baseSec: 300, incSec: 3 });
    expect(readyA.limit).toBe(36);
    expect(readyA.color).toBe("white");
    expect(readyB.color).toBe("black");
    a.close();
    b.close();
  });

  it("партия стартует сразу (армии серверные), сервер шлёт снимок", async () => {
    const { a, b } = await ratedDuo();
    const snap = await a.next("state_snapshot", 5000);
    expect(snap.state.pieces).toHaveLength(24);
    expect(snap.state.turn).toBe("white");
    expect(snap.players.white?.rating).toBe(1500);
    expect(snap.players.white?.ratedGamesCount).toBe(0);
    expect(snap.players.white?.league).toBeNull();
    a.close();
    b.close();
  });

  it("сдача белых: game_over с дельтой рейтинга, рейтинг обновился у обоих", async () => {
    const sitterId = `sit-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const { a, b } = await ratedDuo(sitterId, `${sitterId}-opp`);
    const snap = await a.next("state_snapshot", 5000);
    expect(snap.state.turn).toBe("white");
    a.send({ type: "resign" });
    const overA = (await a.next("game_over", 5000)) as GameOverMsg;
    const overB = (await b.next("game_over", 5000)) as GameOverMsg;
    expect(overA.reason).toBe("resignation");
    expect(overA.winner).toBe("black");
    expect(overA.rating).toBeTruthy();
    expect(overB.rating).toBeTruthy();
    expect(overA.rating!.delta).toBeLessThan(0);
    expect(overB.rating!.delta).toBeGreaterThan(0);
    expect(overA.rating!.after).toBeLessThan(1500);
    expect(overB.rating!.after).toBeGreaterThan(1500);
    expect(overA.ratings?.white?.after).toBeCloseTo(overA.rating!.after, 6);
    expect(overA.ratings?.black?.after).toBeCloseTo(overB.rating!.after, 6);
    expect(overA.searchPenaltyMs).toBe(120_000);
    expect(overB.searchPenaltyMs).toBeUndefined();

    a.close();
    const again = await connect();
    again.send({ type: "rated_queue_join", playerId: sitterId });
    const blocked = await again.next("queue_update", 3000, (m) => m.status === "blocked");
    expect(blocked.blockedUntil).toBeGreaterThan(Date.now());
    b.close();
    again.close();
  });

  it("победа сдачей чёрных: рейтинг чёрных падает, белых растёт", async () => {
    const { a, b } = await ratedDuo();
    await a.next("state_snapshot", 5000);
    b.send({ type: "resign" });
    const overA = (await a.next("game_over", 5000)) as GameOverMsg;
    expect(overA.winner).toBe("white");
    expect(overA.rating!.delta).toBeGreaterThan(0);
    a.close();
    b.close();
  });

  it("профиль: карточка, история с рейтингами «до/после» и реплеем", async () => {
    const id = `prof-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const { a, b } = await ratedDuo(id, `${id}-opp`);
    await a.next("state_snapshot", 5000);
    a.send({ type: "resign" });
    await a.next("game_over", 5000);
    // Даём waitUntil завершить запись в D1
    await sleep(50);
    a.send({ type: "profile_request", playerId: id });
    const profile = await a.next("profile", 3000);
    expect(profile.playerId).toBe(id);
    expect(profile.games).toBe(1);
    expect(profile.ratingDeviation).toBeGreaterThan(0);
    expect(profile.league).toBeNull();
    expect(profile.calibrationProgress).toBeCloseTo(0.1, 6);
    expect(profile.history).toHaveLength(1);
    expect(profile.history[0]!.outcome).toBe("loss");
    expect(profile.history[0]!.ratingDelta).toBeLessThan(0);
    expect(profile.ratingHistory.length).toBeGreaterThan(0);
    expect(profile.history[0]!.replay).toMatchObject({ turns: expect.any(Array) });
    a.close();
    b.close();
  });

  it("лидерборд: игрок после партии виден и строка «вы» заполнена", async () => {
    const id = `lb-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const { a, b } = await ratedDuo(id, `${id}-opp`);
    await a.next("state_snapshot", 5000);
    b.send({ type: "resign" });
    await a.next("game_over", 5000);
    await sleep(50);
    a.send({ type: "leaderboard_request" });
    const board = await a.next("leaderboard", 3000);
    expect(board.top.length).toBeGreaterThan(0);
    expect(board.top.length).toBeLessThanOrEqual(100);
    expect(board.me).toBeTruthy();
    expect(board.me!.playerId).toBe(id);
    expect(board.meRank).toBeGreaterThan(0);
    expect(board.season.name.length).toBeGreaterThan(0);
    a.close();
    b.close();
  });

  it("casual-очередь не смешивается с rated", async () => {
    const casual = await connect();
    const rated = await connect();
    casual.send({
      type: "queue_join",
      timeControl: { baseSec: 300, incSec: 0 },
      limit: 24,
      nickname: "Casual",
    });
    const queued = await casual.next("queue_update", 3000, (m) => m.status === "queued");
    expect(queued.window).toBeUndefined();
    rated.send({ type: "rated_queue_join", playerId: `rated-only-${Date.now()}` });
    const ratedQueued = await rated.next("queue_update", 3000, (m) => m.status === "queued");
    expect(ratedQueued.window).toBe(200);

    // Casual-таймаут в vitest.config.ts = 350 мс: уйдёт к боту, но не к rated
    const casualBot = await casual.next("queue_update", 3000, (m) => m.status === "bot_game");
    expect(casualBot).toBeTruthy();
    expect(rated.count("room_ready")).toBe(0);
    expect(
      rated.messages.filter((m) => m.type === "queue_update" && m.status === "matched"),
    ).toHaveLength(0);
    casual.close();
    rated.close();
  });

  it("сезон приходит клиенту сразу после подключения", async () => {
    const a = await connect();
    const season = await a.next("season_state", 3000);
    expect(season.season.active).toBe(true);
    expect(season.season.name).toContain("Сезон");
    a.close();
  });

  it("реванш из рейтинговой партии — новая рейтинговая партия", async () => {
    const { a, b } = await ratedDuo(`rm-${Date.now()}`, `rm2-${Date.now()}`);
    await a.next("state_snapshot", 5000);
    a.send({ type: "resign" });
    await a.next("game_over", 5000);
    await b.next("game_over", 5000);
    const snapshotsBefore = a.count("state_snapshot");
    a.send({ type: "rematch_request" });
    b.send({ type: "rematch_request" });
    await a.next("state_snapshot", 10_000, (s) => s.state.totalHalfmoves === 0);
    expect(a.count("state_snapshot")).toBeGreaterThan(snapshotsBefore);
    a.send({ type: "resign" });
    const over2 = (await a.next("game_over", 5000)) as GameOverMsg;
    expect(over2.reason).toBe("resignation");
    expect(over2.rating).toBeTruthy();
    a.close();
    b.close();
  });

  function legalMoveMsg(snap: SnapshotMsg, color: Color, seq: number) {
    const moves = listMoves(snap.state);
    const m = moves[0]!;
    const piece = snap.state.pieces.find((p) => p.id === m.pieceId)!;
    return { type: "move" as const, from: piece.square, to: m.to, seq, color };
  }

  it("ходы в rated-партии проходят через сервер", async () => {
    const { a, b } = await ratedDuo(`mv-${Date.now()}`, `mv2-${Date.now()}`);
    const snap = await a.next("state_snapshot", 5000);
    const whiteMove = legalMoveMsg(snap, "white", 1);
    a.send({ type: whiteMove.type, from: whiteMove.from, to: whiteMove.to, seq: whiteMove.seq });
    const afterWhite = await b.next("state_snapshot", 5000, (s) => s.state.totalHalfmoves === 1);
    expect(afterWhite.state.turn).toBe("black");
    const blackMove = legalMoveMsg(afterWhite, "black", 1);
    b.send({ type: blackMove.type, from: blackMove.from, to: blackMove.to, seq: blackMove.seq });
    await a.next("state_snapshot", 5000, (s) => s.state.totalHalfmoves === 2);
    a.close();
    b.close();
  });
});
