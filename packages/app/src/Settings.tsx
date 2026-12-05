import { useState } from 'react';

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
      setError('Не удалось удалить аккаунт. Проверьте соединение и попробуйте снова.');
    }
    // При успехе App очищает localStorage и перезагружает страницу.
  };

  return (
    <main className="settings-page page">
      <div className="game-heading">
        <div>
          <div className="eyebrow">НАСТРОЙКИ</div>
          <h1>
            Всё <em>под рукой.</em>
          </h1>
        </div>
        <button className="text-button" onClick={onBack} aria-label="Вернуться в меню">
          ← В меню
        </button>
      </div>

      <div className="settings-list">
        <div className="settings-row">
          <div>
            <strong>Звук</strong>
            <small>Эффекты ходов, кастов и шаха</small>
          </div>
          <label className="pass-toggle settings-toggle">
            <span>{mute ? 'Выключен' : 'Включён'}</span>
            <input
              type="checkbox"
              checked={!mute}
              onChange={toggleMute}
              aria-label={mute ? 'Включить звук' : 'Выключить звук'}
            />
            <i />
          </label>
        </div>

        <div className="settings-row">
          <div>
            <strong>Обучение</strong>
            <small>8 шагов на реальном движке: мат, мана, КД, конструктор</small>
          </div>
          <button className="primary settings-action" onClick={onReplayTutorial}>
            Пройти обучение заново
          </button>
        </div>

        <div className="settings-row">
          <div>
            <strong>Титул</strong>
            <small>Награда за пройденное обучение и партии</small>
          </div>
          <b className="settings-title">{title}</b>
        </div>

        <div className="settings-row">
          <div>
            <strong>Золото</strong>
            <small>Только за игру: +10 победа, +3 поражение, +20 ежедневно</small>
          </div>
          <b className="settings-gold">◉ {gold}</b>
        </div>

        <div className="settings-row settings-row-links">
          <div>
            <strong>Правовая информация</strong>
            <small>Что мы собираем и на каких условиях работает игра</small>
          </div>
          <div className="settings-links">
            <button className="text-button" onClick={onPrivacy}>
              Политика конфиденциальности →
            </button>
            <button className="text-button" onClick={onTerms}>
              Условия использования →
            </button>
          </div>
        </div>

        <div className="settings-row settings-row-danger">
          <div>
            <strong>Удалить аккаунт</strong>
            <small>
              Безвозвратно удалит рейтинг, историю партий, золото и косметику на сервере и
              устройстве.
            </small>
          </div>
          <button
            className="text-button danger-button"
            onClick={() => setConfirming(true)}
            aria-label="Удалить аккаунт"
          >
            Удалить аккаунт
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
            <div className="eyebrow">УДАЛЕНИЕ АККАУНТА</div>
            <h2 id="delete-title">Удалить всё безвозвратно?</h2>
            <p id="delete-description">
              Сервер удалит пользователя и связанные данные: рейтинг, историю партий, золото и
              косметику. Отменить это действие нельзя.
            </p>
            {error && (
              <p className="delete-error" role="alert">
                {error}
              </p>
            )}
            <button
              className="primary danger-confirm"
              onClick={() => void confirmDelete()}
              disabled={deleting}
              aria-label="Подтвердить удаление аккаунта"
            >
              {deleting ? 'Удаляем…' : 'Удалить навсегда'} <span>↗</span>
            </button>
            <button className="cancel-turn" onClick={closeModal} disabled={deleting}>
              Отмена
            </button>
          </div>
        </div>
      )}
    </main>
  );
}
