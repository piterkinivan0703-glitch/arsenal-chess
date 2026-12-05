import { describe, expect, it } from "vitest";
import { defaultConfig, joinWebLink, normalizePublicUrl, parseEnv } from "./config";

/**
 * Конфиг деплоя: Origin-политика и ссылки-приглашения на задеплоенном сайте.
 */
describe("конфиг: PUBLIC_URL и ссылки-приглашения", () => {
  it("PUBLIC_URL не задан → null (клиент сам строит ссылку)", () => {
    expect(defaultConfig().publicUrl).toBeNull();
    expect(parseEnv({}).publicUrl).toBeNull();
    expect(joinWebLink(null, "123456")).toBeNull();
  });

  it("PUBLIC_URL нормализуется: слэши, пробелы, невалидные значения", () => {
    expect(normalizePublicUrl("https://arsenal-chess.pages.dev/", null)).toBe(
      "https://arsenal-chess.pages.dev",
    );
    expect(normalizePublicUrl("  https://arsenal-chess.pages.dev///  ", null)).toBe(
      "https://arsenal-chess.pages.dev",
    );
    expect(normalizePublicUrl("", "https://fallback.pages.dev")).toBeNull();
    expect(normalizePublicUrl("arsenal-chess.pages.dev", "https://fallback.pages.dev")).toBe(
      "https://fallback.pages.dev",
    );
    expect(parseEnv({ PUBLIC_URL: "http://localhost:5173/" }).publicUrl).toBe(
      "http://localhost:5173",
    );
  });

  it("ссылка приглашения — <PUBLIC_URL>/join/КОД", () => {
    expect(joinWebLink("https://arsenal-chess.pages.dev", "654321")).toBe(
      "https://arsenal-chess.pages.dev/join/654321",
    );
  });
});
