/**
 * Нативная оболочка Capacitor (этап 6).
 *
 * Веб-версия работает без изменений: все вызовы ниже — no-op в браузере.
 * Плагины импортируются динамически, поэтому веб-бандл не тянет нативный код.
 *
 * - StatusBar: тёмный стиль, светлый текст на графите.
 * - SplashScreen: скрываем после первого кадра с fade-out 300 мс.
 * - Haptics: вибрация при взятии, шахе и мате.
 */

type EventLike = { type: string };

let nativeChecked = false;
let native = false;
let hapticsModule: Promise<typeof import('@capacitor/haptics')> | null = null;

/** true только внутри iOS/Android-сборки Capacitor. */
export function isNativePlatform(): boolean {
  if (nativeChecked) return native;
  nativeChecked = true;
  try {
    const cap = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
    native = cap?.isNativePlatform?.() === true;
  } catch {
    native = false;
  }
  return native;
}

/** Тёмный статус-бар и корректное скрытие splash. Вызывать один раз после mount. */
export async function initNativeShell(): Promise<void> {
  if (!isNativePlatform()) return;

  try {
    const { StatusBar, Style } = await import('@capacitor/status-bar');
    // Style.Dark = светлый текст для тёмного фона (см. @capacitor/status-bar).
    await StatusBar.setStyle({ style: Style.Dark });
    try {
      await StatusBar.setBackgroundColor({ color: '#111316' });
    } catch {
      // iOS не поддерживает цвет фона статус-бара — стиль уже применён.
    }
  } catch {
    // Плагин недоступен (например, старая нативная сборка) — игра работает.
  }

  try {
    const { SplashScreen } = await import('@capacitor/splash-screen');
    await SplashScreen.hide({ fadeOutDuration: 300 });
  } catch {
    // Splash уже скрыт системой — не критично.
  }
}

function loadHaptics(): Promise<typeof import('@capacitor/haptics')> {
  hapticsModule ??= import('@capacitor/haptics');
  return hapticsModule;
}

/**
 * Вибрация по событиям партии:
 * - взятие — лёгкий тактильный отклик;
 * - шах — средний;
 * - мат/финал — уведомление (success при победе, warning при поражении).
 */
export function hapticForGame(events: readonly EventLike[], ended = false, won?: boolean): void {
  if (!isNativePlatform() || events.length === 0 && !ended) return;
  const types = new Set(events.map((event) => event.type));
  void (async () => {
    try {
      const { Haptics, ImpactStyle, NotificationType } = await loadHaptics();
      if (ended) {
        await Haptics.notification({
          type: won === false ? NotificationType.Warning : NotificationType.Success,
        });
        return;
      }
      if (types.has('gameEnd') || types.has('checkmate')) {
        await Haptics.notification({ type: NotificationType.Warning });
        return;
      }
      if (types.has('check')) {
        await Haptics.impact({ style: ImpactStyle.Medium });
        return;
      }
      if (types.has('capture') || types.has('shieldBreak')) {
        await Haptics.impact({ style: ImpactStyle.Light });
      }
    } catch {
      // Вибрация — улучшение, а не требование: молча пропускаем.
    }
  })();
}
