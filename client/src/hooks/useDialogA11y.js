import { useEffect, useRef } from 'react';

let openDialogCount = 0;
let previousBodyOverflow = '';

function lockBodyScroll() {
  if (openDialogCount === 0) previousBodyOverflow = document.body.style.overflow;
  openDialogCount += 1;
  document.body.style.overflow = 'hidden';

  return () => {
    openDialogCount = Math.max(0, openDialogCount - 1);
    if (openDialogCount === 0) document.body.style.overflow = previousBodyOverflow;
  };
}

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not(:disabled)',
  'input:not(:disabled):not([type="hidden"])',
  'select:not(:disabled)',
  'textarea:not(:disabled)',
  '[tabindex]:not([tabindex="-1"])'
].join(',');

export function useDialogA11y(open, onClose) {
  const dialogRef = useRef(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!open || !dialog) return undefined;

    const previouslyFocused = document.activeElement;
    const releaseScrollLock = lockBodyScroll();
    const getFocusableElements = () => [...dialog.querySelectorAll(FOCUSABLE_SELECTOR)]
      .filter((element) => element.getAttribute('aria-hidden') !== 'true' && element.getClientRects().length > 0);

    const initialFocus = dialog.querySelector('[data-dialog-initial-focus]') || getFocusableElements()[0] || dialog;
    initialFocus.focus();

    const handleKeyDown = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onCloseRef.current?.();
        return;
      }

      if (event.key !== 'Tab') return;
      const focusableElements = getFocusableElements();
      if (!focusableElements.length) {
        event.preventDefault();
        dialog.focus();
        return;
      }

      const first = focusableElements[0];
      const last = focusableElements[focusableElements.length - 1];
      const focusIndex = focusableElements.indexOf(document.activeElement);
      if (event.shiftKey && focusIndex <= 0) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (focusIndex === -1 || focusIndex === focusableElements.length - 1)) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      releaseScrollLock();
      if (previouslyFocused instanceof HTMLElement && document.contains(previouslyFocused)) {
        previouslyFocused.focus();
      }
    };
  }, [open]);

  return dialogRef;
}
