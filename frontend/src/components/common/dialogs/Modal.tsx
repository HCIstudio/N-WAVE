declare global {
  interface Window {
    __modalOpenCount?: number;
  }
}

// Resource Management Modal
import type React from "react";
import { useId, useRef, type FC, type PropsWithChildren } from "react";
import { X } from "lucide-react";
import { useModalDialog } from "../../../hooks/ui/useModalDialog";

interface ModalProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  footer?: React.ReactNode;
  /** A wider dialog, for content laid out in columns. */
  wide?: boolean;
}

const Modal: FC<PropsWithChildren<ModalProps>> = ({
  isOpen,
  onClose,
  title,
  children,
  footer,
  wide = false,
}) => {
  const titleId = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);

  useModalDialog(dialogRef, isOpen, onClose);

  if (!isOpen) {
    return null;
  }

  return (
    // Clicking the backdrop (but not the dialog) closes, as Escape does.
    // biome-ignore lint/a11y/useKeyWithClickEvents: Escape closes it too (useModalDialog).
    // biome-ignore lint/a11y/noStaticElementInteractions: the backdrop click is a pointer shortcut for the dialog's own close button.
    <div
      // Above the settings dialog (z-[60]) and run panel, which may open one.
      className="fixed inset-0 bg-overlay z-[70] flex justify-center items-center"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <dialog
        ref={dialogRef}
        tabIndex={-1}
        open
        aria-modal="true"
        aria-labelledby={titleId}
        className={`relative bg-panel-background text-text rounded-lg shadow-xl w-full max-h-[calc(100dvh-2rem)] mx-4 flex flex-col ${wide ? "max-w-4xl" : "max-w-lg"}`}
      >
        <div className="flex items-center justify-between p-4 border-b border-panel-border">
          <h2 id={titleId} className="text-lg font-semibold">
            {title}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="p-1 text-text-light hover:text-text hover:bg-accent-hover rounded-md"
          >
            <X size={20} aria-hidden />
          </button>
        </div>
        <div className="p-4 overflow-auto grow">{children}</div>
        {footer && (
          <div className="flex justify-end p-4 border-t border-panel-border">
            {footer}
          </div>
        )}
      </dialog>
    </div>
  );
};

export default Modal;
