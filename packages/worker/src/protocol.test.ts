import { describe, expect, it } from "vitest";
import { parseClientMessage, parseClientMessageJson } from "./protocol";

describe("parseClientMessage: форма сообщений", () => {
  it("ping распознаётся", () => {
    const r = parseClientMessage({ type: "ping" });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.msg.type).toBe("ping");
  });

  it("room_create с армией, временем и лимитом", () => {
    const r = parseClientMessage({
      type: "room_create",
      army: [{ type: "commander", square: "e1" }],
      side: "black",
      mode: "casual",
      timeControl: { baseSec: 300, incSec: 5 },
      limit: 36,
      nickname: "Игорь",
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.msg).toMatchObject({ type: "room_create", side: "black", limit: 36, nickname: "Игорь" });
  });

  it("room_create с некорректным side отклоняется", () => {
    const r = parseClientMessage({ type: "room_create", side: "green" });
    expect(r.ok).toBe(false);
  });

  it("режим, отличный от casual, не поддерживается", () => {
    const r = parseClientMessage({ type: "room_create", mode: "ranked" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe("UNSUPPORTED_MODE");
  });

  it("room_join: код — ровно 6 цифр", () => {
    expect(parseClientMessage({ type: "room_join", code: "123456" }).ok).toBe(true);
    expect(parseClientMessage({ type: "room_join", code: "12345" }).ok).toBe(false);
    expect(parseClientMessage({ type: "room_join", code: "1234567" }).ok).toBe(false);
    expect(parseClientMessage({ type: "room_join", code: "abcdef" }).ok).toBe(false);
    const bad = parseClientMessage({ type: "room_join", code: "12" });
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.code).toBe("INVALID_CODE");
  });

  it("move: клетки вида e2 и целочисленный seq", () => {
    expect(parseClientMessage({ type: "move", from: "e2", to: "e4", seq: 3 }).ok).toBe(true);
    expect(parseClientMessage({ type: "move", from: "e9", to: "e4", seq: 1 }).ok).toBe(false);
    expect(parseClientMessage({ type: "move", from: "z1", to: "e4", seq: 1 }).ok).toBe(false);
    expect(parseClientMessage({ type: "move", from: "e2", to: "e4", seq: 0 }).ok).toBe(false);
    expect(parseClientMessage({ type: "move", from: "e2", to: "e4", seq: -1 }).ok).toBe(false);
    expect(parseClientMessage({ type: "move", from: "e2", to: "e4", seq: 1.5 }).ok).toBe(false);
    expect(parseClientMessage({ type: "move", from: "e2", to: "e4" }).ok).toBe(false);
  });

  it("move: promotion — только queen", () => {
    expect(parseClientMessage({ type: "move", from: "e7", to: "e8", promotion: "queen", seq: 1 }).ok).toBe(true);
    const bad = parseClientMessage({ type: "move", from: "e7", to: "e8", promotion: "knight", seq: 1 });
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.code).toBe("UNSUPPORTED_PROMOTION");
  });

  it("ability: нужна цель или направление", () => {
    expect(parseClientMessage({ type: "ability", figureId: "w1", target: "e5" }).ok).toBe(true);
    expect(parseClientMessage({ type: "ability", figureId: "w1", direction: "N" }).ok).toBe(true);
    expect(parseClientMessage({ type: "ability", figureId: "w1" }).ok).toBe(false);
    expect(parseClientMessage({ type: "ability", figureId: "w1", direction: "X" }).ok).toBe(false);
    expect(parseClientMessage({ type: "ability", figureId: "", target: "e5" }).ok).toBe(false);
  });

  it("ability_cancel: индекс 0..2", () => {
    expect(parseClientMessage({ type: "ability_cancel", index: 0 }).ok).toBe(true);
    expect(parseClientMessage({ type: "ability_cancel", index: 2 }).ok).toBe(true);
    expect(parseClientMessage({ type: "ability_cancel", index: 3 }).ok).toBe(false);
    expect(parseClientMessage({ type: "ability_cancel", index: -1 }).ok).toBe(false);
  });

  it("reconnect: roomId и токен обязательны", () => {
    expect(parseClientMessage({ type: "reconnect", roomId: "123456", token: "abc.def" }).ok).toBe(true);
    expect(parseClientMessage({ type: "reconnect", roomId: "", token: "abc" }).ok).toBe(false);
    expect(parseClientMessage({ type: "reconnect", roomId: "123456" }).ok).toBe(false);
  });

  it("army_submit: армия 1..16 фигур корректной формы", () => {
    expect(parseClientMessage({ type: "army_submit", army: [{ type: "pawn", square: "a2" }] }).ok).toBe(true);
    expect(parseClientMessage({ type: "army_submit", army: [] }).ok).toBe(false);
    expect(
      parseClientMessage({
        type: "army_submit",
        army: Array.from({ length: 17 }, () => ({ type: "pawn", square: "a2" })),
      }).ok,
    ).toBe(false);
    expect(parseClientMessage({ type: "army_submit", army: [{ type: "pawn", square: "z9" }] }).ok).toBe(false);
    expect(parseClientMessage({ type: "army_submit" }).ok).toBe(false);
  });

  it("простые намерения распознаются", () => {
    for (const type of ["resign", "draw_offer", "draw_accept", "draw_decline", "rematch_request", "queue_cancel"]) {
      const r = parseClientMessage({ type });
      expect(r.ok).toBe(true);
    }
  });

  it("queue_join с некорректным timeControl отклоняется", () => {
    expect(parseClientMessage({ type: "queue_join", timeControl: { baseSec: 300 } }).ok).toBe(true);
    expect(parseClientMessage({ type: "queue_join", timeControl: "быстро" }).ok).toBe(false);
  });

  it("неизвестный тип и не-объект отклоняются", () => {
    const unknown = parseClientMessage({ type: "hack_planet" });
    expect(unknown.ok).toBe(false);
    if (!unknown.ok) expect(unknown.code).toBe("UNKNOWN_MESSAGE");
    expect(parseClientMessage(null).ok).toBe(false);
    expect(parseClientMessage("строка").ok).toBe(false);
    expect(parseClientMessage([]).ok).toBe(false);
  });

  it("parseClientMessageJson: битый JSON", () => {
    const r = parseClientMessageJson("{не json");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe("BAD_JSON");
    const ok = parseClientMessageJson('{"type":"ping"}');
    expect(ok.ok).toBe(true);
  });
});

describe('выбор превращения',()=>{
  it.each(['bishop','knight','rook','queen'])('принимает %s',promotionPiece=>{
    const parsed=parseClientMessage({type:'move',from:'d7',to:'d8',seq:1,promotionPiece});
    expect(parsed.ok).toBe(true);
    if(parsed.ok&&parsed.msg.type==='move')expect(parsed.msg.promotionPiece).toBe(promotionPiece);
  });
  it('отклоняет неверный тип',()=>expect(parseClientMessage({type:'move',from:'d7',to:'d8',seq:1,promotionPiece:'dragon'}).ok).toBe(false));
});
