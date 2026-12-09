import { describe, expect, it } from "vitest";
import { originAllowed } from "./originGuard";

/**
 * CORS-политика WebSocket-upgrade.
 *
 * Именно здесь ломался браузер, хотя curl проходил: браузер ВСЕГДА шлёт
 * Origin, а тесты/curl — нет. Пустой ALLOWED_ORIGINS означает «разрешить
 * всех» — это дефолт, поэтому arsenal-chess.pages.dev должен проходить.
 */
describe("originAllowed", () => {
  it("null и пустой список пускают любой Origin (дефолт продакшена)", () => {
    expect(originAllowed(null, "https://arsenal-chess.pages.dev")).toBe(true);
    expect(originAllowed([], "https://any.example")).toBe(true);
  });

  it("без Origin (curl, серверные клиенты) — всегда можно", () => {
    expect(originAllowed(["https://x.dev"], null)).toBe(true);
  });

  it("заданный список: свой origin проходит, чужой — нет", () => {
    const list = ["https://arsenal-chess.pages.dev"];
    expect(originAllowed(list, "https://arsenal-chess.pages.dev")).toBe(true);
    expect(originAllowed(list, "https://evil.example")).toBe(false);
  });

  it("регистр не важен", () => {
    expect(originAllowed(["https://Arsenal-Chess.Pages.dev"], "https://arsenal-chess.pages.dev")).toBe(
      true,
    );
  });

  it("wildcard *.pages.dev покрывает превью-деплои", () => {
    const list = ["*.pages.dev"];
    expect(originAllowed(list, "https://arsenal-chess.pages.dev")).toBe(true);
    expect(originAllowed(list, "https://abc123.arsenal-chess.pages.dev")).toBe(true);
    expect(originAllowed(list, "https://evil.example")).toBe(false);
    // Не поддомен .pages.dev — не проходит.
    expect(originAllowed(list, "https://pages.dev.evil.example")).toBe(false);
  });

  it("'*' разрешает всё", () => {
    expect(originAllowed(["*"], "https://anything.example")).toBe(true);
  });
});
