import catalogJson from "./catalog.json";
import { loadCatalog } from "./validate";
import type { Catalog } from "./types";

export type {
  AbilityDef,
  AbilityEffect,
  AbilityTargetKind,
  Catalog,
  MovementDef,
  MovementKind,
  PieceDef,
} from "./types";
export { validateCatalog, loadCatalog } from "./validate";

/** Каталог MVP (версия 2.0-mvp), загруженный и провалидированный при импорте. */
export const defaultCatalog: Catalog = loadCatalog(catalogJson);
