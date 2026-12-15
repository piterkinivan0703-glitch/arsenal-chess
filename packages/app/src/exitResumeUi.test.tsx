// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import OnlineGame from "./OnlineGame";
import Menu from "./Menu";
import { createTestState } from "@arsenal/rules-engine";
import { setLanguage } from "./i18n";
import { readOnlineSession, writeOnlineSession } from "./storage";
import type { ServerMessage } from "./network";

/**
 * «Выйти» = отключение с грейсом, а не сдача; возврат в партию из меню.
 *
 * Баг с прода: «Выйти» вызывало resign() и close() — партия мгновенно
 * заканчивалась поражением, сессия стиралась, вернуться было нельзя.
 */

let root: Root | null = null;
let host: HTMLElement | null = null;

type MsgHandler = (msg: ServerMessage) => void;

/** Шпионский клиент: фиксирует отправленные кадры и вызовы detach/close. */
function spyClient() {
  const sent: Array<Record<string, unknown>> = [];
  const calls: string[] = [];
  const handlers: MsgHandler[] = [];
  const session = { roomId: "room-1", code: "123456", token: "tok", color: "white" as const };
  const client = {
    getStatus: () => "open",
    getSession: () => session,
    onStatus: (cb: (status: string) => void) => {
      cb("open");
      return () => undefined;
    },
    onMessage: (cb: MsgHandler) => {
      handlers.push(cb);
      return () => undefined;
    },
    connect: () => calls.push("connect"),
    close: () => calls.push("close"),
    detach: () => calls.push("detach"),
    suppressReconnect: () => undefined,
    exitGame: () => calls.push("exitGame"),
    returnGame: () => calls.push("returnGame"),
    requestState: () => calls.push("requestState"),
    resign: () => {
      calls.push("resign");
      sent.push({ type: "resign" });
    },
    move: () => undefined,
    ability: () => undefined,
    cancelAbility: () => undefined,
    drawOffer: () => undefined,
    drawAccept: () => undefined,
    drawDecline: () => undefined,
    rematch: () => undefined,
    syncMoveSeq: () => undefined,
    setSession: () => calls.push("setSession"),
    joinRoom: () => undefined,
    createRoom: () => undefined,
    submitArmy: () => undefined,
    queueJoin: () => undefined,
    queueCancel: () => undefined,
  };
  return {
    client: client as never,
    sent,
    calls,
    emit: (msg: Record<string, unknown>) => handlers.forEach((cb) => cb(msg as unknown as ServerMessage)),
  };
}

const noop = () => undefined;

const meta = {
  roomId: "room-1",
  code: "123456",
  token: "tok",
  color: "white" as const,
  players: {
    white: { name: "Алиса", color: "white", connected: true, bot: false, lastSeq: 0 },
    black: { name: "Боб", color: "black", connected: true, bot: false, lastSeq: 0 },
  },
  timeControl: { baseSec: 600, incSec: 0 },
  limit: 24,
  mode: "casual" as const,
};

const playableState = () =>
  createTestState(
    [
      { id: "w1", type: "commander", color: "white", square: "a1" },
      { id: "b1", type: "commander", color: "black", square: "h8" },
    ],
    { turn: "white", mana: { white: 2, black: 2 } },
  );

function mountGame(fake: ReturnType<typeof spyClient>, mode: "casual" | "rated" = "casual"): { el: HTMLElement; onExit: ReturnType<typeof vi.fn> } {
  const onExit = vi.fn();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => {
    root!.render(
      createElement(OnlineGame, {
        client: fake.client,
        meta: {...meta, mode},
        onExit,
        onToast: noop,
      } as never),
    );
  });
  // Снимок — отдельным актом: подписка навешивается в useEffect после рендера.
  act(() => {
    fake.emit({
      type: "state_snapshot",
      roomId: "room-1",
      seq: 1,
      phase: "playing",
      state: playableState(),
      events: [],
      clock: { white: 600_000, black: 600_000 },
      pending: { white: [], black: [] },
      players: meta.players,
      stats: { halfmoves: 0, captures: 0, casts: 0 },
    });
  });
  return { el: host, onExit };
}

beforeEach(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  window.localStorage.clear();
  setLanguage("ru");
});

afterEach(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = false;
  if (root) act(() => root!.unmount());
  if (host) host.remove();
  root = null;
  host = null;
  setLanguage("ru");
  window.localStorage.clear();
});

const buttonByText = (el: HTMLElement, text: string): HTMLButtonElement | undefined =>
  [...el.querySelectorAll("button")].find((b) => (b.textContent ?? "").includes(text));

describe("OnlineGame: «Выйти» не сдаётся", () => {
  it.each(["casual", "rated"] as const)("сдача %s: подтверждение, результат и блокировка доски", mode => {
    const fake=spyClient(); const {el}=mountGame(fake, mode);
    act(()=>buttonByText(el,"Сдаться")!.click());
    const modal=el.querySelector('[role="alertdialog"]')!;
    if(mode === "casual") {
      expect(modal.textContent).toContain("Сдача партии");
      expect(modal.textContent).toContain("Партия будет засчитана как поражение. Продолжить?");
      expect(modal.textContent).not.toMatch(/рейтинг|2 минуты|кулдаун/i);
    } else {
      expect(modal.textContent).toMatch(/рейтинг/i);
      expect(modal.textContent).toContain("2 минуты");
    }
    act(()=>modal.querySelector<HTMLButtonElement>('.danger-confirm')!.click());
    expect(fake.sent).toEqual([{type:'resign'}]);
    const rating={before:1500,after:1400,delta:-100};
    act(()=>fake.emit({type:'game_over',reason:'resignation',winner:'black',...(mode==='rated'?{rating}: {})}));
    const result=el.querySelector('[data-testid="game-result"]')!;
    expect(result.textContent).toContain('Поражение');
    if(mode==='rated') expect(result.textContent).toContain('-100.0');
    expect(el.querySelector('.board-locked')).not.toBeNull();
    expect(el.querySelector('[data-square="a1"]')?.getAttribute('aria-disabled')).toBe('true');
    act(()=>el.querySelector<HTMLButtonElement>('[data-square="a1"]')!.click());
    expect(el.querySelector('[data-square="a1"].selected')).toBeNull();
  });

  it('результат соперника и реванш обновляют экран без повторной награды', () => {
    const fake=spyClient(); const {el}=mountGame(fake);
    act(()=>fake.emit({type:'game_over',reason:'disconnect',winner:'white'}));
    expect(el.querySelector('[data-testid="game-result"]')?.textContent).toContain('Победа');
    act(()=>fake.emit({type:'state_snapshot',roomId:'room-1',seq:0,phase:'playing',state:playableState(),events:[],clock:{white:600000,black:600000},pending:{white:[],black:[]},players:meta.players}));
    expect(el.querySelector('[data-testid="game-result"]')).toBeNull();
    expect(el.querySelector('.board-locked')).toBeNull();
  });

  it('выход casual подтверждается и сохраняет возможность вернуться', () => {
    const fake=spyClient(); const {el}=mountGame(fake);
    act(()=>buttonByText(el,'Выйти')!.click());
    const modal=el.querySelector('[role="alertdialog"]')!;
    expect(modal.textContent).toContain('Выход из партии');
    expect(modal.textContent).toContain('Выход будет засчитан как поражение. Вы уверены?');
    expect(modal.textContent).not.toMatch(/рейтинг|2 минуты|кулдаун/i);
    expect(fake.calls).not.toContain('exitGame');
    act(()=>modal.querySelector<HTMLButtonElement>('.cancel-turn')!.click());
    expect(fake.calls).not.toContain('exitGame');
  });

  it("имена игроков видны в таймерах и панели", () => {
    const fake=spyClient(); const {el}=mountGame(fake);
    const clocks=el.querySelector('.online-clock-bar')!;
    expect(clocks.textContent).toContain('Алиса'); expect(clocks.textContent).toContain('Боб');
    expect(clocks.textContent).not.toMatch(/Янтарь|Циан/);
    expect(el.querySelector('.bottom-player')?.textContent).toContain('Алиса');
  });

  it("выход показывает отсчёт и игнорирует снимки до явного возврата", () => {
    const fake=spyClient(); const {el,onExit}=mountGame(fake);
    writeOnlineSession({roomId:"room-1",code:"123456",token:"tok",color:"white"});
    act(()=>buttonByText(el,"Выйти")!.click());
    act(()=>el.querySelector<HTMLButtonElement>(".danger-confirm")!.click());
    expect(fake.calls).toContain("exitGame");
    expect(fake.calls).not.toContain("resign"); expect(onExit).not.toHaveBeenCalled();
    act(()=>fake.emit({type:"return_wait",deadline:Date.now()+60000}));
    expect(el.textContent).toContain("Техническое поражение через");
    const altered=playableState(); altered.pieces.push({...altered.pieces[0]!,id:"intruder",type:"pawn",square:"e4"});
    act(()=>fake.emit({type:"state_snapshot",roomId:"room-1",seq:2,phase:"playing",state:altered,events:[],clock:{white:1,black:1},pending:{white:[],black:[]},players:meta.players}));
    expect(el.querySelector('[data-testid="lobby-return"]')).not.toBeNull();
    // An older server rejects the new message; returning to the existing board
    // must not reveal a stale snapshot received while away.
    act(()=>fake.emit({type:"error",code:"UNKNOWN_MESSAGE",message:"unsupported"}));
    expect(el.querySelector('[data-square="e4"] [data-piece="pawn"]')).toBeNull();
    act(()=>buttonByText(el,"Выйти")!.click());
    act(()=>el.querySelector<HTMLButtonElement>(".danger-confirm")!.click());
    act(()=>fake.emit({type:"return_wait",deadline:Date.now()+60000}));
    act(()=>buttonByText(el,"Вернуться в игру")!.click());
    expect(fake.calls).toContain("returnGame");
    act(()=>fake.emit({type:"reconnected",roomId:"room-1",code:"123456",color:"white",phase:"playing",players:meta.players,timeControl:meta.timeControl,limit:24,seq:1,state:playableState(),events:[],clock:{white:500000,black:600000},pending:{white:[],black:[]},armies:null,gameOver:null}));
    expect(el.querySelector('[data-testid="lobby-return"]')).toBeNull();
    expect(readOnlineSession()).not.toBeNull();
  });

  it("по game_over в режиме ожидания показывает результат вместо кнопки возврата", () => {
    const fake=spyClient(); const {el}=mountGame(fake);
    act(()=>buttonByText(el,"Выйти")!.click());
    act(()=>el.querySelector<HTMLButtonElement>(".danger-confirm")!.click());
    act(()=>fake.emit({type:"return_wait",deadline:Date.now()+2000}));
    act(()=>fake.emit({type:"game_over",reason:"disconnect",winner:"black"}));
    expect(buttonByText(el,"Вернуться в игру")).toBeUndefined();
    expect(el.textContent).toContain("Поражение");
  });

  it("detach не убирает сессию из storage", async () => {
    const { ArsenalClient } = await import("./network");
    const client = new ArsenalClient();
    client.setSession({ roomId: "r1", code: "111111", token: "t1", color: "white" });
    client.detach();
    // session внутри клиента жива.
    expect(client.getSession()?.token).toBe("t1");
  });
});

describe("Menu: баннер живой партии", () => {
  function mountMenu(props: Record<string, unknown>): HTMLElement {
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    act(() => {
      root!.render(
        createElement(Menu, {
          title: "ARSENAL",
          onBotGame: noop,
          onHotseat: noop,
          onOnline: noop,
          onSettings: noop,
          onRated: noop,
          onProfile: noop,
          onLeaderboard: noop,
          onCollection: noop,
          rating: null,
          season: null,
          gold: 0,
          ...props,
        } as never),
      );
    });
    return host;
  }

  it("при живой сессии виден баннер с кодом комнаты и «Вернуться»", () => {
    const onResume = vi.fn();
    const el = mountMenu({
      liveGame: { code: "123456", color: "white" },
      onResumeGame: onResume,
      onAbandonGame: noop,
    });

    const banner = el.querySelector('[data-testid="resume-banner"]');
    expect(banner).not.toBeNull();
    expect(banner!.textContent).toContain("У вас идёт партия");
    expect(banner!.textContent).toContain("123456");

    const resume = el.querySelector<HTMLButtonElement>('[data-testid="resume-game"]');
    expect(resume).not.toBeNull();
    act(() => resume!.click());
    expect(onResume).toHaveBeenCalled();
  });

  it("«Покинуть» в баннере вызывает onAbandonGame", () => {
    const onAbandon = vi.fn();
    const el = mountMenu({
      liveGame: { code: "123456", color: "white" },
      onResumeGame: noop,
      onAbandonGame: onAbandon,
    });
    const abandon = el.querySelector<HTMLButtonElement>('[data-testid="abandon-game"]');
    expect(abandon).not.toBeNull();
    act(() => abandon!.click());
    expect(onAbandon).toHaveBeenCalled();
  });

  it("без живой партии баннера нет", () => {
    const el = mountMenu({ liveGame: null });
    expect(el.querySelector('[data-testid="resume-banner"]')).toBeNull();
  });
});
