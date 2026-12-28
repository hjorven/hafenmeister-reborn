import styles from '../styles/panels.module.css';
import shellStyles from '../styles/shell.module.css';

export interface ToastItem {
  id: number;
  message: string;
  tone: 'info' | 'gold' | 'warning';
}

interface ToastBannerProps {
  toast: ToastItem | null;
}

export function ToastBanner({ toast }: ToastBannerProps) {
  if (!toast) return null;

  const dotClass =
    toast.tone === 'warning'
      ? `${styles.toastDot} ${styles.toastDotWarning}`
      : toast.tone === 'gold'
        ? `${styles.toastDot} ${styles.toastDotGold}`
        : styles.toastDot;

  return (
    <div className={shellStyles.toastSlot} role="status" aria-live="polite">
      <div className={styles.toastBanner}>
        <span className={dotClass} aria-hidden="true" />
        <span>{toast.message}</span>
      </div>
    </div>
  );
}
