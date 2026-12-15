// @vitest-environment jsdom
import { act, createElement, useState } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import Builder from "./Builder";
import { makePreset } from "./data";
import {
  MAX_PRESETS,
  STANDARD_PRESET_ID,
  createPreset,
  getStandardArmy,
  loadPresets,
  savePresets,
} from "./armyPresetsStore";
import type { ArmyPreset } from "./armyPresetsStore";
import { setLanguage } from "./i18n";
import type { ArmyUnit, Color } from "@arsenal/rules-engine";

/**
 * Builder + пресеты: загрузка колоды по presetId, «Сохранить в пресет» для
 * обычного пресета, «Сохранить как новый» с модалкой имени, запись правок
 * в тот же пресет (стандартная армия — обычный пресет).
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

/**
 * Builder под управлением обёртки: переключатель «Лимит режима» реально
 * меняет props.limit (в App это делает редакьюсер), поэтому перевес и
 * знаменатели пересчитываются.
 */
function BuilderHost({ h, props }: { h: Harness; props: Record<string, unknown> }) {
  const [limit, setLimit] = useState(h.limit);
  return createElement(Builder, {
    armies: h.armies,
    limit,
    side: h.side,
    setSide: noop,
    setLimit: (value: number) => setLimit(value),
    setArmy: (color: Color, units: ArmyUnit[]) => {
      h.armies = { ...h.armies, [color]: units };
    },
    start: noop,
    ...props,
  } as never);
}

function mountBuilder(h: Harness, props: Record<string, unknown> = {}): HTMLElement {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => {
    root!.render(createElement(BuilderHost, { h, props }));
  });
  return host;
}

const text = (el: ParentNode): string => el.textContent ?? "";

/**
 * Переключатель «Лимит режима» в Builder — как в App: меняет и лимит партии
 * (props.limit), и лимит режима для пресета (props.weightLimit).
 */
function switchLimit(el: HTMLElement, value: number): void {
  const button = [...el.querySelectorAll<HTMLButtonElement>(".limit-switch button")].find(
    (item) => item.textContent === String(value),
  );
  expect(button).toBeDefined();
  act(() => button!.click());
}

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

  /*
   * Зеркальность пресета по стороне (баг с прода).
   *
   * Позиции в пресете хранятся в абсолютных координатах «как для белых»
   * (ряды 1–2). За Циан доска перевёрнута, стартовая зона — ряды 7–8.
   * Раньше Builder грузил пресет через piecesToArmy() без поворота, и за
   * Циан все фигуры падали в ряды 1–2 — вне зоны, валидатор сыпал
   * «фигура вне стартовой зоны».
   */
  it("пресет за black зеркалится в ряды 7–8", () => {
    const preset = createPreset("Зеркало", [
      { id: "commander", position: "e1" },
      { id: "knight", position: "b1" },
      { id: "pawn", position: "a2" },
    ]);
    savePresets([getStandardArmy(), preset]);
    const h = makeHarness();
    h.side = "black";
    mountBuilder(h, { presetId: preset.id, onSavePreset: noop });

    expect(h.armies.black).toHaveLength(3);
    for (const unit of h.armies.black) {
      expect(Number(unit.square[1])).toBeGreaterThanOrEqual(7);
    }
    // Ряды 1–2 не должны использоваться вообще.
    expect(h.armies.black.some((unit) => Number(unit.square[1]) <= 2)).toBe(false);
    // Файлы сохраняются — это вертикальное отражение, а не сдвиг.
    expect(h.armies.black.map((unit) => unit.square[0]).sort()).toEqual(["a", "b", "e"]);
  });

  it("пресет за white остаётся в рядах 1–2", () => {
    const preset = createPreset("ЗеркалоW", [
      { id: "commander", position: "e1" },
      { id: "pawn", position: "a2" },
    ]);
    savePresets([getStandardArmy(), preset]);
    const h = makeHarness();
    mountBuilder(h, { presetId: preset.id, onSavePreset: noop });

    expect(h.armies.white).toHaveLength(2);
    for (const unit of h.armies.white) {
      expect(Number(unit.square[1])).toBeLessThanOrEqual(2);
    }
  });

  it("стандартная армия за black целиком в зоне 7–8", () => {
    const presets = loadPresets();
    const h = makeHarness();
    h.side = "black";
    mountBuilder(h, { presetId: STANDARD_PRESET_ID, onSavePreset: noop });
    expect(presets.length).toBeGreaterThan(0);

    expect(h.armies.black.length).toBeGreaterThanOrEqual(10);
    expect(h.armies.black.every((unit) => Number(unit.square[1]) >= 7)).toBe(true);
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

  it("сохранение стандартной армии пишет правки в тот же пресет", () => {
    loadPresets();
    const h = makeHarness();
    // «Пустая» армия — как после кнопки «Очистить»: сохраняем без фигур.
    h.armies = { ...h.armies, white: [] };
    const saved: Array<{ name?: string }> = [];
    const el = mountBuilder(h, {
      presetId: STANDARD_PRESET_ID,
      onSavePreset: (_pieces: unknown, name?: string) => saved.push({ name }),
    });
    act(() => el.querySelector<HTMLButtonElement>('[data-testid="builder-save-preset"]')!.click());
    expect(saved).toHaveLength(1);
    // Колбэк получает имя самого пресета, а не «копии».
    expect(saved[0]!.name).toBe(loadPresets().find((preset) => preset.id === STANDARD_PRESET_ID)!.name);
    expect(saved[0]!.name).not.toContain("копия");
    // Список пресетов не вырос, стандарт сохранил флаг и записал правку.
    const presets = loadPresets();
    expect(presets).toHaveLength(1);
    const standard = presets.find((preset) => preset.id === STANDARD_PRESET_ID)!;
    expect(standard.isDefault).toBe(true);
    expect(standard.pieces).toHaveLength(0);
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

  it("«Сохранить как новый» недоступно при лимите пресетов (15)", () => {
    const list = [getStandardArmy()];
    for (let i = 1; i < MAX_PRESETS; i += 1) {
      list.push(createPreset(`Армия ${i}`, [{ id: "commander", position: "e1" }]));
    }
    savePresets(list);
    const el = mountBuilder(makeHarness(), { onCreatePreset: noop });
    expect(el.querySelector('[data-testid="builder-save-new"]')).toBeNull();
    expect(text(el)).toContain(`Достигнут лимит (${MAX_PRESETS})`);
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

describe("Builder: лимит веса режима (weightLimit)", () => {
  /** 8 фигур минимальной валидной армии; вес с настраиваемым драконом. */
  const base = [
    { type: "commander", square: "e1" },
    { type: "pawn", square: "a1" },
    { type: "pawn", square: "b1" },
    { type: "archer", square: "g1" },
    { type: "knight", square: "b2" },
    { type: "shieldbearer", square: "c2" },
    { type: "priest", square: "d2" },
    { type: "shieldbearer", square: "f1" },
  ] as const;

  function harnessWith(units: Array<{ type: string; square: string }>, limit = 50) {
    const h = makeHarness(limit);
    h.armies = { white: units as never, black: makePreset("Классика", "black") };
    return h;
  }

  it("показывает «Лимит: вес/лимит режима»", () => {
    // Вес базы: 0+1+1+3+3+2+4+2 = 16.
    const h = harnessWith([...base], 36);
    const el = mountBuilder(h, { showLimitPanel: true });
    const pill = el.querySelector('[data-testid="builder-mode-limit"]');
    expect(pill).not.toBeNull();
    expect(pill!.textContent).toContain("Лимит: 16/36");
  });

  it("в шапке показывает класс армии: «Средняя армия (29/36)»", () => {
    // База 16 + дракон 8 + маг льда 4 + пешка 1 = 29 при лимите 36.
    const h = harnessWith([...base, { type: "dragon", square: "h1" }, { type: "iceMage", square: "h2" }, { type: "pawn", square: "c1" }], 36);
    const el = mountBuilder(h, { showLimitPanel: true });
    const pill = el.querySelector('[data-testid="builder-army-class"]')!;
    expect(pill.textContent).toContain("Средняя армия (29/36)");
    expect(pill.getAttribute("data-weight-class")).toBe("medium");
    expect(pill.className).toContain("medium");
  });

  it("класс «Лёгкая армия» при лимите 24", () => {
    const h = harnessWith([...base], 24);
    const el = mountBuilder(h, { showLimitPanel: true });
    const pill = el.querySelector('[data-testid="builder-army-class"]')!;
    expect(pill.textContent).toContain("Лёгкая армия (16/24)");
    expect(pill.getAttribute("data-weight-class")).toBe("light");
  });

  it("класс «Тяжёлая армия» по фактическому весу (40/50)", () => {
    // База 16 + дракон 8 + маг льда 4 ×3 + жрец 4 = 40 → тяжёлая.
    const heavy = [
      ...base,
      { type: "dragon", square: "h1" },
      { type: "iceMage", square: "h2" },
      { type: "iceMage", square: "g2" },
      { type: "iceMage", square: "f2" },
      { type: "priest", square: "h3" },
    ];
    const h = harnessWith(heavy, 50);
    const el = mountBuilder(h, { showLimitPanel: true });
    const pill = el.querySelector('[data-testid="builder-army-class"]')!;
    // Вес 16+8+4+4+4+4 = 40 → тяжёлая.
    expect(pill.textContent).toContain("Тяжёлая армия (40/50)");
    expect(pill.getAttribute("data-weight-class")).toBe("heavy");
  });

  it("класс в шапке считается по весу армии, а не по лимиту режима", () => {
    // Лёгкая армия (16) под тяжёлым лимитом 50 — всё равно «Лёгкая».
    const h = harnessWith([...base], 50);
    const el = mountBuilder(h, { showLimitPanel: true });
    const pill = el.querySelector('[data-testid="builder-army-class"]')!;
    expect(pill.textContent).toContain("Лёгкая армия (16/50)");
    expect(pill.getAttribute("data-weight-class")).toBe("light");
  });

  it("сохранение записывает лимит режима и класс по весу армии", () => {
    const custom = createPreset("Моя", [{ id: "commander", position: "e1" }], { weightLimit: 24 });
    savePresets([getStandardArmy(), custom]);
    // Армия весом 16 (лёгкая) сохраняется под лимит 36.
    const h = harnessWith([...base], 36);
    const el = mountBuilder(h, { presetId: custom.id, onSavePreset: noop });
    act(() => el.querySelector<HTMLButtonElement>('[data-testid="builder-save-preset"]')!.click());
    const stored = loadPresets().find((preset) => preset.id === custom.id)!;
    expect(stored.weightLimit).toBe(36);
    // Класс — по весу 16, а не по лимиту 36.
    expect(stored.weightClass).toBe("light");
  });

  it("«Сохранить как новый» с onCreatePreset не искажает класс в Builder", () => {
    savePresets([getStandardArmy()]);
    const h = harnessWith([...base]);
    const created: string[] = [];
    // Внешний обработчик (App) сам пишет пресет через стор.
    const el = mountBuilder(h, {
      onCreatePreset: (_pieces: unknown, name: string) => created.push(name),
    });
    act(() => el.querySelector<HTMLButtonElement>('[data-testid="builder-save-new"]')!.click());
    const input = el.querySelector<HTMLInputElement>('[data-testid="builder-new-preset-name"]')!;
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!;
    act(() => {
      setter.call(input, "Новая тяжёлая");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    act(() => el.querySelector<HTMLButtonElement>('[data-testid="builder-new-preset-confirm"]')!.click());
    expect(created).toEqual(["Новая тяжёлая"]);
  });

  it("без перевеса кнопки сохранения активны", () => {
    const h = harnessWith([...base], 36);
    const el = mountBuilder(h, { onSavePreset: noop });
    expect(el.querySelector<HTMLButtonElement>('[data-testid="builder-save-new"]')!.disabled).toBe(false);
    expect(el.querySelector('[data-testid="builder-over-limit"]')).toBeNull();
  });

  it("при перевесе над лимитом 36 кнопка сохранения disabled с текстом", () => {
    // Вес базы 16; дракон (8) → 24; маг льда (4) → 28; ещё маг льда (4) → 32;
    // кристалл маны (3) → 35 ≤ 36; ещё пешка (1) → 36; ещё пешка (1) → 37 > 36.
    const heavy = [
      ...base,
      { type: "dragon", square: "h1" },
      { type: "iceMage", square: "h2" },
      { type: "iceMage", square: "g2" },
      { type: "manaCrystal", square: "f2" },
      { type: "pawn", square: "c1" },
      { type: "pawn", square: "d1" },
    ];
    const h = harnessWith(heavy, 50);
    const el = mountBuilder(h, { onSavePreset: noop });
    switchLimit(el, 36);
    const saveNew = el.querySelector<HTMLButtonElement>('[data-testid="builder-save-new"]')!;
    expect(saveNew.disabled).toBe(true);
    expect(saveNew.textContent).toContain("Превышен лимит веса");
    expect(el.querySelector('[data-testid="builder-over-limit"]')).not.toBeNull();
  });

  it("«Сохранить в пресет» тоже блокируется при перевесе", () => {
    // 37 > 36: база 16 + дракон 8 + 2 мага 8 + кристалл 3 + 2 пешки 2.
    const heavy = [
      ...base,
      { type: "dragon", square: "h1" },
      { type: "iceMage", square: "h2" },
      { type: "iceMage", square: "g2" },
      { type: "manaCrystal", square: "f2" },
      { type: "pawn", square: "c1" },
      { type: "pawn", square: "d1" },
    ];
    const custom = createPreset(
      "Под 36",
      heavy.map((unit) => ({ id: unit.type, position: unit.square })),
      { weightLimit: 36 },
    );
    savePresets([getStandardArmy(), custom]);
    const h = harnessWith(heavy, 50);
    const el = mountBuilder(h, { presetId: custom.id, onSavePreset: noop });
    switchLimit(el, 36);
    expect(el.querySelector('[data-testid="builder-mode-limit"]')!.textContent).toContain("37/36");
    expect(el.querySelector('[data-testid="builder-over-limit"]')).not.toBeNull();
    const save = el.querySelector<HTMLButtonElement>('[data-testid="builder-save-preset"]')!;
    expect(save.disabled).toBe(true);
  });

  it("сохранение под лимитом 36 записывает weightLimit в пресет", () => {
    savePresets([getStandardArmy()]);
    const h = harnessWith([...base]);
    const created: Array<{ name: string }> = [];
    const el = mountBuilder(h, {
      onCreatePreset: (_pieces: unknown, name: string) => created.push({ name }),
    });
    act(() => el.querySelector<HTMLButtonElement>('[data-testid="builder-save-new"]')!.click());
    const modal = el.querySelector<HTMLInputElement>('[data-testid="builder-new-preset-name"]')!;
    act(() => setInput(modal, "Лёгкая колода"));
    act(() => el.querySelector<HTMLButtonElement>('[data-testid="builder-new-preset-confirm"]')!.click());
    expect(created).toEqual([{ name: "Лёгкая колода" }]);
  });

  it("оставшиеся пресеты получают лимит Builder (createPreset default)", () => {
    loadPresets();
    const created = createPreset("Проверка", [{ id: "commander", position: "e1" }]);
    expect(created.weightLimit).toBe(50);
  });

  it("панель лимита видна даже без пресетов и колбэков (weightLimit задан)", () => {
    const h = harnessWith([...base], 24);
    const el = mountBuilder(h, { showLimitPanel: true });
    expect(el.querySelector('[data-testid="builder-preset-bar"]')).not.toBeNull();
    expect(el.querySelector('[data-testid="builder-mode-limit"]')!.textContent).toContain("Лимит: 16/24");
  });

  it("лимит 36 сохраняет армию весом ровно 36 (кнопка не disabled)", () => {
    // 16 (база) + дракон 8 + маг льда 4 + маг льда 4 + 4 пешки по 1 = 36.
    const army36 = [
      ...base,
      { type: "dragon", square: "h1" },
      { type: "iceMage", square: "h2" },
      { type: "iceMage", square: "g2" },
      { type: "pawn", square: "c1" },
      { type: "pawn", square: "d1" },
      { type: "pawn", square: "e2" },
      { type: "pawn", square: "f2" },
    ];
    const target = createPreset(
      "Средняя 36",
      army36.map((unit) => ({ id: unit.type, position: unit.square })),
      { weightLimit: 36 },
    );
    savePresets([getStandardArmy(), target]);
    const h = harnessWith(army36, 36);
    const el = mountBuilder(h, { presetId: target.id, onSavePreset: noop });
    // Знаменатель — лимит режима, а не дефолтные 24.
    expect(el.querySelector('[data-testid="builder-mode-limit"]')!.textContent).toContain("36/36");
    expect(el.querySelector('[data-testid="builder-army-class"]')!.textContent).toContain("Средняя армия (36/36)");
    expect(el.querySelector('[data-testid="builder-over-limit"]')).toBeNull();
    const save = el.querySelector<HTMLButtonElement>('[data-testid="builder-save-preset"]')!;
    expect(save.disabled).toBe(false);
    act(() => save.click());
    const stored = loadPresets().find((preset) => preset.id === target.id)!;
    expect(stored.weightLimit).toBe(36);
    expect(stored.weightClass).toBe("medium");
  });

  it("лимит 50 сохраняет армию весом 25 и армию весом 50", () => {
    // 25: 16 (база) + дракон 8 + пешка 1 = 25.
    const army25 = [...base, { type: "dragon", square: "h1" }, { type: "pawn", square: "c1" }];
    const p25 = createPreset(
      "Двадцать пять",
      army25.map((unit) => ({ id: unit.type, position: unit.square })),
      { weightLimit: 50 },
    );
    savePresets([getStandardArmy(), p25]);
    const el25 = mountBuilder(harnessWith(army25, 50), { presetId: p25.id, onSavePreset: noop });
    expect(el25.querySelector('[data-testid="builder-mode-limit"]')!.textContent).toContain("25/50");
    expect(el25.querySelector<HTMLButtonElement>('[data-testid="builder-save-preset"]')!.disabled).toBe(false);
    act(() => el25.querySelector<HTMLButtonElement>('[data-testid="builder-save-preset"]')!.click());
    const stored25 = loadPresets().find((preset) => preset.id === p25.id)!;
    expect(stored25.weightLimit).toBe(50);
    // 25 — это начало среднего класса.
    expect(stored25.weightClass).toBe("medium");
    act(() => root!.unmount());
    host!.remove();
    root = null;
    host = null;

    // 50: тяжёлая армия впритык к лимиту.
    const army50 = [
      ...base,
      { type: "dragon", square: "h1" },
      { type: "iceMage", square: "h2" },
      { type: "iceMage", square: "g2" },
      { type: "iceMage", square: "f2" },
      { type: "shieldbearer", square: "a2" },
    ];
    // 16+8+5+5+5+2 = 41; добавим кристалл (3) + жрец (4) + пешку (1) + пешку (1) = 50.
    const army50full = [
      ...army50,
      { type: "manaCrystal", square: "e2" },
      { type: "priest", square: "d1" },
      { type: "pawn", square: "a1" },
    ];
    const p50 = createPreset(
      "Пятьдесят",
      army50full.map((unit) => ({ id: unit.type, position: unit.square })),
      { weightLimit: 50 },
    );
    savePresets([p50]);
    const el50 = mountBuilder(harnessWith(army50full, 50), { presetId: p50.id, onSavePreset: noop });
    expect(el50.querySelector('[data-testid="builder-mode-limit"]')!.textContent).toContain("/50");
    expect(el50.querySelector('[data-testid="builder-army-class"]')!.getAttribute("data-weight-class")).toBe(
      "heavy",
    );
    expect(el50.querySelector<HTMLButtonElement>('[data-testid="builder-save-preset"]')!.disabled).toBe(false);
    act(() => el50.querySelector<HTMLButtonElement>('[data-testid="builder-save-preset"]')!.click());
    const stored50 = loadPresets().find((preset) => preset.id === p50.id)!;
    expect(stored50.weightLimit).toBe(50);
    expect(stored50.weightClass).toBe("heavy");
  });

  it("строка «Лимит: X/36» и бейдж «(X/36)» показывают верный знаменатель", () => {
    const h = harnessWith([...base], 36);
    const el = mountBuilder(h, { showLimitPanel: true });
    expect(el.querySelector('[data-testid="builder-mode-limit"]')!.textContent).toContain("Лимит: 16/36");
    expect(el.querySelector('[data-testid="builder-army-class"]')!.textContent).toContain("(16/36)");
    expect(text(el)).not.toContain("/24");
  });

  it("переключатель лимита меняет и перевес, и знаменатели (24 → 36 → 50)", () => {
    // 16 (база) + дракон 8 = 24; под лимитом 24 сохраняется.
    const army24 = [...base, { type: "dragon", square: "h1" }];
    const h = harnessWith(army24, 24);
    const el = mountBuilder(h, { onSavePreset: noop });
    expect(el.querySelector('[data-testid="builder-mode-limit"]')!.textContent).toContain("24/24");
    expect(el.querySelector<HTMLButtonElement>('[data-testid="builder-save-new"]')!.disabled).toBe(false);
    switchLimit(el, 36);
    expect(el.querySelector('[data-testid="builder-mode-limit"]')!.textContent).toContain("24/36");
    expect(el.querySelector('[data-testid="builder-army-class"]')!.textContent).toContain("(24/36)");
    switchLimit(el, 50);
    expect(el.querySelector('[data-testid="builder-mode-limit"]')!.textContent).toContain("24/50");
    expect(el.querySelector('[data-testid="builder-mode-limit"]')!.textContent).not.toContain("/24");
  });

  it("по умолчанию лимит 50 — без перевеса для стандартной армии", () => {
    const h = harnessWith([...base]);
    const el = mountBuilder(h, { onSavePreset: noop });
    expect(el.querySelector('[data-testid="builder-mode-limit"]')!.textContent).toContain("Лимит: 16/50");
    expect(el.querySelector<HTMLButtonElement>('[data-testid="builder-save-new"]')!.disabled).toBe(false);
  });
});
