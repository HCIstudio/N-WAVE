import type React from "react";
import { useEffect, useRef } from "react";
import Modal from "../common/dialogs/Modal";
import type { NfCoreInstall } from "../../pages/workflow/useNfCoreInstall";
import MissingNfCoreNotice from "./MissingNfCoreNotice";

/** Why the dialog came up: a run, or opening a step that needs a component. */
export type InstallNeed = { kind: "run" } | { kind: "step"; label: string; component: string };

const reason = (need: InstallNeed): string =>
  need.kind === "run"
    ? "The workflow can't run until its nf-core components are installed."
    : `“${need.label}” uses ${need.component}, which isn't installed: until it is, the step has no settings and adds no code.`;

/**
 * Comes up when something needs nf-core components that aren't installed:
 * pressing Run, or opening such a step. It can be closed at any time (an
 * install goes on, and the workflow check shows it); it closes by itself
 * once everything is installed.
 */
const InstallComponentsDialog: React.FC<{
  need: InstallNeed | null;
  install: NfCoreInstall;
  onClose: () => void;
}> = ({ need, install, onClose }) => {
  const wasInstalling = useRef(false);
  const done = install.components.length === 0 && install.failures.length === 0;
  useEffect(() => {
    if (install.installing) wasInstalling.current = true;
    else if (wasInstalling.current && done) {
      wasInstalling.current = false;
      onClose();
    }
  }, [install.installing, done, onClose]);

  return (
    <Modal
      isOpen={need !== null && (install.components.length > 0 || install.failures.length > 0)}
      onClose={onClose}
      title="Install nf-core components?"
      footer={
        <button
          type="button"
          onClick={onClose}
          className="rounded-md border border-panel-border px-3 py-1.5 text-sm text-text hover:bg-accent"
        >
          {install.installing ? "Hide" : "Not now"}
        </button>
      }
    >
      {need && <p className="mb-3 text-sm text-text">{reason(need)}</p>}
      <MissingNfCoreNotice install={install} />
      <p className="mt-3 text-xs text-text-light">
        They come from GitHub (nf-core/modules) and are installed once for all workflows. Until then you can still
        build, view and export the workflow; the workflow check next to Run lists what is missing.
      </p>
    </Modal>
  );
};

export default InstallComponentsDialog;
