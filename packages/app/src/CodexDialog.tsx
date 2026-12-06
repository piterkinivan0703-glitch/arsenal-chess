import { Suspense, lazy } from 'react';
import type { EncyclopediaProps } from './Encyclopedia';
import { useI18n } from './i18n';

const Encyclopedia = lazy(() => import('./Encyclopedia'));

function CodexFallback() {
  const { t } = useI18n();
  return (
    <div className="codex-overlay" role="status">
      <div className="codex-loading">{t('common.loading')}</div>
    </div>
  );
}

/**
 * Ленивая точка входа Кодекса: код справочника подгружается отдельным чанком
 * только при первом открытии (как Profile/Leaderboard).
 */
export default function CodexDialog(props: EncyclopediaProps) {
  return (
    <Suspense fallback={<CodexFallback />}>
      <Encyclopedia {...props} />
    </Suspense>
  );
}
