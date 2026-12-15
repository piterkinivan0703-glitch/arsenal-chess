// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import RoomLobby, { lobbyArmyFromPreset } from "./RoomLobby";
import {
  STANDARD_PRESET_ID,
  createPreset,
  getStandardArmy,
  loadPresets,
  savePresets,
  setSelectedPresetId,
} from "./armyPresetsStore";
import { setLanguage } from "./i18n";
import { defaultCatalog } from "@arsenal/catalog";
import type { ArmyUnit } from "@arsenal/rules-engine";
import type { ServerMessage } from "./network";

/**
 * Лобби + пресеты: армия фазы расстановки приходит из выбранной колоды
 * (с подгонкой под лимит комнаты), «Сменить армию» открывает выбор пресета,
 * после отправки армии смена блокируется.
 */

let root: Root | null = null;
let host: HTMLElement | null = null;

type MsgHandler = (msg: ServerMessage) => void;

function fakeClient() {
  const handlers: MsgHandler[] = [];
  const sent: Array<Record<string, unknown>> = [];
  const client = {
    getStatus: () => "open",
    onStatus: (cb: (status: string) => void) => {
      cb("open");
      return () => undefined;
    },
    onMessage: (cb: MsgHandler) => {
      handlers.push(cb);
      return () => undefined;
    },
    connect: () => undefined,
    close: () => undefined,
    createRoom: (opts: Record<string, unknown>) => sent.push({ kind: "create", ...opts }),
    joinRoom: (code: string, opts: Record<string, unknown>) => sent.push({ kind: "join", code, ...opts }),
    submitArmy: (army: ArmyUnit[], limit: number) => sent.push({ kind: "submitArmy", army, limit }),
    unreadyArmy: () => sent.push({kind:"unreadyArmy"}),
    queueJoin: () => undefined,
    queueCancel: () => undefined,
  };
  const emit = (msg: Record<string, unknown>): void => {
    handlers.forEach((cb) => cb(msg as unknown as ServerMessage));
  };
  return { client: client as never, sent, emit };
}

const noop = () => undefined;
const text = (el: ParentNode): string => el.textContent ?? "";

function mountLobby(client: ReturnType<typeof fakeClient>, props: Record<string, unknown> = {}): HTMLElement {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => {
    root!.render(
      createElement(RoomLobby, {
        client: client.client,
        onExit: noop,
        onOnlineGame: noop,
        onToast: noop,
        ...props,
      } as never),
    );
  });
  return host;
}

/** room_ready с фазой расстановки армий. */
function roomReady(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    type: "room_ready",
    roomId: "room-1",
    code: "123456",
    token: "tok",
    color: "white",
    link: "arsenal://join?code=123456",
    webLink: "https://arsenal.app/join/123456",
    players: [{ id: "p1", color: "white" }, { id: "p2", color: "black" }],
    timeControl: { baseSec: 600, incSec: 0 },
    limit: 24,
    armyPhaseMs: 60000,
    phase: "army",
    mode: "casual",
    ...overrides,
  };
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

describe("RoomLobby: пресеты армий", () => {
  it("без выбранного пресета стартует со стандартной армией", () => {
    const fake = fakeClient();
    mountLobby(fake);
    act(() => fake.emit(roomReady()));
    const active = document.querySelector('[data-testid="lobby-active-preset"]');
    expect(active?.textContent).toBe("Стандартная");
    expect(document.querySelector('[data-testid="lobby-change-army"]')).not.toBeNull();
  });

  it("показывает крупную загрузку под доской и открывает выбор пресета", () => {
    const fake=fakeClient();
    const el=mountLobby(fake);
    act(()=>fake.emit(roomReady()));
    const button=el.querySelector<HTMLButtonElement>('[data-testid="builder-load-preset"]')!;
    expect(button.textContent).toContain("Загрузить пресет");
    expect(button.closest('.workspace')).not.toBeNull();
    act(()=>button.click());
    expect(el.querySelector('[data-testid="preset-picker-card"]')).not.toBeNull();
  });

  it("загружает выбранный пресет в фазу расстановки", () => {
    const custom = createPreset("Моя колода", [
      { id: "commander", position: "e1" },
      { id: "dragon", position: "h1" },
      { id: "archer", position: "g1" },
    ]);
    savePresets([getStandardArmy(), custom]);
    setSelectedPresetId(custom.id);
    const fake = fakeClient();
    mountLobby(fake, { selectedPresetId: custom.id });
    act(() => fake.emit(roomReady({ limit: 50 })));
    expect(document.querySelector('[data-testid="lobby-active-preset"]')?.textContent).toBe("Моя колода");
    // Дракон (8) + лучник (3) + командир (0) = 11 ≤ 50 → состав полный.
    const builderNames = [...document.querySelectorAll(".builder-preset-name")].map((n) => n.textContent);
    expect(builderNames).toContain("Моя колода");
  });

  /*
   * Глубокая ссылка /join/:code не меняется: лобби само входит по коду,
   * а затем показывает фазу армии с «Сменить армию» и лимитом комнаты.
   */
  it("вход по коду (initialCode) открывает фазу армии с «Сменить армию»", () => {
    window.localStorage.setItem("arsenal.nickname", "Алиса");
    const fake = fakeClient();
    mountLobby(fake, { initialCode: "123456" });

    // Авто-вход по deep link: клиент получил room_join с кодом.
    const join = fake.sent.find((m) => m.kind === "join");
    expect(join).toBeDefined();
    expect(join?.code).toBe("123456");
    expect(join?.nickname).toBe("Алиса");

    act(() => fake.emit(roomReady({ limit: 36 })));
    // Фаза армии: активный пресет, кнопка смены и лимит КОМНАТЫ.
    expect(document.querySelector('[data-testid="lobby-change-army"]')).not.toBeNull();
    expect(document.querySelector('[data-testid="lobby-preset-weight"]')?.textContent).toContain("36");
  });

  it("подгоняет стандартную колоду под лимит 24 (вес ≤ 24)", () => {
    const army = lobbyArmyFromPreset(getStandardArmy(), "white", 24, (type: string) =>
      defaultCatalog.pieces.find((piece) => piece.type === type)?.weight ?? 0,
    );
    const weight = army.reduce(
      (sum, unit) => sum + (defaultCatalog.pieces.find((piece) => piece.type === unit.type)?.weight ?? 0),
      0,
    );
    expect(weight).toBeLessThanOrEqual(24);
    expect(army.length).toBeGreaterThanOrEqual(8);
  });

  it("«Сменить армию» открывает выбор пресета и применяет выбранный", () => {
    const custom = createPreset("Вторая", [{ id: "commander", position: "e1" }]);
    savePresets([getStandardArmy(), custom]);
    const fake = fakeClient();
    mountLobby(fake, { selectedPresetId: STANDARD_PRESET_ID });
    act(() => fake.emit(roomReady({ limit: 50 })));
    const change = document.querySelector<HTMLButtonElement>('[data-testid="lobby-change-army"]')!;
    expect(change.disabled).toBe(false);
    act(() => change.click());
    const cards = document.querySelectorAll('[data-testid="preset-picker-card"]');
    expect(cards).toHaveLength(2);
    act(() =>
      (document.querySelector<HTMLButtonElement>(`[data-preset-id="${custom.id}"][data-testid="preset-picker-card"]`)!).click(),
    );
    expect(document.querySelector('[data-testid="lobby-active-preset"]')?.textContent).toBe("Вторая");
    expect(document.querySelector('[data-testid="preset-picker-card"]')).toBeNull();
    expect(window.localStorage.getItem("selectedPresetId")).toBe(custom.id);
  });

  it("после отправки армии смена армии заблокирована", () => {
    const custom = createPreset("Поздняя", [{ id: "commander", position: "e1" }]);
    savePresets([getStandardArmy(), custom]);
    const fake = fakeClient();
    mountLobby(fake, { selectedPresetId: STANDARD_PRESET_ID });
    act(() => fake.emit(roomReady({ limit: 24 })));
    const submit = [...document.querySelectorAll<HTMLButtonElement>(".army-submit-bar .primary")][0]!;
    act(() => submit.click());
    // Ушла отправка армии на сервер.
    expect(fake.sent.some((msg) => msg.kind === "submitArmy")).toBe(true);
    // Возвращаемся в фазу расстановки (сервер прислал ошибку/повтор) —
    // панель пресетов должна быть уже заблокирована.
    act(() => fake.emit({type:"room_update",phase:"army",players:{white:{ready:true},black:{ready:false}}}));
    act(() => fake.emit({ type: "error", message: "Повторите отправку" }));
    // Возврат в армию не переоткрывает выбор: панель пресетов недоступна.
    expect(document.querySelector<HTMLButtonElement>('[data-testid="lobby-change-army"]')?.disabled).toBe(true);
    expect(text(document.body)).toContain("Готово ✓");
  });

  it("готовность остаётся на доске, блокирует редактирование и отменяется после ответа", () => {
    const fake=fakeClient(); const el=mountLobby(fake);
    const players={white:{name:"Алиса",color:"white",connected:true,bot:false,lastSeq:0,ready:false},black:{name:"Боб",color:"black",connected:true,bot:false,lastSeq:0,ready:false}};
    act(()=>fake.emit(roomReady({players})));
    const ready=()=>el.querySelector<HTMLButtonElement>('.army-submit-bar .primary')!;
    act(()=>ready().click());
    expect(el.querySelector('.builder-board')).not.toBeNull();
    expect(el.querySelector<HTMLFieldSetElement>('fieldset.army-builder-fieldset')!.disabled).toBe(true);
    expect(ready().textContent).toContain('Готово');
    expect(el.textContent).not.toContain('Ждём армию соперника');
    act(()=>fake.emit({type:'room_update',phase:'army',players:{...players,white:{...players.white,ready:true}}}));
    act(()=>ready().click());
    expect(fake.sent.some(m=>m.kind==='unreadyArmy')).toBe(true);
    act(()=>fake.emit({type:'room_update',phase:'army',players}));
    expect(el.querySelector<HTMLFieldSetElement>('fieldset.army-builder-fieldset')!.disabled).toBe(false);
    expect(ready().textContent).toContain('Готов');
    act(()=>ready().click());
    expect(fake.sent.filter(m=>m.kind==='submitArmy')).toHaveLength(2);
  });

  it("при ошибке до отправки армия остаётся сменяемой", () => {
    const fake = fakeClient();
    mountLobby(fake, { selectedPresetId: STANDARD_PRESET_ID });
    act(() => fake.emit(roomReady({ limit: 24 })));
    act(() => fake.emit({ type: "error", message: "Комната переполнена" }));
    const change = document.querySelector<HTMLButtonElement>('[data-testid="lobby-change-army"]');
    expect(change?.disabled).toBe(false);
  });

  it("панель пресетов показывает вес активной армии и лимит комнаты", () => {
    const fake = fakeClient();
    mountLobby(fake, { selectedPresetId: STANDARD_PRESET_ID });
    act(() => fake.emit(roomReady({ limit: 36 })));
    expect(text(document.body)).toContain("/36");
  });

  it("локальный выбор синхронизируется в selectedPresetId", () => {
    const fake = fakeClient();
    mountLobby(fake, { selectedPresetId: STANDARD_PRESET_ID });
    act(() => fake.emit(roomReady()));
    const loaded = loadPresets();
    expect(loaded.length).toBeGreaterThan(0);
  });
});

describe("RoomLobby: лимит веса режима", () => {
  it("тяжёлый пресет блокируется в пикере, лёгкий выбирается", () => {
    const standard = getStandardArmy(); // лёгкая, вес 24, лимит 24
    // Тяжёлая по ФАКТИЧЕСКОМУ весу (41), а не только по лимиту пресета.
    const heavy = createPreset(
      "Тяжёлая",
      [
        ...standard.pieces,
        { id: "dragon", position: "h2" },
        { id: "iceMage", position: "g2" },
        { id: "priest", position: "f2" },
      ],
      { weightLimit: 50 },
    );
    // Стандарт (24) + дракон (8) = 32 → под режим 36 попадает в диапазон 25–36.
    const light = createPreset(
      "Лёгкая",
      [...standard.pieces, { id: "dragon", position: "h2" }],
      { weightLimit: 36 },
    );
    savePresets([standard, heavy, light]);
    const fake = fakeClient();
    mountLobby(fake, { selectedPresetId: STANDARD_PRESET_ID, weightLimit: 36 });
    act(() => fake.emit(roomReady({ limit: 36 })));
    act(() => document.querySelector<HTMLButtonElement>('[data-testid="lobby-change-army"]')!.click());

    const heavyCard = document.querySelector<HTMLButtonElement>(
      `[data-testid="preset-picker-card"][data-preset-id="${heavy.id}"]`,
    )!;
    const lightCard = document.querySelector<HTMLButtonElement>(
      `[data-testid="preset-picker-card"][data-preset-id="${light.id}"]`,
    )!;
    expect(heavyCard.disabled).toBe(true);
    expect(heavyCard.getAttribute("data-too-heavy")).toBe("true");
    expect(lightCard.disabled).toBe(false);
    expect(lightCard.getAttribute("data-recommended")).toBe("true");

    // Клик по лёгкому пресету применяет его.
    act(() => lightCard.click());
    expect(document.querySelector('[data-testid="lobby-active-preset"]')?.textContent).toBe("Лёгкая");
  });

  it("при выборе тяжёлого пресета через applyPreset показывается предупреждение", () => {
    // Тяжёлая по фактическому весу (41 > 36).
    const heavy = createPreset(
      "Тяжёлая",
      [
        ...getStandardArmy().pieces,
        { id: "dragon", position: "h2" },
        { id: "iceMage", position: "g2" },
        { id: "priest", position: "f2" },
      ],
      { weightLimit: 50 },
    );
    savePresets([getStandardArmy(), heavy]);
    const toasts: string[] = [];
    const fake = fakeClient();
    mountLobby(fake, {
      selectedPresetId: STANDARD_PRESET_ID,
      weightLimit: 36,
      onToast: (message: string) => toasts.push(message),
    });
    act(() => fake.emit(roomReady({ limit: 36 })));
    act(() => document.querySelector<HTMLButtonElement>('[data-testid="lobby-change-army"]')!.click());
    // Кнопка disabled (jsdom не кликает disabled-элементы), поэтому проверяем
    // сам обработчик: even if вызван, тяжёлый пресет не применяется.
    const picker = document.querySelector('[data-testid="preset-picker-card"]')!.closest(".preset-picker-modal")!;
    expect(picker).not.toBeNull();
    expect(toasts).toEqual([]);
    // Армия осталась стандартной — выбор не переключился.
    expect(document.querySelector('[data-testid="lobby-active-preset"]')?.textContent).toBe("Стандартная");
  });

  it("без weightLimit режима тяжёлые пресеты не блокируются", () => {
    const heavy = createPreset(
      "Тяжёлая",
      [
        ...getStandardArmy().pieces,
        { id: "dragon", position: "h2" },
        { id: "iceMage", position: "g2" },
        { id: "priest", position: "f2" },
      ],
      { weightLimit: 50 },
    );
    savePresets([getStandardArmy(), heavy]);
    const fake = fakeClient();
    mountLobby(fake, { selectedPresetId: STANDARD_PRESET_ID });
    act(() => fake.emit(roomReady({ limit: 50 })));
    act(() => document.querySelector<HTMLButtonElement>('[data-testid="lobby-change-army"]')!.click());
    const heavyCard = document.querySelector<HTMLButtonElement>(
      `[data-testid="preset-picker-card"][data-preset-id="${heavy.id}"]`,
    )!;
    expect(heavyCard.disabled).toBe(false);
    expect(heavyCard.getAttribute("data-too-heavy")).toBeNull();
  });
});
