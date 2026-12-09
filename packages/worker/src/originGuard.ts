/**
 * Разрешён ли Origin для WebSocket-upgrade.
 *
 * - `allowed` = null или пустой массив → разрешены любые origin (дефолт,
 *   пока ALLOWED_ORIGINS не задан): arsenal-chess.pages.dev, превью-деплои
 *   и localhost проходят.
 * - Задан список → точное совпадение без учёта регистра; `*.pages.dev`
 *   покрывает превью-деплои, `*` разрешает всё.
 * - Запрос без Origin (curl, серверные клиенты) — не браузерный
 *   cross-origin запрос, поэтому пропускается.
 */
export function originAllowed(allowed: string[] | null, origin: string | null): boolean {
  if (!allowed || allowed.length === 0) return true;
  if (!origin) return true;
  const normalized = origin.trim().toLowerCase();
  return allowed.some((entry) => {
    const rule = entry.trim().toLowerCase();
    if (!rule) return false;
    if (rule === "*") return true;
    if (rule.startsWith("*.")) return normalized.endsWith(rule.slice(1));
    return rule === normalized;
  });
}
