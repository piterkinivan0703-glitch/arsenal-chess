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
  PhaseDef,
  PieceDef,
} from "./types";
export { validateCatalog, loadCatalog } from "./validate";
export type {
  EncyclopediaAbility,
  EncyclopediaEntry,
  EncyclopediaPassive,
  EncyclopediaPhase,
  EncyclopediaRole,
  PatternOffset,
} from "./encyclopedia";
export {
  ENCYCLOPEDIA_ROLES,
  attackPatternOf,
  encyclopediaEntries,
  getEntry,
  loadEncyclopedia,
  validateEncyclopedia,
} from "./encyclopedia";

/** Каталог MVP (версия 2.0-mvp), загруженный и провалидированный при импорте. */
export const defaultCatalog: Catalog = loadCatalog(catalogJson);
