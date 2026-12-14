// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import Collection from "./Collection";
import {
  COSMETIC_ITEMS,
  createAccount,
} from "@arsenal/cosmetics";
import type { CosmeticAccount, CosmeticItem, CosmeticType } from "@arsenal/cosmetics";
import { setLanguage } from "./i18n";

/**
 * Task 34: новые предметы кастомизации в «Коллекции».
 *
 * Доски (поляна/замок/море/космос/сакура), наборы фигур (фэнтези/роботы/
 * нежить/стража/ниндзя/пираты/животные) и бесплатные цветовые темы:
 * вкладка, карточки, цены, бейдж «Бесплатно» и отсутствие покупки для тем.
 */

let root: Root | null = null;
let host: HTMLElement | null = null;
const noop = () => undefined;

function mountCollection(account: CosmeticAccount, onBuy: (item: CosmeticItem) => void = noop): HTMLElement {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => {
    root!.render(
      createElement(Collection, {
        account,
        onBack: noop,
        onBuy,
        onEquip: noop,
        onUnequip: noop,
        onClaimDaily: noop,
      }),
    );
  });
  return host;
}

function tab(el: HTMLElement, label: string): HTMLElement {
  const button = [...el.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((entry) =>
    (entry.textContent ?? "").includes(label),
  );
  if (!button) throw new Error(`Нет вкладки «${label}»`);
  return button;
}

const card = (el: HTMLElement, id: string): HTMLElement | null =>
  el.querySelector<HTMLElement>(`[data-cosmetic-id="${id}"]`);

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
});

describe("Коллекция: новые доски", () => {
  it("пять новых досок показаны с ценами из ТЗ", () => {
    const el = mountCollection(createAccount("p_test", 1000));
    const expected: Array<[string, number]> = [
      ["board-forest", 75],
      ["board-castle", 100],
      ["board-ocean", 80],
      ["board-cosmos", 120],
      ["board-sakura", 90],
    ];
    for (const [id, price] of expected) {
      const item = card(el, id);
      expect(item, id).not.toBeNull();
      expect(item!.textContent).toContain(String(price));
      // Превью доски — сетка 4×4.
      expect(item!.querySelector(".board-preview")).not.toBeNull();
    }
  });
});

describe("Коллекция: новые наборы фигур", () => {
  it("семь наборов на вкладке «Фигуры» с превью глифов", () => {
    const el = mountCollection(createAccount("p_test", 1000));
    act(() => tab(el, "Фигуры").click());
    const ids = [
      "figures-fantasy",
      "figures-robots",
      "figures-undead",
      "figures-royal",
      "figures-ninja",
      "figures-pirates",
      "figures-animals",
    ];
    for (const id of ids) {
      const item = card(el, id);
      expect(item, id).not.toBeNull();
      expect(item!.querySelector(".figure-preview")).not.toBeNull();
    }
    expect(card(el, "figures-fantasy")!.textContent).toContain("200");
    expect(card(el, "figures-robots")!.textContent).toContain("250");
  });

  it("наборы фигур применяют палитру: глиф помечен data-skinned", () => {
    const el = mountCollection(createAccount("p_test", 1000));
    act(() => tab(el, "Фигуры").click());
    const glyph = card(el, "figures-ninja")!.querySelector("[data-skinned]");
    expect(glyph).not.toBeNull();
    expect(glyph!.getAttribute("data-skinned")).toBe("true");
    expect(glyph!.getAttribute("data-skin")).toBe("ninja");
  });
});

describe("Коллекция: вкладка «Темы» = только глобальные темы сайта", () => {
  it("«Темы» показывают 8 тем сайта (site_theme), а не темы доски", () => {
    const el = mountCollection(createAccount("p_test", 0));
    const themesTab = tab(el, "Темы");
    expect(themesTab.textContent).toContain("8");
    act(() => themesTab.click());
    const siteThemes = COSMETIC_ITEMS.filter((item) => item.type === "site_theme");
    expect(siteThemes).toHaveLength(8);
    for (const theme of siteThemes) {
      expect(card(el, theme.id), theme.id).not.toBeNull();
    }
  });

  it("стандартная тема бесплатна и сразу экипирована; после смены доступна при нулевом балансе", () => {
    const picked: string[] = [];
    const account = createAccount("p_test", 0);
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    const render = () => createElement(Collection, { account, onBack: noop, onBuy: noop, onEquip: (item: CosmeticItem) => picked.push(item.id), onUnequip: noop, onClaimDaily: noop });
    act(() => root!.render(render()));
    act(() => tab(host!, "Темы").click());
    const initial = card(host!, "site-default")!;
    expect(initial.textContent).toContain("Стандартная");
    expect(initial.textContent).toContain("Бесплатно");
    expect(initial.textContent).toContain("Экипировано");
    expect(initial.querySelector('[data-preview-theme="site-default"]')?.getAttribute('style')).toContain('rgb(16, 18, 19)');
    account.equipped = { ...account.equipped, site_theme: 'site-light' };
    act(() => root!.render(render()));
    const button = [...card(host!, "site-default")!.querySelectorAll('button')].find(entry => entry.textContent?.includes('Экипировать'))!;
    expect(button.disabled).toBe(false);
    act(() => button.click());
    expect(picked).toEqual(['site-default']);
  });

  it("темы доски (color_theme) больше НЕ выведены в витрину магазина", () => {
    const el = mountCollection(createAccount("p_test", 1000));
    act(() => tab(el, "Темы").click());
    // Ни одной карточки темы доски: их витрина убрана, чтобы не было двух «Тем».
    for (const item of COSMETIC_ITEMS.filter((entry) => entry.type === "color_theme")) {
      expect(card(el, item.id), item.id).toBeNull();
    }
    // Глобальные темы сайта на месте.
    expect(card(el, "site-dark")).not.toBeNull();
  });

  it("название вкладки переведено: никаких сырых i18n-ключей", () => {
    const el = mountCollection(createAccount("p_test", 0));
    const labels = [...el.querySelectorAll('[role="tab"]')].map((entry) => entry.textContent ?? "");
    expect(labels.join(" | ")).not.toContain("collection.");
    expect(labels.join(" | ")).not.toContain("siteThemes");
    expect(labels.some((label) => label.includes("Темы"))).toBe(true);
  });

  it("перевод вкладки работает и на английском", () => {
    setLanguage("en");
    const el = mountCollection(createAccount("p_test", 0));
    const labels = [...el.querySelectorAll('[role="tab"]')].map((entry) => entry.textContent ?? "");
    expect(labels.join(" | ")).not.toContain("collection.");
    expect(labels.some((label) => label.includes("Themes"))).toBe(true);
    act(() => tab(el, "Themes").click());
    expect(card(el, "site-default")!.textContent).toContain("Default");
    expect(card(el, "site-default")!.textContent).not.toContain("collection.");
    setLanguage("ru");
  });
});

describe("Коллекция: регрессия старых предметов", () => {
  it("базовые предметы бесплатны и экипируются при нулевом балансе", () => {
    const selected: string[] = [];
    const account = { ...createAccount("p_test", 0), equipped: {} };
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    act(() => root!.render(createElement(Collection, {
      account, onBack: noop, onBuy: () => { throw new Error("Покупка бесплатного предмета"); },
      onEquip: (item: CosmeticItem) => selected.push(item.id), onUnequip: noop, onClaimDaily: noop,
    })));
    for (const [id, label] of [["board-graphite", "Доски"], ["figures-classic", "Фигуры"]] as const) {
      act(() => tab(host!, label).click());
      const item = card(host!, id)!;
      expect(item.textContent).toContain("Бесплатно");
      expect(item.textContent).not.toContain("Купить");
      const button = [...item.querySelectorAll("button")].find((entry) => entry.textContent?.includes("Экипировать"));
      expect(button).toBeDefined();
      expect(button!.disabled).toBe(false);
      act(() => button!.click());
    }
    expect(selected).toEqual(["board-graphite", "figures-classic"]);
  });

  it("базовые предметы уже экипированы у нового игрока", () => {
    const el = mountCollection(createAccount("p_test", 0));
    expect(card(el, "board-graphite")!.textContent).toContain("Экипировано");
    act(() => tab(el, "Фигуры").click());
    expect(card(el, "figures-classic")!.textContent).toContain("Экипировано");
  });

  it("альтернативная экипировка снимает подсветку с дефолтов", () => {
    const account = { ...createAccount("p_test", 500), owned: ["board-castle", "figures-neon"], equipped: { board_skin: "board-castle", figure_skin: "figures-neon" } };
    const el = mountCollection(account);
    expect(card(el, "board-graphite")!.classList.contains("equipped")).toBe(false);
    expect(card(el, "board-castle")!.classList.contains("equipped")).toBe(true);
    act(() => tab(el, "Фигуры").click());
    expect(card(el, "figures-classic")!.classList.contains("equipped")).toBe(false);
    expect(card(el, "figures-neon")!.classList.contains("equipped")).toBe(true);
  });

  it("старые доски и фигуры на месте со своими ценами", () => {
    const el = mountCollection(createAccount("p_test", 1000));
    expect(card(el, "board-graphite")!.textContent).toContain("Бесплатно");
    expect(card(el, "board-neon")!.textContent).toContain("300");
    act(() => tab(el, "Фигуры").click());
    expect(card(el, "figures-classic")).not.toBeNull();
    expect(card(el, "figures-neon")!.textContent).toContain("200");
  });

  it("в магазине четыре вкладки и среди них нет color_theme", () => {
    const types: CosmeticType[] = [
      "board_skin",
      "figure_skin",
      "site_theme",
      "capture_effect",
    ];
    const el = mountCollection(createAccount("p_test", 1000));
    expect([...el.querySelectorAll('[role="tab"]')]).toHaveLength(types.length);
    // Вкладки «5» с темами доски нет — есть только «7» с темами сайта.
    const tabTexts = [...el.querySelectorAll('[role="tab"]')].map((entry) => entry.textContent ?? "");
    expect(tabTexts.filter((text) => text.includes("Темы"))).toHaveLength(1);
    act(() => tab(el, "Эффекты").click());
    expect(card(el, "effect-wave")).not.toBeNull();
    expect(tabTexts.some(text => text.includes("Эмодзи"))).toBe(false);
  });
});

describe('бесплатный предпросмотр косметики', () => {
  it('некупленный набор: 11 фигур в двух палитрах, без покупки и изменения аккаунта; Esc и фокус', () => {
    const account = createAccount('p_test', 0);
    const before = JSON.stringify(account);
    let buys = 0;
    const el = mountCollection(account, () => { buys++; });
    expect(el.querySelector('[data-testid="collection-preview"]')).toBeNull(); // доски без отдельной кнопки
    act(() => tab(el, 'Фигуры').click());
    const item = card(el, 'figures-fantasy')!;
    expect(account.owned).not.toContain('figures-fantasy');
    const trigger = item.querySelector<HTMLButtonElement>('[data-testid="collection-preview"]')!;
    expect(trigger).not.toBeNull();
    act(() => {trigger.focus(); trigger.click();});
    const dialog = el.querySelector<HTMLElement>('[data-testid="preview-modal"]')!;
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(dialog.querySelectorAll('[data-testid="preview-figure"]')).toHaveLength(11);
    expect(dialog.querySelectorAll('.glyph[data-shapes="fantasy"]')).toHaveLength(22);
    expect(dialog.innerHTML).toContain('#f7d08a');
    expect(dialog.innerHTML).toContain('#a9d8c4');
    expect(dialog.textContent).toContain('Кристалл маны');
    expect(buys).toBe(0);
    expect(JSON.stringify(account)).toBe(before);
    const close = dialog.querySelector<HTMLButtonElement>('[data-testid="preview-close"]')!;
    expect(document.activeElement).toBe(close);
    act(() => document.dispatchEvent(new KeyboardEvent('keydown',{key:'Tab',bubbles:true})));
    expect(document.activeElement).toBe(close);
    act(() => document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true})));
    expect(el.querySelector('[data-testid="preview-modal"]')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('некупленная тема показывает локальные переменные и закрывается кнопкой, не экипируя', () => {
    const account = createAccount('p_test', 0);
    const before = JSON.stringify(account);
    let buys = 0;
    const el = mountCollection(account, () => {buys++;});
    act(() => tab(el, 'Темы').click());
    const item = COSMETIC_ITEMS.find(x => x.type === 'site_theme' && !x.free && !account.owned.includes(x.id))!;
    expect(item).toBeDefined();
    const trigger = card(el,item.id)!.querySelector<HTMLButtonElement>('[data-testid="collection-preview"]')!;
    act(() => {trigger.focus(); trigger.click();});
    const sample = el.querySelector<HTMLElement>('[data-testid="preview-theme"]')!;
    expect(sample.dataset.previewTheme).toBe(item.id);
    expect(sample.style.getPropertyValue('--bg-primary')).toBe(item.siteTheme!.bgPrimary);
    expect(sample.style.getPropertyValue('--accent')).toBe(item.siteTheme!.accent);
    expect(sample.style.getPropertyValue('color-scheme')).toBe(item.siteTheme!.mode);
    expect(sample.querySelector('[data-testid="theme-mock-header"]')).not.toBeNull();
    expect(sample.querySelector('[data-testid="theme-mock-text"]')).not.toBeNull();
    expect(sample.querySelectorAll('[data-testid="theme-mock-card"]')).toHaveLength(3);
    expect(sample.querySelector('[data-testid="theme-mock-primary"]')).not.toBeNull();
    expect(sample.querySelector('.preview-theme-secondary')).not.toBeNull();
    expect(sample.querySelector('.preview-theme-board')).toBeNull();
    expect(document.documentElement.dataset.theme).not.toBe(item.id);
    act(() => el.querySelector<HTMLButtonElement>('[data-testid="preview-close"]')!.click());
    expect(document.activeElement).toBe(trigger);
    expect(JSON.stringify(account)).toBe(before);
    expect(buys).toBe(0);
  });
});


describe('стабильный порядок по редкости во всех вкладках', () => {
  it.each([
    ['Доски', 'board_skin'], ['Фигуры', 'figure_skin'], ['Темы', 'site_theme'],
    ['Эффекты', 'capture_effect'],
  ] as const)('%s: common, rare, epic, legendary; порядок каталога внутри группы', (label, type) => {
    const el = mountCollection(createAccount('p_test', 0));
    const catalog = COSMETIC_ITEMS.filter(item => item.type === type);
    const tabButton = tab(el, label);
    expect(tabButton.querySelector('small')?.textContent).toBe(String(catalog.length));
    act(() => tabButton.click());
    const cards = [...el.querySelectorAll<HTMLElement>('[data-cosmetic-id]')];
    const rarityOrder = ['common','rare','epic','legendary'] as const;
    const expected = rarityOrder.flatMap(rarity => catalog.filter(item => item.rarity === rarity).map(item => item.id));
    expect(cards.map(node => node.dataset.cosmeticId)).toEqual(expected);
    expect(cards.map(node => node.dataset.rarity)).toEqual(rarityOrder.flatMap(rarity => catalog.filter(item => item.rarity === rarity).map(() => rarity)));
    expect(cards).toHaveLength(catalog.length);
  });
});

describe('новые эффекты в коллекции', () => {
  it('показывает все четыре эффекта в порядке редкости с превью', () => {
    const el = mountCollection(createAccount('p_test', 1000));
    act(() => tab(el, 'Эффекты').click());
    const cards = [...el.querySelectorAll<HTMLElement>('[data-cosmetic-id]')];
    const ids = cards.map(c => c.dataset.cosmeticId);
    for (const id of ['lightning','fire','ice','burst']) {
      expect(card(el, `effect-${id}`)?.querySelector(`.effect-preview.effect-${id}`)).not.toBeNull();
    }
    expect(ids.indexOf('effect-fire')).toBeLessThan(ids.indexOf('effect-ice'));
    expect(ids.indexOf('effect-lightning')).toBeLessThan(ids.indexOf('effect-burst'));
  });
});

describe('предпросмотр взятия', () => {
  it.each(['particles','flash','wave','lightning','fire','ice','burst'])('%s: некупленный эффект, повтор и фокус', effect => {
    const account = createAccount('p_test', 0);
    const before = JSON.stringify(account);
    let buys = 0;
    const el = mountCollection(account, () => buys++);
    act(() => tab(el, 'Эффекты').click());
    const trigger = card(el,`effect-${effect}`)!.querySelector<HTMLButtonElement>('[data-testid="collection-preview"]')!;
    act(() => {trigger.focus(); trigger.click();});
    const dialog = el.querySelector<HTMLElement>('[data-testid="preview-modal"]')!;
    const cell = dialog.querySelector<HTMLElement>('[data-testid="effect-preview-cell"]')!;
    expect(cell.querySelector('.glyph[data-piece="knight"]')).not.toBeNull();
    const play = dialog.querySelector<HTMLButtonElement>('[data-testid="effect-preview-play"]')!;
    act(() => play.click());
    const selector = effect === 'particles' ? '.particles' : effect === 'flash' || effect === 'wave' ? `.fx-${effect}` : `.fx-element.fx-${effect}`;
    const first = cell.querySelector(selector);
    expect(first).not.toBeNull();
    expect(cell.querySelector('.preview-effect-piece.captured')).not.toBeNull();
    act(() => play.click());
    expect(cell.querySelector(selector)).not.toBe(first);
    if (effect === 'lightning') expect(cell.querySelector('svg path[fill="#FFD700"]')).not.toBeNull();
    const close = dialog.querySelector<HTMLButtonElement>('[data-testid="preview-close"]')!;
    act(() => {close.focus(); document.dispatchEvent(new KeyboardEvent('keydown',{key:'Tab',shiftKey:true,bubbles:true}));});
    expect(document.activeElement).toBe(play);
    act(() => document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true})));
    expect(el.querySelector('[data-testid="preview-modal"]')).toBeNull();
    expect(document.activeElement).toBe(trigger);
    expect(JSON.stringify(account)).toBe(before);
    expect(buys).toBe(0);
  });
});
