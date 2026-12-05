import { randomInt } from "node:crypto";
import type { Color } from "@arsenal/rules-engine";
import type { ServerConfig, TimeControl } from "./config";
import { issueToken } from "./tokens";
import { Room } from "./room";
import type { RoomSlot, RoomTransport } from "./room";

/**
 * Реестр комнат в памяти: Map<6-значный код, Room>.
 * Perистентность комнат — задача этапа 5; сейчас in-memory (ТЗ части 1).
 */

export type ManagerResult<T> = { ok: true; value: T } | { ok: false; code: string; message: string };

export interface CreateRoomOptions {
  side?: Color;
  timeControl: TimeControl;
  limit: number;
  /** Этап 5: режим комнаты (casual по умолчанию). */
  mode?: "casual" | "rated";
}

export interface JoinRoomOptions {
  socketId: string;
  name: string;
  side?: Color;
  /** Этап 5: идентичность рейтинга входящего. */
  playerId?: string | null;
}

const RECENT_CODES_CAP = 1000;

function fail(code: string, message: string): { ok: false; code: string; message: string } {
  return { ok: false, code, message };
}

export class RoomManager {
  private readonly rooms = new Map<string, Room>();
  /** Недавние коды: не выдавать повторно сразу после закрытия комнаты. */
  private readonly recentCodes = new Set<string>();

  constructor(
    private readonly cfg: ServerConfig,
    private readonly transport: RoomTransport,
  ) {}

  /** 6-значный код (100000..999999), криптографически случайный. */
  private nextCode(): string | null {
    for (let attempt = 0; attempt < 100; attempt++) {
      const code = String(randomInt(100_000, 1_000_000));
      if (!this.rooms.has(code) && !this.recentCodes.has(code)) return code;
    }
    return null;
  }

  createRoom(
    opts: CreateRoomOptions,
    creator: { name: string; socketId: string; playerId?: string | null },
  ): ManagerResult<{ room: Room; slot: RoomSlot }> {
    const code = this.nextCode();
    if (!code) return fail("INTERNAL", "Не удалось выделить код комнаты, попробуйте ещё раз.");
    const room = new Room(code, this.cfg, this.transport);
    room.mode = opts.mode ?? "casual";
    room.ratingLookup = this.ratingLookup;
    room.configure({ timeControl: opts.timeControl, limit: opts.limit });
    const color: Color = opts.side === "black" ? "black" : "white";
    const token = issueToken(this.cfg.jwtSecret, code, color);
    const slot = room.addPlayer(color, {
      name: creator.name,
      socketId: creator.socketId,
      token,
      playerId: creator.playerId ?? null,
    });
    this.rooms.set(code, room);
    return { ok: true, value: { room, slot } };
  }

  /** Резолвер рейтинга для rated-комнат (проставляет server при старте). */
  setRatingLookup(
    lookup: ((playerId: string) => { rating: number; ratingDeviation: number; league: import("@arsenal/rating").League | null; ratedGamesCount: number } | undefined) | null,
  ): void {
    this.ratingLookup = lookup;
    for (const room of this.rooms.values()) room.ratingLookup = lookup;
  }

  private ratingLookup:
    | ((playerId: string) => { rating: number; ratingDeviation: number; league: import("@arsenal/rating").League | null; ratedGamesCount: number } | undefined)
    | null = null;

  joinByCode(code: string, joiner: JoinRoomOptions): ManagerResult<{ room: Room; slot: RoomSlot; started: boolean }> {
    const room = this.rooms.get(code);
    if (!room || room.closed) {
      return fail("ROOM_NOT_FOUND", `Комната ${code} не найдена или уже закрыта.`);
    }
    if (room.phase === "over") {
      return fail("ROOM_OVER", "Партия в этой комнате уже завершена.");
    }
    const whiteFree = !room.slots.white;
    const blackFree = !room.slots.black;
    let color: Color | null = null;
    if (joiner.side === "white" && whiteFree) color = "white";
    else if (joiner.side === "black" && blackFree) color = "black";
    else if (whiteFree) color = "white";
    else if (blackFree) color = "black";
    if (!color) return fail("ROOM_FULL", "В комнате уже играют два игрока.");
    const token = issueToken(this.cfg.jwtSecret, code, color);
    const slot = room.addPlayer(color, {
      name: joiner.name,
      socketId: joiner.socketId,
      token,
      playerId: joiner.playerId ?? null,
    });
    const started = room.phase === "waiting";
    if (started) room.startArmyPhase(Date.now());
    return { ok: true, value: { room, slot, started } };
  }

  getRoom(code: string): Room | undefined {
    return this.rooms.get(code);
  }

  /** Удалить комнату из реестра (вызывается транспортом при closeRoom). */
  removeRoom(code: string): void {
    const room = this.rooms.get(code);
    if (!room) return;
    this.rooms.delete(code);
    this.recentCodes.add(code);
    if (this.recentCodes.size > RECENT_CODES_CAP) {
      const oldest = this.recentCodes.values().next();
      if (!oldest.done) this.recentCodes.delete(oldest.value);
    }
  }

  /** Периодический свип всех комнат (часы, дедлайн армии). */
  tickAll(now: number): void {
    for (const room of [...this.rooms.values()]) {
      room.tick(now);
    }
  }

  destroyAll(): void {
    for (const room of this.rooms.values()) room.destroy();
    this.rooms.clear();
  }

  roomCount(): number {
    return this.rooms.size;
  }
}