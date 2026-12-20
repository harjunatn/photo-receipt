import { useEffect } from 'preact/hooks';
import { Overlay } from '../ui/components';

interface Props {
  /** The question, with what is lost if the answer is yes. */
  message: string;
  /** The words on the button that goes ahead. */
  confirm: string;
  onConfirm: () => void;
  onCancel: () => void;
}

/** Asks before something is thrown away. Tapping outside the box, Batal and Escape all leave things as they are. */
export function ConfirmDialog({ message, confirm, onConfirm, onCancel }: Props) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onCancel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onCancel]);

  return (
    <Overlay onClose={onCancel}>
      <div class="dialog confirm" role="alertdialog" aria-modal="true" aria-describedby="confirm-message">
        <p id="confirm-message">{message}</p>
        <div class="dialog-actions">
          <button type="button" class="btn" onClick={onCancel}>
            Batal
          </button>
          <button type="button" class="btn danger-solid" onClick={onConfirm}>
            {confirm}
          </button>
        </div>
      </div>
    </Overlay>
  );
}
