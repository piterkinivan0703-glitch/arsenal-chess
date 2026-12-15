// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import ArmyPresets, {
  PREVIEW_GLYPHS,
  PresetPicker,
  presetWeight,
  previewPieces,
  recommendedRangeForLimit,
} from "./ArmyPresets";
import {
  MAX_PRESETS,
  PRESETS_KEY,
  SELECTED_PRESET_KEY,
  STANDARD_PRESET_ID,
  createPreset,
  getStandardArmy,
  loadPresets,
  savePresets,
} from "./armyPresetsStore";
import { setLanguage } from "./i18n";

/**
 * Экран «Мои армии» в настоящем DOM (jsdom): стандартная карточка с бейджем,
 * сетка, счётчик, лимит 10, превью-глифы, статистика, переименование по клику
 * и модалка выбора пресета. Языки RU/EN.
 */

let root: Root | null = null;
let host: HTMLElement | null = null;

function mount(element: ReturnType<typeof createElement>): HTMLElement {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => {
    root!.render(element);
  });
  return host;
}

beforeEach(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  window.localStorage.clear();
  // jsdom-навигатор английский — для детерминизма начинаем с русского.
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

const cards = (el: ParentNode): HTMLElement[] => [...el.querySelectorAll<HTMLElement>('[data-testid="army-preset-card"]')];
const text = (el: ParentNode): string => el.textContent ?? "";
const byTestId = <T extends HTMLElement = HTMLElement>(el: ParentNode, id: string): T | null =>
  el.querySelector<T>(`[data-testid="${id}"]`);

describe("ArmyPresets: экран «Мои армии»", () => {
  it("без параметров показывает стандартную армию с бейджем, весом и счётчиком", () => {
    const el = mount(createElement(ArmyPresets));
    expect(el.querySelector('[data-testid="army-presets-screen"]')).not.toBeNull();
    expect(text(el)).toContain("Мои армии");
    expect(cards(el)).toHaveLength(1);
    expect(cards(el)[0]!.getAttribute("data-preset-id")).toBe(STANDARD_PRESET_ID);
    expect(text(cards(el)[0]!)).toContain("Стандартная");
    expect(text(cards(el)[0]!)).toContain("24/50");
    expect(text(cards(el)[0]!)).toContain("12 фигур");
    // Стандартная армия — лёгкая (вес 23 после баланса task 29), зелёный бейдж.
    const classBadge = cards(el)[0]!.querySelector('[data-testid="preset-class-badge"]')!;
    expect(classBadge.getAttribute("data-weight-class")).toBe("light");
    expect(classBadge.textContent).toContain("Лёгкая");
    expect(classBadge.className).toContain("light");
    expect(text(el)).toContain(`1 из ${MAX_PRESETS}`);
  });

  it("показывает все пресеты из localStorage", () => {
    savePresets([
      getStandardArmy(),
      createPreset("Раш", [
        { id: "commander", position: "e1" },
        { id: "knight", position: "b1" },
        { id: "archer", position: "g1" },
      ]),
    ]);
    const el = mount(createElement(ArmyPresets));
    expect(cards(el)).toHaveLength(2);
    expect(text(el)).toContain("Раш");
    expect(text(el)).toContain("3 фигуры");
    expect(text(el)).toContain(`2 из ${MAX_PRESETS}`);
  });

  it("стандартную армию можно удалить, как и обычную", () => {
    savePresets([getStandardArmy(), createPreset("Своя", [{ id: "commander", position: "e1" }])]);
    const el = mount(createElement(ArmyPresets));
    const buttons = [...el.querySelectorAll<HTMLButtonElement>(".preset-delete")];
    expect(buttons).toHaveLength(2);
    // Ни одна кнопка удаления не заблокирована.
    expect(buttons.filter((button) => button.disabled)).toHaveLength(0);

    // Удаляем именно стандартную: диалог → подтверждение.
    const standardCard = el.querySelector(`[data-preset-id="${STANDARD_PRESET_ID}"]`)!;
    act(() => standardCard.querySelector<HTMLButtonElement>(".preset-delete")!.click());
    const confirm = [...el.querySelectorAll<HTMLButtonElement>(".modal button")].find((button) =>
      (button.textContent ?? "").includes("Удалить"),
    )!;
    act(() => confirm.click());

    expect(el.querySelector(`[data-preset-id="${STANDARD_PRESET_ID}"]`)).toBeNull();
    expect(loadPresets().some((preset) => preset.id === STANDARD_PRESET_ID)).toBe(false);
    expect(cards(el)).toHaveLength(1);
  });

  it("после удаления всех армий показывается «Нет доступных армий»", () => {
    savePresets([getStandardArmy()]);
    const el = mount(createElement(ArmyPresets));
    act(() => el.querySelector<HTMLButtonElement>(".preset-delete")!.click());
    const confirm = [...el.querySelectorAll<HTMLButtonElement>(".modal button")].find((button) =>
      (button.textContent ?? "").includes("Удалить"),
    )!;
    act(() => confirm.click());

    expect(loadPresets()).toHaveLength(0);
    const empty = byTestId(el, "army-presets-empty")!;
    expect(empty.textContent).toContain("Нет доступных армий. Создайте новую, чтобы начать игру.");
    expect(byTestId(el, "army-presets-empty-create")).not.toBeNull();
  });

  it("помечает выбранный пресет бейджем «Выбрана»", () => {
    const custom = createPreset("Избранная", [{ id: "commander", position: "e1" }]);
    savePresets([getStandardArmy(), custom]);
    const el = mount(createElement(ArmyPresets, { selectedPresetId: custom.id }));
    const active = el.querySelector(".preset-card.selected");
    expect(active?.getAttribute("data-preset-id")).toBe(custom.id);
    expect(text(el)).toContain("Выбрана");
  });

  it("при MAX_PRESETS армиях кнопка создания заблокирована текстом лимита", () => {
    const list = [getStandardArmy()];
    for (let i = 1; i < MAX_PRESETS; i += 1) {
      list.push(createPreset(`Армия ${i}`, [{ id: "commander", position: "e1" }]));
    }
    savePresets(list);
    const el = mount(createElement(ArmyPresets));
    expect(cards(el)).toHaveLength(MAX_PRESETS);
    const create = el.querySelector<HTMLButtonElement>('[data-testid="army-preset-create"]')!;
    expect(create.disabled).toBe(true);
    expect(create.textContent).toContain(`Достигнут лимит (${MAX_PRESETS})`);
  });

  it("при MAX_PRESETS − 1 армии создание ещё доступно", () => {
    const list = [getStandardArmy()];
    for (let i = 1; i < MAX_PRESETS - 1; i += 1) {
      list.push(createPreset(`Армия ${i}`, [{ id: "commander", position: "e1" }]));
    }
    savePresets(list);
    const el = mount(createElement(ArmyPresets));
    expect(el.querySelector<HTMLButtonElement>('[data-testid="army-preset-create"]')!.disabled).toBe(false);
  });

  it("в карточке 6 превью-глифов и подпись «ещё +6»", () => {
    const el = mount(createElement(ArmyPresets));
    expect(cards(el)[0]!.querySelectorAll(".preset-mini")).toHaveLength(PREVIEW_GLYPHS);
    expect(text(el)).toContain(`ещё +${getStandardArmy().pieces.length - PREVIEW_GLYPHS}`);
  });

  it("previewPieces и presetWeight считают по стандарту", () => {
    const standard = getStandardArmy();
    expect(previewPieces(standard).shown).toHaveLength(PREVIEW_GLYPHS);
    expect(previewPieces(standard).extra).toBe(standard.pieces.length - PREVIEW_GLYPHS);
    expect(presetWeight(standard)).toBe(24);
  });

  it("показывает статистику побед и поражений", () => {
    savePresets([
      getStandardArmy(),
      createPreset("Со статистикой", [{ id: "commander", position: "e1" }], {
        stats: { wins: 7, losses: 3 },
      }),
    ]);
    const el = mount(createElement(ArmyPresets));
    expect(text(el)).toContain("Победы 7");
    expect(text(el)).toContain("Поражения 3");
  });

  it("одиночная фигура подписана в единственном числе", () => {
    savePresets([getStandardArmy(), createPreset("Один", [{ id: "commander", position: "e1" }])]);
    const el = mount(createElement(ArmyPresets));
    expect(text(el)).toContain("1 фигура");
  });

  it("клик по имени открывает поле переименования (maxlength 20)", () => {
    savePresets([getStandardArmy(), createPreset("Старое имя", [{ id: "commander", position: "e1" }])]);
    const el = mount(createElement(ArmyPresets));
    const card = el.querySelector<HTMLElement>(".preset-card:not([data-preset-id=\"standard\"])")!;
    const nameButton = card.querySelector<HTMLButtonElement>(".preset-name")!;
    expect(nameButton.textContent).toContain("Старое имя");
    act(() => nameButton.click());
    const input = el.querySelector<HTMLInputElement>(".preset-name-input");
    expect(input).not.toBeNull();
    expect(input!.maxLength).toBe(20);
  });

  it("переименование сохраняется в localStorage", () => {
    const custom = createPreset("Старое имя", [{ id: "commander", position: "e1" }]);
    savePresets([getStandardArmy(), custom]);
    const el = mount(createElement(ArmyPresets));
    const card = el.querySelector<HTMLElement>(`[data-preset-id="${custom.id}"]`)!;
    act(() => card.querySelector<HTMLButtonElement>(".preset-name")!.click());
    const input = el.querySelector<HTMLInputElement>(".preset-name-input")!;
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setter.call(input, "Новое имя");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    act(() => {
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    const saved = loadPresets().find((preset) => preset.id === custom.id);
    expect(saved?.name).toBe("Новое имя");
  });

  it("стандартную армию можно переименовать прямо в карточке", () => {
    const el = mount(createElement(ArmyPresets));
    const card = el.querySelector(`[data-preset-id="${STANDARD_PRESET_ID}"]`)!;
    const nameButton = card.querySelector<HTMLButtonElement>(".preset-name")!;
    expect(nameButton).not.toBeNull();
    act(() => nameButton.click());
    const input = el.querySelector<HTMLInputElement>(".preset-name-input")!;
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setter.call(input, "Моя основа");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    act(() => input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
    expect(loadPresets().find((preset) => preset.id === STANDARD_PRESET_ID)!.name).toBe("Моя основа");
  });

  it("удаление обычного пресета требует подтверждения и удаляет его", () => {
    const custom = createPreset("Удаляемая", [{ id: "commander", position: "e1" }]);
    savePresets([getStandardArmy(), custom]);
    const el = mount(createElement(ArmyPresets));
    const card = el.querySelector<HTMLElement>(`[data-preset-id="${custom.id}"]`)!;
    act(() => card.querySelector<HTMLButtonElement>(".preset-delete")!.click());
    expect(el.querySelector('[role="alertdialog"]')).not.toBeNull();
    expect(text(el)).toContain("Удалить армию «Удаляемая»?");
    act(() => el.querySelector<HTMLButtonElement>(".danger-confirm")!.click());
    expect(cards(el)).toHaveLength(1);
    expect(loadPresets()).toHaveLength(1);
    expect(loadPresets()[0]!.id).toBe(STANDARD_PRESET_ID);
  });

  it("кнопка «Выбрать» сохраняет selectedPresetId и зовёт onSelect", () => {
    const custom = createPreset("Любимая", [{ id: "commander", position: "e1" }]);
    savePresets([getStandardArmy(), custom]);
    let picked = "";
    const el = mount(createElement(ArmyPresets, { onSelect: (preset: { id: string }) => (picked = preset.id) }));
    const card = el.querySelector<HTMLElement>(`[data-preset-id="${custom.id}"]`)!;
    act(() => card.querySelector<HTMLButtonElement>(".preset-select")!.click());
    expect(picked).toBe(custom.id);
    expect(window.localStorage.getItem(SELECTED_PRESET_KEY)).toBe(custom.id);
  });

  it("кнопка «Редактировать» отдаёт пресет в onEdit", () => {
    const custom = createPreset("Правка", [{ id: "commander", position: "e1" }]);
    savePresets([getStandardArmy(), custom]);
    let edited = "";
    const el = mount(createElement(ArmyPresets, { onEdit: (preset: { id: string }) => (edited = preset.id) }));
    const card = el.querySelector<HTMLElement>(`[data-preset-id="${custom.id}"]`)!;
    act(() => card.querySelector<HTMLButtonElement>(".preset-edit")!.click());
    expect(edited).toBe(custom.id);
  });

  it("«Создать новую» отдаёт пустой черновик в onCreate", () => {
    let created: { pieces: unknown[] } | null = null;
    const el = mount(
      createElement(ArmyPresets, {
        onCreate: (preset: { pieces: unknown[] }) => {
          created = preset;
        },
      }),
    );
    act(() => el.querySelector<HTMLButtonElement>('[data-testid="army-preset-create"]')!.click());
    expect(created).not.toBeNull();
    expect((created as unknown as { pieces: unknown[] }).pieces).toEqual([]);
  });

  it("локализуется на английский", () => {
    setLanguage("en");
    const el = mount(createElement(ArmyPresets));
    expect(text(el)).toContain("My armies");
    expect(text(el)).toContain("Standard");
    expect(text(el)).toContain(`of ${MAX_PRESETS}`);
    expect(text(el)).toContain("Select");
    expect(text(el)).not.toContain("Мои армии");
  });

  it("экран не создаёт дублей при повторном монтировании", () => {
    mount(createElement(ArmyPresets));
    act(() => root!.unmount());
    host!.remove();
    root = null;
    host = null;
    mount(createElement(ArmyPresets));
    expect(loadPresets()).toHaveLength(1);
    expect(window.localStorage.getItem(PRESETS_KEY)).toBeTruthy();
  });
});

describe("PresetPicker: модалка выбора армии", () => {
  it("рендерит карточки всех пресетов и подсвечивает выбранный", () => {
    const standard = getStandardArmy();
    const custom = createPreset("Раш", [
      { id: "commander", position: "e1" },
      { id: "knight", position: "b1" },
    ]);
    const el = mount(
      createElement(PresetPicker, {
        presets: [standard, custom],
        selectedPresetId: custom.id,
        onPick: () => undefined,
        onClose: () => undefined,
      }),
    );
    const cardsFound = el.querySelectorAll('[data-testid="preset-picker-card"]');
    expect(cardsFound).toHaveLength(2);
    expect(el.querySelector(".preset-picker-card.active")?.getAttribute("data-preset-id")).toBe(custom.id);
    expect(text(el)).toContain("Выберите армию");
    expect(text(el)).toContain("Стандартная");
    expect(text(el)).toContain("Раш");
  });

  it("клик по карточке отдаёт пресет в onPick", () => {
    const custom = createPreset("Клик", [{ id: "commander", position: "e1" }]);
    let picked = "";
    const el = mount(
      createElement(PresetPicker, {
        presets: [getStandardArmy(), custom],
        onPick: (preset: { id: string }) => (picked = preset.id),
        onClose: () => undefined,
      }),
    );
    act(() => el.querySelector<HTMLButtonElement>(`[data-preset-id="${custom.id}"]`)!.click());
    expect(picked).toBe(custom.id);
  });

  it("в заблокированном состоянии карточки disabled и видна причина", () => {
    const el = mount(
      createElement(PresetPicker, {
        presets: [getStandardArmy()],
        locked: true,
        lockedNote: "Армия отправлена — смена недоступна",
        onPick: () => undefined,
        onClose: () => undefined,
      }),
    );
    const card = el.querySelector<HTMLButtonElement>('[data-testid="preset-picker-card"]')!;
    expect(card.disabled).toBe(true);
    expect(text(el)).toContain("Армия отправлена — смена недоступна");
  });

  it("кнопки «Играть с последней» и «Сменить» показываются по колбэкам", () => {
    const el = mount(
      createElement(PresetPicker, {
        presets: [getStandardArmy()],
        onPick: () => undefined,
        onClose: () => undefined,
        onPlayWithLast: () => undefined,
        onOpenFullList: () => undefined,
      }),
    );
    expect(text(el)).toContain("Играть с последней");
    expect(text(el)).toContain("Сменить");
  });

  it("без колбэков дополнительных кнопок нет и стандарт не удаляется", () => {
    const el = mount(
      createElement(PresetPicker, {
        presets: [getStandardArmy()],
        onPick: () => undefined,
        onClose: () => undefined,
      }),
    );
    expect(text(el)).not.toContain("Играть с последней");
    expect(text(el)).not.toContain("Удалить");
  });
});

describe("ArmyPresets: рекомендации по диапазону веса", () => {
  /**
   * Стандартный состав после баланса task 29 весит 23 (маг льда 5 → 4) —
   * база для наборов нужного веса.
   */
  const STANDARD_PIECES = getStandardArmy().pieces.map(p => p.id === "striker" ? {...p, id: "shieldbearer"} : p);

  /** Набор фигур нужного класса: light 24, medium 31, heavy 39. */
  function piecesWeighing(target: "light" | "medium" | "heavy") {
    // 23 + пешка 1 = 24 — ровно потолок лёгкого класса.
    if (target === "light") return [...STANDARD_PIECES, { id: "pawn", position: "a2" }];
    if (target === "medium") {
      // 23 + дракон 8 = 31 (диапазон 25–36).
      return [...STANDARD_PIECES, { id: "dragon", position: "h2" }];
    }
    // 23 + дракон 8 + маг льда 4 + жрец 4 = 39 (диапазон 37–50).
    return [
      ...STANDARD_PIECES,
      { id: "dragon", position: "h2" },
      { id: "iceMage", position: "g2" },
      { id: "priest", position: "f2" },
    ];
  }

  /**
   * Три армии по классам:
   * — light 24 (стандарт + пешка) → «Рекомендуется» под режим 24;
   * — medium 31 (стандарт + дракон) → «Рекомендуется» под режим 36;
   * — heavy 39 (стандарт + дракон + маг льда + жрец) → «Рекомендуется» под 50
   *   и блокировка под 36/24 (пресет собран под более тяжёлый режим).
   */
  function seedRangePresets() {
    const light = createPreset("Лёгкая 24", piecesWeighing("light"), { weightLimit: 24 });
    const medium = createPreset("Средняя 31", piecesWeighing("medium"), { weightLimit: 36 });
    const heavy = createPreset("Тяжёлая 39", piecesWeighing("heavy"), { weightLimit: 50 });
    savePresets([light, medium, heavy]);
    return { light, medium, heavy };
  }

  it("диапазоны режимов: 24 → 1–24, 36 → 25–36, 50 → 37–50", () => {
    expect(recommendedRangeForLimit(24)).toEqual({ min: 1, max: 24 });
    expect(recommendedRangeForLimit(36)).toEqual({ min: 25, max: 36 });
    expect(recommendedRangeForLimit(50)).toEqual({ min: 37, max: 50 });
    // Legacy-лимиты тоже получают диапазон своего класса.
    expect(recommendedRangeForLimit(30)).toEqual({ min: 25, max: 36 });
  });

  it("под режим 36 армия весом 32 помечена «Рекомендуется» (зелёный)", () => {
    const { medium } = seedRangePresets();
    const el = mount(createElement(ArmyPresets, { recommendedWeightLimit: 36 }));
    const card = el.querySelector<HTMLElement>(`[data-preset-id="${medium.id}"]`)!;
    expect(card.getAttribute("data-recommended")).toBe("true");
    expect(card.getAttribute("data-suitable")).toBeNull();
    const badge = card.querySelector('[data-testid="preset-recommended-badge"]')!;
    expect(badge.textContent).toContain("Рекомендуется");
    expect(badge.className).toContain("recommended");
  });

  it("под режим 36 лёгкая армия (24) — «Подходит» (жёлтый), без рекомендации", () => {
    const { light } = seedRangePresets();
    const el = mount(createElement(ArmyPresets, { recommendedWeightLimit: 36 }));
    const card = el.querySelector<HTMLElement>(`[data-preset-id="${light.id}"]`)!;
    expect(card.getAttribute("data-suitable")).toBe("true");
    expect(card.getAttribute("data-recommended")).toBeNull();
    const badge = card.querySelector('[data-testid="preset-suitable-badge"]')!;
    expect(badge.textContent).toContain("Подходит");
    expect(badge.className).toContain("suitable");
    // Выбрать можно — армия не превышает лимит.
    expect(card.querySelector<HTMLButtonElement>('[data-testid="preset-select"]')!.disabled).toBe(false);
  });

  it("под режим 24 лёгкая армия (24) рекомендуется, пресет под 36 — блокируется", () => {
    const { light, medium } = seedRangePresets();
    const el = mount(createElement(ArmyPresets, { recommendedWeightLimit: 24 }));
    const lightCard = el.querySelector<HTMLElement>(`[data-preset-id="${light.id}"]`)!;
    const mediumCard = el.querySelector<HTMLElement>(`[data-preset-id="${medium.id}"]`)!;
    expect(lightCard.getAttribute("data-recommended")).toBe("true");
    // Пресет собран под более тяжёлый режим (36) — под 24 он заблокирован.
    expect(mediumCard.getAttribute("data-too-heavy")).toBe("true");
    expect(mediumCard.getAttribute("data-recommended")).toBeNull();
  });

  it("под режим 50 легкая (24) и средняя (32) — «Подходит», тяжёлая (41) рекомендуется", () => {
    const { light, medium, heavy } = seedRangePresets();
    const el = mount(createElement(ArmyPresets, { recommendedWeightLimit: 50 }));
    const lightCard = el.querySelector<HTMLElement>(`[data-preset-id="${light.id}"]`)!;
    const mediumCard = el.querySelector<HTMLElement>(`[data-preset-id="${medium.id}"]`)!;
    const heavyCard = el.querySelector<HTMLElement>(`[data-preset-id="${heavy.id}"]`)!;
    // Вес 24/32 < 37 → не рекомендованы (диапазон 50-го режима — 37–50), но выбирать можно.
    expect(lightCard.getAttribute("data-suitable")).toBe("true");
    expect(mediumCard.getAttribute("data-suitable")).toBe("true");
    expect(lightCard.getAttribute("data-recommended")).toBeNull();
    expect(mediumCard.getAttribute("data-too-heavy")).toBeNull();
    // Тяжёлая армия весом 41 попадает в диапазон тяжёлого режима.
    expect(heavyCard.getAttribute("data-recommended")).toBe("true");
  });

  it("режим 36: средние (25–36) рекомендуются, лёгкие (1–24) «Подходит», тяжёлые (37–50) блокируются", () => {
    const { light, medium, heavy } = seedRangePresets();
    const el = mount(createElement(ArmyPresets, { recommendedWeightLimit: 36 }));
    const card = (id: string) => el.querySelector<HTMLElement>(`[data-preset-id="${id}"]`)!;

    expect(card(medium.id).getAttribute("data-recommended")).toBe("true");
    expect(card(light.id).getAttribute("data-suitable")).toBe("true");
    expect(card(heavy.id).getAttribute("data-too-heavy")).toBe("true");
    expect(card(heavy.id).querySelector<HTMLButtonElement>('[data-testid="preset-select"]')!.disabled).toBe(true);
    // Видимое предупреждение о перевесе (красный бейдж).
    expect(card(heavy.id).querySelector('[data-testid="preset-too-heavy"]')!.textContent).toContain(
      "Вес армии превышает лимит режима",
    );
    // Сортировка: рекомендуемые → подходящие → заблокированные.
    const order = [...el.querySelectorAll<HTMLElement>("[data-preset-id]")].map((item) =>
      item.getAttribute("data-preset-id"),
    );
    expect(order).toEqual([medium.id, light.id, heavy.id]);
  });

  it("режим 24: лёгкие рекомендуются, средние и тяжёлые блокируются", () => {
    const { light, medium, heavy } = seedRangePresets();
    const el = mount(createElement(ArmyPresets, { recommendedWeightLimit: 24 }));
    const card = (id: string) => el.querySelector<HTMLElement>(`[data-preset-id="${id}"]`)!;

    expect(card(light.id).getAttribute("data-recommended")).toBe("true");
    expect(card(medium.id).getAttribute("data-too-heavy")).toBe("true");
    expect(card(heavy.id).getAttribute("data-too-heavy")).toBe("true");
    expect(card(medium.id).getAttribute("data-recommended")).toBeNull();
    expect(card(heavy.id).getAttribute("data-recommended")).toBeNull();
  });

  it("режим 50: тяжёлые (37–50) рекомендуются, средние и лёгкие — «Подходит»", () => {
    const { light, medium, heavy } = seedRangePresets();
    const el = mount(createElement(ArmyPresets, { recommendedWeightLimit: 50 }));
    const card = (id: string) => el.querySelector<HTMLElement>(`[data-preset-id="${id}"]`)!;

    expect(card(heavy.id).getAttribute("data-recommended")).toBe("true");
    expect(card(medium.id).getAttribute("data-suitable")).toBe("true");
    expect(card(light.id).getAttribute("data-suitable")).toBe("true");
    expect(card(heavy.id).getAttribute("data-too-heavy")).toBeNull();
  });

  it("без recommendedWeightLimit бейджей рекомендаций нет", () => {
    seedRangePresets();
    const el = mount(createElement(ArmyPresets));
    expect(el.querySelectorAll('[data-testid="preset-recommended-badge"]')).toHaveLength(0);
    expect(el.querySelectorAll('[data-testid="preset-suitable-badge"]')).toHaveLength(0);
  });

  it("сортировка: рекомендуемые → подходящие → тяжёлые (disabled)", () => {
    const { medium, light, heavy } = seedRangePresets();
    // Сначала нарочно ставим тяжёлую первой в localStorage.
    savePresets([heavy, light, medium]);
    const el = mount(createElement(ArmyPresets, { recommendedWeightLimit: 36 }));
    const order = cards(el).map((card) => card.getAttribute("data-preset-id"));
    expect(order[0]).toBe(medium.id);
    expect(order[order.length - 1]).toBe(heavy.id);
    expect(order.indexOf(light.id)).toBeLessThan(order.indexOf(heavy.id));
    // Все рекомендуемые идут раньше всех подходящих, а тяжёлые — в конце.
    const flags = cards(el).map((card) => card.getAttribute("data-recommended") === "true");
    const firstNonRecommended = flags.indexOf(false);
    expect(flags.slice(firstNonRecommended).every((flag) => !flag)).toBe(true);
    expect(cards(el)[cards(el).length - 1]!.getAttribute("data-too-heavy")).toBe("true");
  });

  it("пресет под другой режим (50) под 36 блокируется красным предупреждением", () => {
    const { heavy } = seedRangePresets();
    const el = mount(createElement(ArmyPresets, { recommendedWeightLimit: 36 }));
    const card = el.querySelector<HTMLElement>(`[data-preset-id="${heavy.id}"]`)!;
    expect(card.getAttribute("data-too-heavy")).toBe("true");
    const warning = card.querySelector('[data-testid="preset-too-heavy"]');
    expect(warning).not.toBeNull();
    expect(warning!.textContent).toContain("Вес армии превышает лимит режима");
    expect(card.querySelector<HTMLButtonElement>('[data-testid="preset-select"]')!.disabled).toBe(true);
  });

  it("армия тяжелее лимита режима тоже блокируется (вес > 36)", () => {
    // Пресет помечен лимитом 36, но армия весит 23 + дракон 8 + маг льда 5 + жрец 4 = 40 > 36.
    const overweightPieces = [
      ...STANDARD_PIECES,
      { id: "dragon", position: "h2" },
      { id: "iceMage", position: "g2" },
      { id: "priest", position: "f2" },
    ];
    const overweight = createPreset("Перевес", overweightPieces, { weightLimit: 36 });
    savePresets([getStandardArmy(), overweight]);
    const el = mount(createElement(ArmyPresets, { recommendedWeightLimit: 36 }));
    const card = el.querySelector<HTMLElement>(`[data-preset-id="${overweight.id}"]`)!;
    expect(card.getAttribute("data-too-heavy")).toBe("true");
    expect(card.querySelector<HTMLButtonElement>('[data-testid="preset-select"]')!.disabled).toBe(true);
  });

  it("карточка показывает рекомендуемый диапазон режима", () => {
    seedRangePresets();
    const el = mount(createElement(ArmyPresets, { recommendedWeightLimit: 36 }));
    const note = el.querySelector('[data-testid="preset-recommended-range"]');
    expect(note).not.toBeNull();
    expect(note!.textContent).toContain("25");
    expect(note!.textContent).toContain("36");
  });

  it("PresetPicker использует тот же диапазон: 26 под 36 рекомендуется, под 24 — «Подходит»", () => {
    const { medium } = seedRangePresets();
    const el = mount(
      createElement(PresetPicker, {
        presets: loadPresets(),
        recommendedWeightLimit: 36,
        weightLimit: 36,
        onPick: () => undefined,
        onClose: () => undefined,
      }),
    );
    const card = el.querySelector<HTMLButtonElement>(`[data-testid="preset-picker-card"][data-preset-id="${medium.id}"]`)!;
    expect(card.getAttribute("data-recommended")).toBe("true");
    expect(card.disabled).toBe(false);
  });

  it("клик по заблокированному пресету не выбирает его", () => {
    const { heavy } = seedRangePresets();
    let picked = "";
    const el = mount(
      createElement(ArmyPresets, {
        recommendedWeightLimit: 36,
        onSelect: (preset: { id: string }) => (picked = preset.id),
      }),
    );
    const card = el.querySelector<HTMLElement>(`[data-preset-id="${heavy.id}"]`)!;
    const select = card.querySelector<HTMLButtonElement>('[data-testid="preset-select"]')!;
    expect(select.disabled).toBe(true);
    act(() => select.click());
    expect(picked).toBe("");
    expect(window.localStorage.getItem(SELECTED_PRESET_KEY)).not.toBe(heavy.id);
  });

  it("выбор лёгкого пресета под 36 разрешён", () => {
    const { light } = seedRangePresets();
    let picked = "";
    const el = mount(
      createElement(ArmyPresets, {
        recommendedWeightLimit: 36,
        onSelect: (preset: { id: string }) => (picked = preset.id),
      }),
    );
    act(() =>
      el.querySelector<HTMLButtonElement>(`[data-preset-id="${light.id}"] [data-testid="preset-select"]`)!.click(),
    );
    expect(picked).toBe(light.id);
  });

  it("фильтр «Показать только подходящие» скрывает тяжёлые", () => {
    const { heavy } = seedRangePresets();
    const el = mount(createElement(ArmyPresets, { recommendedWeightLimit: 36 }));
    const total = cards(el).length;
    const heavyCount = cards(el).filter((card) => card.getAttribute("data-too-heavy") === "true").length;
    const filter = el.querySelector<HTMLButtonElement>('[data-testid="army-presets-filter"]')!;
    expect(filter.textContent).toContain("Показать только подходящие");
    act(() => filter.click());
    // Тяжёлые пресеты скрыты, рекомендуемые и подходящие остались.
    expect(heavyCount).toBeGreaterThan(0);
    expect(cards(el)).toHaveLength(total - heavyCount);
    expect(el.querySelector(`[data-preset-id="${heavy.id}"]`)).toBeNull();
    expect(cards(el).every((card) => card.getAttribute("data-too-heavy") === null)).toBe(true);
    // Повторный клик возвращает все.
    act(() => el.querySelector<HTMLButtonElement>('[data-testid="army-presets-filter"]')!.click());
    expect(cards(el)).toHaveLength(total);
  });

  it("фильтр «только подходящие» оставляет доступные и скрывает тяжёлые", () => {
    // Тяжесть определяется фактическим весом (41), а не лимитом пресета.
    const heavy = createPreset("Под 50", piecesWeighing("heavy"), { weightLimit: 50 });
    savePresets([getStandardArmy(), heavy]);
    const el = mount(createElement(ArmyPresets, { recommendedWeightLimit: 24 }));
    act(() => el.querySelector<HTMLButtonElement>('[data-testid="army-presets-filter"]')!.click());
    // Единственная доступная — стандартная лёгкая армия (вес 24).
    expect(cards(el)).toHaveLength(1);
    expect(cards(el)[0]!.getAttribute("data-preset-id")).toBe(STANDARD_PRESET_ID);
    expect(cards(el)[0]!.getAttribute("data-too-heavy")).toBeNull();
    // Тяжёлый пресет (41 > 24) скрыт.
    expect(el.querySelector(`[data-preset-id="${heavy.id}"]`)).toBeNull();
  });

  it("фильтра нет, если режим не выбран", () => {
    seedRangePresets();
    const el = mount(createElement(ArmyPresets));
    expect(el.querySelector('[data-testid="army-presets-filter"]')).toBeNull();
  });

  it("карточка подписывает лимит пресета как «Лимит сборки» (это не лимит режима)", () => {
    seedRangePresets();
    const el = mount(createElement(ArmyPresets, { recommendedWeightLimit: 36 }));
    // Три армии в фикстуре (стандарт больше не добавляется автоматически).
    expect(el.querySelectorAll('[data-testid="preset-weight-limit"]').length).toBe(3);
    expect(text(el)).toContain("Лимит сборки");
    // Чтобы не путать с лимитом режима, старая подпись убрана из карточки.
    expect(text(el)).not.toContain("Лимит режима");
  });

  it("PresetPicker помечает рекомендуемый и блокирует тяжёлый", () => {
    // Стандарт теперь лёгкий (24), поэтому «тяжёлый» задаём пресетом под 50.
    const standard = createPreset("Под 50", piecesWeighing("heavy"), { weightLimit: 50 });
    const match = createPreset("Под 36", piecesWeighing("medium"), { weightLimit: 36 });
    const el = mount(
      createElement(PresetPicker, {
        presets: [standard, match],
        recommendedWeightLimit: 36,
        weightLimit: 36,
        onPick: () => undefined,
        onClose: () => undefined,
      }),
    );
    const matchCard = el.querySelector<HTMLButtonElement>(`[data-testid="preset-picker-card"][data-preset-id="${match.id}"]`)!;
    const standardCard = el.querySelector<HTMLButtonElement>(`[data-testid="preset-picker-card"][data-preset-id="${standard.id}"]`)!;
    expect(matchCard.getAttribute("data-recommended")).toBe("true");
    expect(matchCard.disabled).toBe(false);
    expect(standardCard.getAttribute("data-too-heavy")).toBe("true");
    expect(standardCard.disabled).toBe(true);
  });

  /**
   * Регрессия: доступность армии определяется ФАКТИЧЕСКИМ весом состава,
   * а `weightLimit` пресета — только метаданные «под какой лимит собиралась».
   */
  describe("доступность по фактическому весу, а не по weightLimit пресета", () => {
    /** Лёгкая армия (вес 24), сохранённая под лимит 50. */
    function lightUnder50() {
      return createPreset("ЛТ 24/50", piecesWeighing("light"), { weightLimit: 50 });
    }

    /** Карточка по id с проверкой доступности и статуса. */
    function expectCard(
      el: HTMLElement,
      preset: { id: string },
      status: "recommended" | "suitable" | "blocked",
    ) {
      const card = el.querySelector<HTMLElement>(`[data-preset-id="${preset.id}"]`)!;
      const select = card.querySelector<HTMLButtonElement>('[data-testid="preset-select"]')!;
      if (status === "blocked") {
        expect(card.getAttribute("data-too-heavy")).toBe("true");
        expect(card.getAttribute("data-recommended")).toBeNull();
        expect(card.getAttribute("data-suitable")).toBeNull();
        expect(select.disabled).toBe(true);
        expect(card.querySelector('[data-testid="preset-too-heavy"]')).not.toBeNull();
      } else {
        expect(card.getAttribute("data-too-heavy")).toBeNull();
        expect(card.querySelector('[data-testid="preset-too-heavy"]')).toBeNull();
        expect(select.disabled).toBe(false);
        expect(card.getAttribute("data-recommended")).toBe(status === "recommended" ? "true" : null);
        expect(card.getAttribute("data-suitable")).toBe(status === "suitable" ? "true" : null);
      }
    }

    it("вес 24 при weightLimit 50 в режиме 24: ДОСТУПНА и «Рекомендуется»", () => {
      const lt = lightUnder50();
      savePresets([lt]);
      const el = mount(createElement(ArmyPresets, { recommendedWeightLimit: 24 }));
      expectCard(el, lt, "recommended");
      expect(text(el)).not.toContain("Вес армии превышает лимит режима");
    });

    it("вес 24 при weightLimit 50 в режиме 36: ДОСТУПНА и «Подходит»", () => {
      const lt = lightUnder50();
      savePresets([lt]);
      const el = mount(createElement(ArmyPresets, { recommendedWeightLimit: 36 }));
      expectCard(el, lt, "suitable");
    });

    it("вес 37 при weightLimit 24 в режиме 36: ЗАБЛОКИРОВАНА (37 > 36)", () => {
      // Тяжёлый состав (41) с обманчиво малым weightLimit.
      const heavy = createPreset("ТТ 41/24", piecesWeighing("heavy"), { weightLimit: 24 });
      savePresets([heavy]);
      const el = mount(createElement(ArmyPresets, { recommendedWeightLimit: 36 }));
      expectCard(el, heavy, "blocked");
      expect(el.querySelector('[data-testid="preset-too-heavy"]')!.textContent).toContain(
        "Вес армии превышает лимит режима",
      );
    });

    it("вес ровно L доступен в режиме L (inclusive)", () => {
      // Ровно 24 (граница лёгкого): стандарт 23 + пешка 1 = 24 — проходит режим 24.
      const exact24 = createPreset(
        "Ровно 24",
        [...STANDARD_PIECES, { id: "pawn", position: "a2" }],
        { weightLimit: 24 },
      );
      expect(presetWeight(exact24)).toBe(24);
      savePresets([exact24]);
      const el = mount(createElement(ArmyPresets, { recommendedWeightLimit: 24 }));
      expectCard(el, exact24, "recommended");
      // Ровно 36 в режиме 36 тоже доступно: 23 + дракон 8 + кристалл 3 + 2 пешки = 36.
      const exact36 = createPreset(
        "Ровно 36",
        [
          ...STANDARD_PIECES,
          { id: "dragon", position: "h2" },
          { id: "manaCrystal", position: "g2" },
          { id: "pawn", position: "a2" },
          { id: "pawn", position: "b2" },
        ],
        { weightLimit: 36 },
      );
      expect(presetWeight(exact36)).toBe(36);
      savePresets([exact36]);
      const el36 = mount(createElement(ArmyPresets, { recommendedWeightLimit: 36 }));
      expectCard(el36, exact36, "recommended");
    });

    it("три сценария: ЛТ 24/50, СТ 36/36, ТТ 50/50", () => {
      // ЛТ: вес 24 (стандарт 23 + пешка), собран под 50.
      const lt = createPreset("ЛТ", piecesWeighing("light"), { weightLimit: 50 });
      // СТ: вес ровно 36 (23 + дракон 8 + кристалл 3 + 2 пешки), собран под 36.
      const st = createPreset(
        "СТ",
        [
          ...STANDARD_PIECES,
          { id: "dragon", position: "h2" },
          { id: "manaCrystal", position: "g2" },
          { id: "pawn", position: "a2" },
          { id: "pawn", position: "b2" },
        ],
        { weightLimit: 36 },
      );
      // ТТ: вес ровно 50 (23 + дракон 8 + 3 мага 12 + жрец 4 + кристалл 3).
      const tt = createPreset(
        "ТТ",
        [
          ...STANDARD_PIECES,
          { id: "dragon", position: "h2" },
          { id: "iceMage", position: "g2" },
          { id: "iceMage", position: "f2" },
          { id: "iceMage", position: "e2" },
          { id: "priest", position: "h3" },
          { id: "manaCrystal", position: "d2" },
        ],
        { weightLimit: 50 },
      );
      expect([presetWeight(lt), presetWeight(st), presetWeight(tt)]).toEqual([24, 36, 50]);
      savePresets([lt, st, tt]);

      // Новичок (24): ЛТ рекомендуется, СТ и ТТ блокируются.
      const novice = mount(createElement(ArmyPresets, { recommendedWeightLimit: 24 }));
      expectCard(novice, lt, "recommended");
      expectCard(novice, st, "blocked");
      expectCard(novice, tt, "blocked");

      // Опытный (36): СТ рекомендуется, ЛТ «Подходит» (24 ≤ 36), ТТ блокируется.
      const expert = mount(createElement(ArmyPresets, { recommendedWeightLimit: 36 }));
      expectCard(expert, st, "recommended");
      expectCard(expert, lt, "suitable");
      expectCard(expert, tt, "blocked");

      // Мастер (50): ТТ рекомендуется, ЛТ и СТ «Подходит», все доступны.
      const master = mount(createElement(ArmyPresets, { recommendedWeightLimit: 50 }));
      expectCard(master, tt, "recommended");
      expectCard(master, lt, "suitable");
      expectCard(master, st, "suitable");
    });

    it("PresetPicker: вес 24 при weightLimit 50 доступен в режиме 24", () => {
      const lt = lightUnder50();
      const el = mount(
        createElement(PresetPicker, {
          presets: [lt],
          recommendedWeightLimit: 24,
          weightLimit: 24,
          onPick: () => undefined,
          onClose: () => undefined,
        }),
      );
      const card = el.querySelector<HTMLButtonElement>(`[data-testid="preset-picker-card"]`)!;
      expect(card.disabled).toBe(false);
      expect(card.getAttribute("data-too-heavy")).toBeNull();
      expect(card.getAttribute("data-recommended")).toBe("true");
    });
  });
});
