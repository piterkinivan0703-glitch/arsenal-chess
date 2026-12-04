// Регистрирует загрузочные хуки (node:module, встроенный API — без зависимостей).
// Нужны потому, что workspace-пакеты «Арсенала» отдают TypeScript-исходники
// (main/types -> src/index.ts), а Node ESM требует явные расширения импортов
// и import-атрибуты для JSON. Хуки добавляют .ts/.js при резолве и упаковкают
// .json в ES-модуль. Запуск: node --import ./runtime/register.mjs dist/index.js
import { register } from "node:module";

register("./hooks.mjs", import.meta.url);