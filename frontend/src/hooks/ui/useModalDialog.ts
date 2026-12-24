import { type RefObject, useEffect } from "react";
import { useLatestRef } from "./useLatestRef";

/** The open modal dialogs, the topmost last: only that one takes the keyboard. */
const open: HTMLElement[] = [];

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), summary, [contenteditable="true"], [tabindex]:not([tabindex="-1"])';

const focusable = (dialog: HTMLElement): HTMLElement[] =>
  [...dialog.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
    (element) => element.tabIndex >= 0 && (element.checkVisibility?.() ?? true),
  );

/**
 * What the keyboard does with a modal dialog (`aria-modal`): opened, the focus goes into it (a field
 * that took it keeps it); Tab stays inside; Escape closes it, or the one on top of it; closed, the
 * focus goes back to where it was. The dialog's element needs `tabIndex={-1}`.
 */
export const useModalDialog = (ref: RefObject<HTMLElement | null>, isOpen: boolean, onEscape: () => void): void => {
  const close = useLatestRef(onEscape);

  useEffect(() => {
    const dialog = ref.current;
    if (!isOpen || !dialog) return;
    const before = document.activeElement;
    open.push(dialog);
    if (!dialog.contains(before)) dialog.focus();

    const onKeyDown = (event: KeyboardEvent) => {
      if (open.at(-1) !== dialog || event.defaultPrevented) return;
      if (event.key === "Escape") {
        event.preventDefault();
        close.current();
        return;
      }
      if (event.key !== "Tab") return;
      const at = document.activeElement;
      // A card opened from the dialog (a term's explanation) is outside it.
      if (at && !dialog.contains(at) && at.closest('[role="dialog"]')) return;
      const inside = focusable(dialog);
      const first = inside[0];
      const last = inside.at(-1);
      if (!first || !last) {
        event.preventDefault();
        dialog.focus();
      } else if (event.shiftKey && (at === first || at === dialog || !dialog.contains(at))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (at === last || !dialog.contains(at))) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      open.splice(open.indexOf(dialog), 1);
      const at = document.activeElement;
      const lost = !at || at === document.body || dialog.contains(at);
      if (lost && before instanceof HTMLElement && before.isConnected && !dialog.contains(before)) before.focus();
    };
  }, [ref, isOpen, close]);
};
