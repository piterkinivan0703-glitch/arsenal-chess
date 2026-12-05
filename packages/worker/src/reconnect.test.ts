import { describe, expect, it } from "vitest";
import { listMoves } from "@arsenal/rules-engine";
import { defaultArmy } from "./defaultArmies";
import type { RoomReadyMsg, SnapshotMsg } from "./protocol";
import { connect, sleep, type MockClient } from "./testHelpers";

describe("реконнект и обрыв связи (Worker + RoomDO)", () => {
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

  it("обрыв → реконнект по токену → партия продолжается", async () => {
    const { a, b, readyA, snap } = await playingDuo();

    const moves = listMoves(snap.state);
    const m = moves[0]!;
    const piece = snap.state.pieces.find((p) => p.id === m.pieceId)!;
    a.send({ type: "move", from: piece.square, to: m.to, seq: 1 });
    await a.next("state_snapshot", 5000, (s) => s.state.totalHalfmoves === 1);

    a.close();
    const disconn = await b.next("player_disconnected", 3000);
    expect(disconn.color).toBe("white");
    expect(disconn.graceSec).toBeGreaterThan(0);

    const a2 = await connect();
    a2.send({ type: "reconnect", roomId: readyA.roomId, token: readyA.token });
    const re = await a2.next("reconnected", 3000);
    expect(re.color).toBe("white");
    expect(re.phase).toBe("playing");
    expect(re.state?.totalHalfmoves).toBe(1);
    expect(re.state?.turn).toBe("black");
    expect(re.players.white?.connected).toBe(true);
    expect(re.players.white?.lastSeq).toBe(1);

    const recon = await b.next("player_reconnected", 3000);
    expect(recon.color).toBe("white");

    const reState = re.state!;
    const mv = listMoves(reState)[0]!;
    const pc = reState.pieces.find((p) => p.id === mv.pieceId)!;
    b.send({ type: "move", from: pc.square, to: mv.to, seq: 1 });
    const snapA2 = await a2.next("state_snapshot", 5000, (s) => s.state.totalHalfmoves === 2);
    expect(snapA2.state.turn).toBe("white");
    await b.next("state_snapshot", 3000, (s) => s.state.totalHalfmoves === 2);

    a2.close();
    b.close();
  });

  it("грейс истёк → техническое поражение", async () => {
    const { a, b } = await playingDuo();
    a.close();
    await b.next("player_disconnected", 3000);
    // RECONNECT_GRACE_MS = 1500
    const over = await b.next("game_over", 6000);
    expect(over.reason).toBe("disconnect");
    expect(over.winner).toBe("black");
    b.close();
  });

  it("реконнект с неверным токеном отклоняется", async () => {
    const { a, b, readyA } = await playingDuo();
    const fake = await connect();
    fake.send({ type: "reconnect", roomId: readyA.roomId, token: `${readyA.token}x` });
    await fake.next("error", 3000, (m) => m.code === "BAD_TOKEN");
    fake.send({ type: "ping" });
    await fake.next("pong");
    a.close();
    b.close();
    fake.close();
  });

  it("старое соединение закрывается при реконнекте нового", async () => {
    const { a, b, readyA } = await playingDuo();
    const a2 = await connect();
    a2.send({ type: "reconnect", roomId: readyA.roomId, token: readyA.token });
    await a2.next("reconnected", 3000);
    await sleep(300);
    expect(a.closed).toBe(true);
    a2.close();
    b.close();
  });
});
