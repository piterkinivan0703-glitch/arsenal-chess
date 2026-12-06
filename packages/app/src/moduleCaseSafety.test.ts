import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

/**
 * Регрессия: имена модулей в исходниках пакетов не должны совпадать без учёта
 * регистра (Mac/Windows — case-insensitive FS). Иначе `import "./ArmyPresets"`
 * может резолвиться в `armyPresets.ts` (Vite перебирает `.ts` раньше `.tsx`),
 * и Rollup падает с «"PresetPicker" is not exported by armyPresets.ts».
 *
 * Именно такая коллизия была у ArmyPresets.tsx ↔ armyPresets.ts
 * (исправлено переименованием доменного модуля в armyPresetsStore.ts).
 */

const MODULE_EXTENSIONS = [".ts", ".tsx", ".js", ".jsx", ".mjs", ".json"];

type ModuleFile = { stem: string; ext: string; full: string };

function collectModuleFiles(dir: string, acc: ModuleFile[] = []): ModuleFile[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      collectModuleFiles(full, acc);
      continue;
    }
    const ext = MODULE_EXTENSIONS.find((candidate) => entry.name.endsWith(candidate));
    if (!ext) continue;
    acc.push({ stem: entry.name.slice(0, -ext.length), ext, full });
  }
  return acc;
}

function sourceRoots(): string[] {
  const packagesDir = path.join(process.cwd(), "packages");
  return fs
    .readdirSync(packagesDir)
    .map((name) => path.join(packagesDir, name, "src"))
    .filter((dir) => fs.existsSync(dir));
}

describe("уникальность имён модулей без учёта регистра", () => {
  it("в packages/*/src нет файлов с именами, совпадающими только регистром", () => {
    const collisions: string[] = [];
    for (const root of sourceRoots()) {
      const byDirectory = new Map<string, ModuleFile[]>();
      for (const file of collectModuleFiles(root)) {
        const key = path.join(path.dirname(file.full), file.stem.toLowerCase());
        const bucket = byDirectory.get(key) ?? [];
        bucket.push(file);
        byDirectory.set(key, bucket);
      }
      for (const bucket of byDirectory.values()) {
        const stems = new Set(bucket.map((file) => file.stem));
        if (stems.size > 1) {
          collisions.push(bucket.map((file) => path.relative(process.cwd(), file.full)).join("  ↔  "));
        }
      }
    }
    expect(collisions).toEqual([]);
  });

  it("доменный модуль пресетов называется armyPresetsStore.ts и не спорит с ArmyPresets.tsx", () => {
    const src = path.join(process.cwd(), "packages/app/src");
    expect(fs.existsSync(path.join(src, "armyPresetsStore.ts"))).toBe(true);
    expect(fs.existsSync(path.join(src, "ArmyPresets.tsx"))).toBe(true);
    // Старого конфликтующего имени больше нет.
    expect(fs.existsSync(path.join(src, "armyPresets.ts"))).toBe(false);
  });

  it("ArmyPresets.tsx экспортирует PresetPicker (используется в Menu и RoomLobby)", () => {
    const text = fs.readFileSync(path.join(process.cwd(), "packages/app/src/ArmyPresets.tsx"), "utf8");
    expect(text).toMatch(/export\s+function\s+PresetPicker\b/);
  });

  it("ни один исходник не импортирует ./armyPresets в нижнем регистре", () => {
    const offenders: string[] = [];
    for (const root of sourceRoots()) {
      for (const file of collectModuleFiles(root)) {
        const text = fs.readFileSync(file.full, "utf8");
        if (/from\s+["']\.\/armyPresets["']/.test(text)) {
          offenders.push(path.relative(process.cwd(), file.full));
        }
      }
    }
    expect(offenders).toEqual([]);
  });
});
