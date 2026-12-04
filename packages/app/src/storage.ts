/** Безопасная работа с localStorage: приватный режим и квоты не должны ломать игру. */

export const TUTORIAL_KEY = "tutorialCompleted";
export const TITLE_KEY = "playerTitle";

export const DEFAULT_TITLE = "Новичок";
export const TACTICIAN_TITLE = "Тактик";

export function readFlag(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function writeFlag(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    /* localStorage может быть недоступен — обучение просто покажется снова. */
  }
}

export const isTutorialCompleted = (): boolean => readFlag(TUTORIAL_KEY) === "true";

export const readTitle = (): string => readFlag(TITLE_KEY) ?? DEFAULT_TITLE;
