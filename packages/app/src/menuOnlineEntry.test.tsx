// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// initialAppState вычисляется при импорте App — флаг обучения ставим ДО него.
vi.hoisted(() => {
  window.localStorage.setItem("tutorialCompleted", "true");
});

import App from "./App";
import { createPreset, getStandardArmy, savePresets } from "./armyPresetsStore";
import { setLanguage } from "./i18n";

/**
 * Вход в онлайн-режимы из главного меню.
 *
 * Баг с прода: клик «Игра с друзьями» открывал модалку «Пресеты армий»
 * (быстрый выбор колоды) ПЕРЕД лобби. В сети армия выбирается в фазе армии
 * по лимиту комнаты, поэтому выбор до лобби — лишний шаг.
 *
 * Здесь проверяется реальный App: экран, а не только колбэк.
 */

let root: Root | null = null;
let host: HTMLElement | null = null;

function mountApp(): HTMLElement {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => {
    root!.render(createElement(App));
  });
  return host;
}

const click = (el: Element | null | undefined): void => {
  expect(el).not.toBeNull();
  act(() => (el as HTMLElement).click());
};

/** Два пресета — ровно условие, при котором раньше выскакивала модалка. */
function seedTwoPresets(): void {
  savePresets([
    getStandardArmy(),
    createPreset("Вторая", [{ id: "commander", position: "e1" }]),
  ]);
}

beforeEach(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  window.localStorage.clear();
  window.localStorage.setItem("tutorialCompleted", "true");
  setLanguage("ru");
  seedTwoPresets();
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

describe("App: «Игра с друзьями» при 2+ пресетах", () => {
  it("сразу открывает лобби, модалки пресетов нет", () => {
    const el = mountApp();

    // До клика — меню, модалки нет.
    expect(el.querySelector('[data-testid="preset-picker-card"]')).toBeNull();

    click(el.querySelector('[data-tutorial-target="menu-online"]'));

    // Модалка «Пресеты армий» НЕ появляется.
    expect(el.querySelectorAll('[data-testid="preset-picker-card"]')).toHaveLength(0);
    const picker = el.querySelector(".overlay");
    expect(picker).toBeNull();

    // Открылся лобби: экран входа с формой создания/входа по коду.
    expect(el.textContent).toContain("Создать комнату");
    expect(el.textContent).toContain("ВОЙТИ ПО КОДУ");
  });

  it("последний пресет запоминается (лобби возьмёт его как стартовую армию)", () => {
    const el = mountApp();
    click(el.querySelector('[data-tutorial-target="menu-online"]'));
    // Стандартный пресет — дефолт; главное, что запись есть и валидна.
    expect(window.localStorage.getItem("selectedPresetId")).toBeTruthy();
  });
});

describe("App: «Рейтинг» при 2+ пресетах", () => {
  it("сразу открывает рейтинговый экран, модалки нет", () => {
    const el = mountApp();
    click(el.querySelector('[data-tutorial-target="menu-rated"]'));

    expect(el.querySelectorAll('[data-testid="preset-picker-card"]')).toHaveLength(0);
    // Рейтинговый лобби узнаём по заголовку/кнопке поиска.
    expect(el.textContent).not.toContain("ВОЙТИ ПО КОДУ");
  });
});

describe("App: «Хотсит» — регрессия, модалка остаётся", () => {
  it("при 2+ пресетах показывает быстрый выбор колоды", () => {
    const el = mountApp();
    click(el.querySelector('[data-tutorial-target="menu-hotseat"]'));

    // Быстрый выбор колоды для офлайн-режима — прежнее поведение.
    expect(el.querySelectorAll('[data-testid="preset-picker-card"]').length).toBe(2);
  });

  it("«Играть с последней» запускает хотсит и убирает модалку", () => {
    const el = mountApp();
    click(el.querySelector('[data-tutorial-target="menu-hotseat"]'));

    const play = [...el.querySelectorAll<HTMLButtonElement>(".preset-picker-actions .primary")][0];
    click(play);

    expect(el.querySelectorAll('[data-testid="preset-picker-card"]')).toHaveLength(0);
    // Открылся экран сборки армии (хотсит стартует с Builder).
    expect(el.textContent).toContain("Поле построения");
  });
});
