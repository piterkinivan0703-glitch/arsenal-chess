// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import Builder from "./Builder";
import { makePreset } from "./data";
import { getStandardArmy, loadPresets, savePresets, createPreset, STANDARD_PRESET_ID } from "./armyPresetsStore";
import type { ArmyPreset } from "./armyPresetsStore";
import { setLanguage } from "./i18n";
import type { ArmyUnit, Color } from "@arsenal/rules-engine";

/**
 * Builder + пресеты: загрузка колоды по presetId, «Сохранить в пресет» для
 * обычного пресета, «Сохранить как новый» с модалкой имени, копия при
 * попытке сохранить стандартную армию.
 */

let root: Root | null = null;
let host: HTMLElement | null = null;

type Harness = {
  armies: { white: ArmyUnit[]; black: ArmyUnit[] };
  side: Color;
  limit: number;
};

function makeHarness(limit = 50): Harness {
  return {
    armies: { white: makePreset("Классика", "white"), black: makePreset("Классика", "black") },
    side: "white",
    limit,
  };
}

const noop = () => undefined;

function mountBuilder(h: Harness, props: Record<string, unknown> = {}): HTMLElement {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => {
    root!.render(
      createElement(Builder, {
        armies: h.armies,
        limit: h.limit,
        side: h.side,
        setSide: noop,
        setLimit: noop,
        setArmy: (color: Color, units: ArmyUnit[]) => {
          h.armies = { ...h.armies, [color]: units };
        },
        start: noop,
        ...props,
      } as never),
    );
  });
  return host;
}

const text = (el: ParentNode): string => el.textContent ?? "";

function setInput(input: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  setter.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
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

describe("Builder: пресеты армий", () => {
  it("без onSavePreset панель пресетов не показывается", () => {
    const el = mountBuilder(makeHarness());
    expect(el.querySelector('[data-testid="builder-preset-bar"]')).toBeNull();
  });

  it("загружает пресет по presetId в армию стороны", () => {
    const custom = createPreset("Загрузка", [
      { id: "commander", position: "e1" },
      { id: "dragon", position: "h1" },
    ]);
    savePresets([getStandardArmy(), custom]);
    const h = makeHarness();
    const el = mountBuilder(h, { presetId: custom.id, onSavePreset: noop });
    expect(h.armies.white).toHaveLength(2);
    expect(h.armies.white.some((unit) => unit.type === "dragon")).toBe(true);
    expect(el.querySelector('[data-testid="builder-preset-bar"]')).not.toBeNull();
  });

  it("показывает имя активного пресета и бейдж стандарта", () => {
    loadPresets();
    const el = mountBuilder(makeHarness(), { presetId: STANDARD_PRESET_ID, onSavePreset: noop });
    expect(text(el)).toContain("Стандартная");
    expect(el.querySelector(".preset-badge.standard")).not.toBeNull();
  });

  it("«Сохранить в пресет» обновляет обычный пресет и зовёт onSavePreset", () => {
    // Стартуем с полного состава и сохраняем его в уже существующий пресет.
    const custom = createPreset("Свой", makePreset("Классика", "white").map((unit) => ({ id: unit.type, position: unit.square })));
    savePresets([getStandardArmy(), custom]);
    const h = makeHarness();
    const saved: unknown[] = [];
    const el = mountBuilder(h, {
      presetId: custom.id,
      onSavePreset: (pieces: unknown) => saved.push(pieces),
    });
    act(() => el.querySelector<HTMLButtonElement>('[data-testid="builder-save-preset"]')!.click());
    expect(saved).toHaveLength(1);
    const stored = loadPresets().find((preset) => preset.id === custom.id)!;
    expect(stored.pieces.length).toBe(h.armies.white.length);
    expect(stored.name).toBe("Свой");
    expect(loadPresets()).toHaveLength(2);
  });

  it("сохранение стандартной армии предлагает копию (один колбэк с именем копии)", () => {
    loadPresets();
    const h = makeHarness();
    const saved: Array<{ name?: string }> = [];
    const el = mountBuilder(h, {
      presetId: STANDARD_PRESET_ID,
      onSavePreset: (_pieces: unknown, name?: string) => saved.push({ name }),
    });
    act(() => el.querySelector<HTMLButtonElement>('[data-testid="builder-save-preset"]')!.click());
    expect(saved).toHaveLength(1);
    expect(saved[0]!.name).toContain("копия");
    // Стандарт не изменился: Builder сам его не перезаписывает.
    const standard = loadPresets().find((preset) => preset.id === STANDARD_PRESET_ID)!;
    expect(standard.isDefault).toBe(true);
    expect(standard.pieces).toHaveLength(getStandardArmy().pieces.length);
  });

  it("«Сохранить как новый»: модалка имени → пресет создан в localStorage", () => {
    loadPresets();
    const h = makeHarness();
    const el = mountBuilder(h, { onSavePreset: noop });
    act(() => el.querySelector<HTMLButtonElement>('[data-testid="builder-save-new"]')!.click());
    const modal = el.querySelector('[data-testid="builder-new-preset-name"]') as HTMLInputElement | null;
    expect(modal).not.toBeNull();
    act(() => setInput(modal!, "Новая колода"));
    act(() => el.querySelector<HTMLButtonElement>('[data-testid="builder-new-preset-confirm"]')!.click());
    const stored = loadPresets().find((preset) => preset.name === "Новая колода");
    expect(stored).toBeDefined();
    expect(stored!.isDefault).toBe(false);
    expect(stored!.pieces.length).toBe(h.armies.white.length);
  });

  it("«Сохранить как новый» сообщает имя наружу, если передан onCreatePreset", () => {
    loadPresets();
    const created: string[] = [];
    const el = mountBuilder(makeHarness(), {
      onCreatePreset: (_pieces: unknown, name: string) => created.push(name),
    });
    act(() => el.querySelector<HTMLButtonElement>('[data-testid="builder-save-new"]')!.click());
    const modal = el.querySelector<HTMLInputElement>('[data-testid="builder-new-preset-name"]')!;
    act(() => setInput(modal, "Внешняя"));
    act(() => el.querySelector<HTMLButtonElement>('[data-testid="builder-new-preset-confirm"]')!.click());
    expect(created).toEqual(["Внешняя"]);
  });

  it("кнопка «Играть» отдельная: сохранение НЕ запускает партию", () => {
    loadPresets();
    let started = 0;
    const h = makeHarness();
    const el = mountBuilder(h, { onSavePreset: noop, start: () => (started += 1) });
    act(() => el.querySelector<HTMLButtonElement>('[data-testid="builder-save-new"]')!.click());
    const modal = el.querySelector<HTMLInputElement>('[data-testid="builder-new-preset-name"]')!;
    act(() => setInput(modal, "Без старта"));
    act(() => el.querySelector<HTMLButtonElement>('[data-testid="builder-new-preset-confirm"]')!.click());
    expect(started).toBe(0);
    expect(loadPresets().some((preset) => preset.name === "Без старта")).toBe(true);
    // Партия стартует только по явной кнопке.
    const play = el.querySelector<HTMLButtonElement>('[data-testid="builder-play"]')!;
    expect(play.textContent).toContain("Играть");
    act(() => play.click());
    expect(started).toBe(1);
  });

  it("«Сохранить как новый» недоступно при 10 пресетах", () => {
    const list = [getStandardArmy()];
    for (let i = 1; i < 10; i += 1) {
      list.push(createPreset(`Армия ${i}`, [{ id: "commander", position: "e1" }]));
    }
    savePresets(list);
    const el = mountBuilder(makeHarness(), { onCreatePreset: noop });
    expect(el.querySelector('[data-testid="builder-save-new"]')).toBeNull();
    expect(text(el)).toContain("Достигнут лимит (10)");
  });

  it("пустая армия: emptyArmy очищает сторону", () => {
    const h = makeHarness();
    mountBuilder(h, { emptyArmy: true });
    expect(h.armies.white).toHaveLength(0);
  });

  it("существующий Builder без новых пропсов рендерится как раньше", () => {
    const el = mountBuilder(makeHarness());
    expect(el.querySelector(".builder-layout")).not.toBeNull();
    expect(el.querySelector(".bottom-bar")).not.toBeNull();
    expect(text(el)).toContain("В бой");
  });
});
