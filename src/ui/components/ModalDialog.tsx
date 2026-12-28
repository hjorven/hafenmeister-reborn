import { useEffect, useId, useRef, type ReactNode } from 'react';
import { CloseIcon } from './Icons';
import styles from '../styles/modals.module.css';

interface ModalDialogProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  closeLabel: string;
  lightDismiss?: boolean;
  footer?: ReactNode;
  children: ReactNode;
}

/**
 * Native <dialog> modal following Modern Web Guidance best practices:
 * - Opened via showModal() for native top-layer, inert background, focus containment & Esc dismissal.
 * - No role="dialog" or aria-modal (native modal semantics already provide them).
 * - Declarative closedby="any" with pointerdown/pointerup bounding-rect fallback for browsers without closedBy.
 */
export function ModalDialog({
  open,
  onClose,
  title,
  subtitle,
  closeLabel,
  lightDismiss = true,
  footer,
  children,
}: ModalDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open) {
      if (!dialog.open) {
        dialog.showModal();
      }
    } else if (dialog.open) {
      dialog.close();
    }
  }, [open]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    const handleClose = () => {
      dialog.returnValue = '';
      onCloseRef.current();
    };

    dialog.addEventListener('close', handleClose);

    // Fallback for browsers that do not yet support closedby="any" (e.g., Safari)
    const supportsClosedBy = typeof HTMLDialogElement !== 'undefined' && 'closedBy' in HTMLDialogElement.prototype;
    let pressedOutside = false;

    const isOutside = (e: PointerEvent) => {
      const rect = dialog.getBoundingClientRect();
      return (
        e.clientX < rect.left ||
        e.clientX > rect.right ||
        e.clientY < rect.top ||
        e.clientY > rect.bottom
      );
    };

    const handlePointerDown = (e: PointerEvent) => {
      if (!lightDismiss) return;
      pressedOutside = isOutside(e);
    };

    const handlePointerUp = (e: PointerEvent) => {
      if (!lightDismiss) return;
      if (pressedOutside && isOutside(e) && dialog.open) {
        dialog.close();
      }
      pressedOutside = false;
    };

    if (!supportsClosedBy && lightDismiss) {
      dialog.addEventListener('pointerdown', handlePointerDown);
      dialog.addEventListener('pointerup', handlePointerUp);
    }

    return () => {
      dialog.removeEventListener('close', handleClose);
      if (!supportsClosedBy && lightDismiss) {
        dialog.removeEventListener('pointerdown', handlePointerDown);
        dialog.removeEventListener('pointerup', handlePointerUp);
      }
    };
  }, [lightDismiss]);

  const closedByAttr = { closedby: lightDismiss ? 'any' : 'closerequest' } as Record<string, string>;

  return (
    <dialog ref={dialogRef} aria-labelledby={titleId} {...closedByAttr}>
      {open && (
        <div className={styles.dialogInner}>
          <header className={styles.dialogHeader}>
            <div>
              <h1 id={titleId} className={styles.dialogTitle}>
                {title}
              </h1>
              {subtitle && <p className={styles.dialogSubtitle}>{subtitle}</p>}
            </div>
            <button
              type="button"
              className={styles.dialogCloseBtn}
              onClick={() => dialogRef.current?.close()}
              aria-label={closeLabel}
            >
              <CloseIcon size={16} />
            </button>
          </header>
          <div className={styles.dialogBody}>{children}</div>
          {footer && <footer className={styles.dialogFooter}>{footer}</footer>}
        </div>
      )}
    </dialog>
  );
}
