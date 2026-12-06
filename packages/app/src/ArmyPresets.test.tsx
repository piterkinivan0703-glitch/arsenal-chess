// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import ArmyPresets, { PREVIEW_GLYPHS, PresetPicker, presetWeight, previewPieces } from "./ArmyPresets";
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

describe("ArmyPresets: экран «Мои армии»", () => {
  it("без параметров показывает стандартную армию с бейджем, весом и счётчиком", () => {
    const el = mount(createElement(ArmyPresets));
    expect(el.querySelector('[data-testid="army-presets-screen"]')).not.toBeNull();
    expect(text(el)).toContain("Мои армии");
    expect(cards(el)).toHaveLength(1);
    expect(cards(el)[0]!.getAttribute("data-preset-id")).toBe(STANDARD_PRESET_ID);
    expect(text(cards(el)[0]!)).toContain("Стандартная");
    expect(text(cards(el)[0]!)).toContain("26/50");
    expect(text(cards(el)[0]!)).toContain("12 фигур");
    expect(text(el)).toContain("1 из 10");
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
    expect(text(el)).toContain("2 из 10");
  });

  it("удаление стандартной армии заблокировано, у обычной — доступно", () => {
    savePresets([getStandardArmy(), createPreset("Своя", [{ id: "commander", position: "e1" }])]);
    const el = mount(createElement(ArmyPresets));
    const buttons = [...el.querySelectorAll<HTMLButtonElement>(".preset-delete")];
    expect(buttons).toHaveLength(2);
    expect(buttons.filter((button) => button.disabled)).toHaveLength(1);
    expect(buttons.find((button) => button.disabled)?.closest("[data-preset-id]")?.getAttribute("data-preset-id")).toBe(
      STANDARD_PRESET_ID,
    );
  });

  it("помечает выбранный пресет бейджем «Выбрана»", () => {
    const custom = createPreset("Избранная", [{ id: "commander", position: "e1" }]);
    savePresets([getStandardArmy(), custom]);
    const el = mount(createElement(ArmyPresets, { selectedPresetId: custom.id }));
    const active = el.querySelector(".preset-card.selected");
    expect(active?.getAttribute("data-preset-id")).toBe(custom.id);
    expect(text(el)).toContain("Выбрана");
  });

  it("при 10 пресетах кнопка создания заблокирована текстом лимита", () => {
    const list = [getStandardArmy()];
    for (let i = 1; i < MAX_PRESETS; i += 1) {
      list.push(createPreset(`Армия ${i}`, [{ id: "commander", position: "e1" }]));
    }
    savePresets(list);
    const el = mount(createElement(ArmyPresets));
    expect(cards(el)).toHaveLength(MAX_PRESETS);
    const create = el.querySelector<HTMLButtonElement>('[data-testid="army-preset-create"]')!;
    expect(create.disabled).toBe(true);
    expect(create.textContent).toContain("Достигнут лимит (10)");
  });

  it("при 9 пресетах создание ещё доступно", () => {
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
    expect(text(el)).toContain("ещё +6");
  });

  it("previewPieces и presetWeight считают по стандарту", () => {
    const standard = getStandardArmy();
    expect(previewPieces(standard).shown).toHaveLength(PREVIEW_GLYPHS);
    expect(previewPieces(standard).extra).toBe(standard.pieces.length - PREVIEW_GLYPHS);
    expect(presetWeight(standard)).toBe(26);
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
    const nameButton = el.querySelector<HTMLButtonElement>(".preset-name:not(.static)")!;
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
    act(() => el.querySelector<HTMLButtonElement>(".preset-name:not(.static)")!.click());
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

  it("стандартную армию нельзя переименовать в карточке (статичный заголовок)", () => {
    const el = mount(createElement(ArmyPresets));
    expect(el.querySelector(".preset-name:not(.static)")).toBeNull();
    expect(el.querySelector(".preset-name.static")?.textContent).toContain("Стандартная");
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
    expect(text(el)).toContain("of 10");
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
