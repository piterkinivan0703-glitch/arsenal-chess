import type { CapacitorConfig } from '@capacitor/cli';

/**
 * Capacitor-обёртка «Арсенала» (этап 6).
 *
 * Web-сборка остаётся обычным SPA: `npm run build` → `npx cap sync`.
 * Нативные проекты лежат в android/ и ios/ (сгенерированы `npx cap add`).
 *
 * Палитра: графит #111316 + янтарь #e5ad55 (глиф командира).
 */
const config: CapacitorConfig = {
  appId: 'com.arsenal.chess',
  appName: 'Арсенал',
  webDir: 'dist',
  backgroundColor: '#111316',
  loggingBehavior: 'debug',
  plugins: {
    SplashScreen: {
      // Держим экран до первого кадра React, затем гасим вручную
      // (fade-out 300 мс в native.ts). launchFadeOutDuration — Android 12+.
      launchShowDuration: 0,
      launchAutoHide: false,
      launchFadeOutDuration: 300,
      backgroundColor: '#111316',
      androidSplashResourceName: 'splash',
      androidScaleType: 'CENTER_INSIDE',
      showSpinner: false,
      splashFullScreen: true,
      splashImmersive: false,
    },
    StatusBar: {
      // Style.Dark в Capacitor = светлый текст на тёмном фоне.
      style: 'DARK',
      backgroundColor: '#111316',
      overlaysWebView: false,
    },
  },
  android: {
    backgroundColor: '#111316',
    allowMixedContent: false,
  },
  ios: {
    backgroundColor: '#111316',
    contentInset: 'always',
  },
};

export default config;
