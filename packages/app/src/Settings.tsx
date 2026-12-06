import { useState } from 'react';
import { useI18n } from './i18n';

/**
 * Настройки: звук, язык, титул, обучение, правовые страницы и удаление
 * аккаунта (требование Apple/Google, этап 6).
 */

type Props = {
  mute: boolean;
  title: string;
  gold: number;
  toggleMute: () => void;
  onBack: () => void;
  onReplayTutorial: () => void;
  onPrivacy: () => void;
  onTerms: () => void;
  /**
   * Удаляет аккаунт на сервере и локальные данные. true — успех.
   * При успехе приложение перезагружается само.
   */
  onDeleteAccount: () => Promise<boolean>;
};

export default function Settings({
  mute,
  title,
  gold,
  toggleMute,
  onBack,
  onReplayTutorial,
  onPrivacy,
  onTerms,
  onDeleteAccount,
}: Props) {
  const { t, lang, setLanguage } = useI18n();
  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const closeModal = (): void => {
    if (deleting) return;
    setConfirming(false);
    setError(null);
  };

  const confirmDelete = async (): Promise<void> => {
    setDeleting(true);
    setError(null);
    const ok = await onDeleteAccount();
    if (!ok) {
      setDeleting(false);
      setError(t('settings.deleteError'));
    }
    // При успехе App очищает localStorage и перезагружает страницу.
  };

  return (
    <main className="settings-page page">
      <div className="game-heading">
        <div>
          <div className="eyebrow">{t("settings.eyebrow")}</div>
          <h1>
            {t("settings.headline1")} <em>{t("settings.headline2")}</em>
          </h1>
        </div>
        <button className="text-button" onClick={onBack} aria-label={t("common.backMenu")}>
          {t("common.backMenu")}
        </button>
      </div>

      <div className="settings-list">
        <div className="settings-row">
          <div>
            <strong>{t("settings.sound")}</strong>
            <small>{t("settings.soundDesc")}</small>
          </div>
          <label className="pass-toggle settings-toggle">
            <span>{mute ? t("settings.disabled") : t("settings.enabled")}</span>
            <input
              type="checkbox"
              checked={!mute}
              onChange={toggleMute}
              aria-label={mute ? t("header.soundOn") : t("header.soundOff")}
            />
            <i />
          </label>
        </div>

        <div className="settings-row">
          <div>
            <strong>{t("settings.training")}</strong>
            <small>{t("settings.trainingDesc")}</small>
          </div>
          <button className="primary settings-action" data-tutorial-target="settings-retrain" onClick={onReplayTutorial}>
            {t("settings.retrain")}
          </button>
        </div>

        <div className="settings-row">
          <div>
            <strong>{t("settings.title")}</strong>
            <small>{t("settings.titleDesc")}</small>
          </div>
          <b className="settings-title">{title}</b>
        </div>

        <div className="settings-row">
          <div>
            <strong>{t("settings.gold")}</strong>
            <small>{t("settings.goldDesc")}</small>
          </div>
          <b className="settings-gold">◉ {gold}</b>
        </div>

        <div className="settings-row settings-row-links">
          <div>
            <strong>{t("settings.legal")}</strong>
            <small>{t("settings.legalDesc")}</small>
          </div>
          <div className="settings-links">
            <button className="text-button" onClick={onPrivacy}>
              {t("settings.privacy")}
            </button>
            <button className="text-button" onClick={onTerms}>
              {t("settings.terms")}
            </button>
          </div>
        </div>

        <div className="settings-row settings-row-danger">
          <div>
            <strong>{t("settings.deleteTitle")}</strong>
            <small>{t("settings.deleteDesc")}</small>
          </div>
          <button
            className="text-button danger-button"
            onClick={() => setConfirming(true)}
            aria-label={t("settings.deleteAction")}
          >
            {t("settings.deleteAction")}
          </button>
        </div>
      </div>

      {confirming && (
        <div className="overlay" role="presentation">
          <div
            className="modal delete-modal"
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="delete-title"
            aria-describedby="delete-description"
          >
            <div className="modal-symbol">⚠</div>
            <div className="eyebrow">{t("settings.deleteEyebrow")}</div>
            <h2 id="delete-title">{t("settings.deleteQuestion")}</h2>
            <p id="delete-description">{t("settings.deleteBody")}</p>
            {error && (
              <p className="delete-error" role="alert">
                {error}
              </p>
            )}
            <button
              className="primary danger-confirm"
              onClick={() => void confirmDelete()}
              disabled={deleting}
              aria-label={t("settings.deleteConfirm")}
            >
              {deleting ? t('settings.deleting') : t('settings.deleteConfirm')} <span>↗</span>
            </button>
            <button className="cancel-turn" onClick={closeModal} disabled={deleting}>
              {t("common.cancel")}
            </button>
          </div>
        </div>
      )}
    </main>
  );
}
