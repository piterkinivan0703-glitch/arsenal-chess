// Загрузочные хуки Node для запуска сервера поверх TypeScript-исходников
// workspace-пакетов (@arsenal/rules-engine, @arsenal/catalog, @arsenal/bot).
//
// 1. resolve: относительные импорты без расширения (./types) доисследуются
//    в .ts, затем .js — исходники движка и скомпилированный dist сервера.
// 2. load: .json оборачивается в ES-модуль (catalog.json импортируется
//    без import-атрибута, что допустимо в bundler-режиме, но не в Node ESM).
//
// Только встроенные API node: — внешних зависимостей нет.
import fs from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";

function tryExtensions(specifier, parentURL) {
  if (!specifier.startsWith(".") || !parentURL) return null;
  let base;
  try {
    base = new URL(specifier, parentURL);
  } catch {
    return null;
  }
  const filePath = fileURLToPath(base);
  if (filePath.endsWith(".ts") || filePath.endsWith(".js")) return null;
  for (const ext of [".ts", ".js"]) {
    const candidate = filePath + ext;
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return pathToFileURL(candidate).href;
    }
  }
  return null;
}

export function resolve(specifier, context, nextResolve) {
  const rewritten = tryExtensions(specifier, context.parentURL);
  if (rewritten) {
    return nextResolve(rewritten, context);
  }
  return nextResolve(specifier, context);
}

export function load(url, context, nextLoad) {
  if (url.endsWith(".json")) {
    try {
      const source = fs.readFileSync(fileURLToPath(url), "utf8");
      return { format: "module", source: `export default ${source};`, shortCircuit: true };
    } catch {
      // Падаем дальше — стандартная обработка.
    }
  }
  return nextLoad(url, context);
}