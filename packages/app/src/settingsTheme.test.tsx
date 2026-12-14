// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import Settings from "./Settings";
import {
  buyItem,
  createAccount,
  equipItem,
  isFreeItem,
  itemsOfType,
} from "@arsenal/cosmetics";
import type { CosmeticAccount, CosmeticItem } from "@arsenal/cosmetics";
import { setLanguage } from "./i18n";

/**
 * Task 35 (промт 1): выбор глобальной темы в «Настройках».
 *
 * Бесплатные темы (тёмная/светлая/монохром) доступны сразу, платные —
 * заблокированы до покупки в «Коллекции». Выбор отдаётся наружу через
 * onPickTheme (App экипирует и применяет к <html>).
 */

let root: Root | null = null;
let host: HTMLElement | null = null;

function mountSettings(
  account: CosmeticAccount,
  onPickTheme: (item: CosmeticItem | null) => void = () => undefined,
): HTMLElement {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => {
    root!.render(
      createElement(Settings, {
        mute: false,
        title: "Новичок",
        gold: account.gold,
        account,
        onPickTheme,
        toggleMute: () => undefined,
        onBack: () => undefined,
        onReplayTutorial: () => undefined,
        onPrivacy: () => undefined,
        onTerms: () => undefined,
        onDeleteAccount: async () => true,
      }),
    );
  });
  return host;
}

const option = (el: HTMLElement, id: string): HTMLButtonElement | null =>
  el.querySelector<HTMLButtonElement>(`[data-theme-option="${id}"]`);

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

describe("Настройки: выбор глобальной темы", () => {
  it("показывает восемь тем без дублирования стандартной", () => {
    const el = mountSettings(createAccount("p_test", 0));
    const options = [...el.querySelectorAll("[data-theme-option]")];
    expect(options).toHaveLength(8);
    expect(option(el, "default")).toBeNull();
    expect(option(el, "site-default")?.getAttribute("aria-selected")).toBe("true");
    for (const item of itemsOfType("site_theme")) {
      expect(option(el, item.id), item.id).not.toBeNull();
    }
  });

  it("бесплатные темы активны, платные заблокированы без покупки", () => {
    const el = mountSettings(createAccount("p_test", 0));
    for (const item of itemsOfType("site_theme")) {
      const button = option(el, item.id)!;
      expect(button.disabled, item.id).toBe(!isFreeItem(item));
      expect(button.getAttribute("data-theme-owned")).toBe(
        isFreeItem(item) ? "true" : "false",
      );
    }
  });

  it("купленная платная тема разблокируется и выбирается кликом", () => {
    let account = createAccount("p_test", 300);
    const bought = buyItem(account, "site-ocean");
    expect(bought.ok).toBe(true);
    if (!bought.ok) return;
    account = {...bought.account, owned:["site-ocean"], pendingPurchases:[]};

    const picked: Array<CosmeticItem | null> = [];
    const el = mountSettings(account, (item) => picked.push(item));
    const ocean = option(el, "site-ocean")!;
    expect(ocean.disabled).toBe(false);
    act(() => ocean.click());
    expect(picked).toHaveLength(1);
    expect(picked[0]?.id).toBe("site-ocean");
  });

  it("бесплатную тему можно выбрать без покупки", () => {
    const picked: Array<CosmeticItem | null> = [];
    const el = mountSettings(createAccount("p_test", 0), (item) => picked.push(item));
    act(() => option(el, "site-dark")!.click());
    expect(picked[0]?.id).toBe("site-dark");
  });

  it("«Стандартная» выбирает тот же site-default, что и Коллекция", () => {
    let account = createAccount("p_test", 0);
    account = equipItem(account, "site-light").account as typeof account;
    const picked: Array<CosmeticItem | null | undefined> = [];
    const el = mountSettings(account, (item) => picked.push(item));
    // Сейчас активна светлая тема.
    expect(option(el, "site-light")!.getAttribute("aria-selected")).toBe("true");
    act(() => option(el, "site-default")!.click());
    expect(picked[0]?.id).toBe("site-default");
  });

  it("без onPickTheme секция тем не показывается (регрессия экрана)", () => {
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    act(() => {
      root!.render(
        createElement(Settings, {
          mute: false,
          title: "Новичок",
          gold: 100,
          toggleMute: () => undefined,
          onBack: () => undefined,
          onReplayTutorial: () => undefined,
          onPrivacy: () => undefined,
          onTerms: () => undefined,
          onDeleteAccount: async () => true,
        }),
      );
    });
    expect(host.querySelector("[data-theme-option]")).toBeNull();
    // Остальные настройки на месте.
    expect(host.textContent).toContain("Звук");
    expect(host.textContent).toContain("Обучение");
  });
});
