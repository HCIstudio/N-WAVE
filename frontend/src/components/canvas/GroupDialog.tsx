// Naming a group of steps (#221), new or existing: the name its subworkflow
// has in the code, checked as it is typed, and its color (#318). An existing
// group can also be ungrouped here.

import type React from "react";
import { useEffect, useId, useState } from "react";
import { GROUP_COLOR_NAMES, GROUP_COLORS } from "../../groups/groupColors";
import { groupName } from "../../groups/groups";
import Modal from "../common/dialogs/Modal";

interface GroupDialogProps {
  isOpen: boolean;
  /** "group" for new steps, "rename" to edit a group. */
  mode: "group" | "rename";
  initialName: string;
  initialColor: number;
  /** The steps it groups (labels). */
  steps: string[];
  /** Why the name (or the steps) can't be used, or null. */
  problemFor: (name: string) => string | null;
  onConfirm: (name: string, color: number) => void;
  /** An existing group: its steps go back on their own. */
  onUngroup?: () => void;
  onClose: () => void;
}

const GroupDialog: React.FC<GroupDialogProps> = ({
  isOpen,
  mode,
  initialName,
  initialColor,
  steps,
  problemFor,
  onConfirm,
  onUngroup,
  onClose,
}) => {
  const inputId = useId();
  const [text, setText] = useState(initialName);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new dialog starts from its name.
  useEffect(() => setText(initialName), [isOpen, initialName]);
  const [color, setColor] = useState(initialColor);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new dialog starts from its color.
  useEffect(() => setColor(initialColor), [isOpen, initialColor]);
  const name = groupName(text);
  const problem = name ? problemFor(name) : "Give the group a name.";
  const confirm = () => {
    if (!problem) onConfirm(name, color);
  };
  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={mode === "group" ? "Group into a subworkflow" : "Edit the group"}
      footer={
        <div className="flex w-full gap-2">
          {mode === "rename" && onUngroup && (
            <button
              type="button"
              onClick={onUngroup}
              className="mr-auto rounded-sm border border-red-500/60 px-3 py-1.5 text-sm text-red-600 hover:bg-red-500/10 dark:text-red-400"
            >
              Ungroup
            </button>
          )}
          <button type="button" onClick={onClose} className="rounded-sm border border-panel-border px-3 py-1.5 text-sm hover:bg-accent">
            Cancel
          </button>
          <button
            type="button"
            onClick={confirm}
            disabled={Boolean(problem)}
            className="rounded-sm bg-nextflow-green px-3 py-1.5 text-sm font-medium text-white disabled:opacity-50"
          >
            {mode === "group" ? "Group" : "Save"}
          </button>
        </div>
      }
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          confirm();
        }}
        className="space-y-3 text-sm"
      >
        <p>
          {mode === "group"
            ? "These steps become one subworkflow in the code: what they read from the other steps becomes its inputs (take:), what the other steps read from them its outputs (emit:). Each step keeps its node and settings."
            : "Its steps become one subworkflow of this name in the code. Ungroup puts them back on their own; each keeps its node and settings."}
        </p>
        <ul className="list-disc pl-5 text-text-light">
          {steps.map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ul>
        <div>
          <label htmlFor={inputId} className="mb-1 block font-medium">
            Name
          </label>
          <input
            id={inputId}
            value={text}
            onChange={(event) => setText(event.target.value)}
            className="w-full rounded-md border border-accent bg-background p-2 text-sm text-text"
            // biome-ignore lint/a11y/noAutofocus: the dialog is for typing this name.
            autoFocus
          />
          {name && name !== text && (
            <p className="mt-1 text-xs text-text-light">
              In the code: <code>{name}</code>
            </p>
          )}
          {problem && (
            <p role="alert" className="mt-1 text-xs text-red-600 dark:text-red-400">
              {problem}
            </p>
          )}
        </div>
        <fieldset>
          <legend className="mb-1 font-medium">Color</legend>
          <div className="flex flex-wrap gap-2">
            {GROUP_COLORS.map((hex, index) => (
              <label key={hex} title={GROUP_COLOR_NAMES[index]} className="cursor-pointer">
                <input
                  type="radio"
                  name="group-color"
                  value={index}
                  checked={color === index}
                  onChange={() => setColor(index)}
                  aria-label={GROUP_COLOR_NAMES[index]}
                  className="peer sr-only"
                />
                <span
                  aria-hidden
                  className="block h-6 w-6 rounded-full border-2 border-transparent ring-offset-2 ring-offset-panel-background peer-checked:ring-2 peer-checked:ring-text peer-focus-visible:outline-2 peer-focus-visible:outline-nextflow-green"
                  style={{ backgroundColor: hex }}
                />
              </label>
            ))}
          </div>
        </fieldset>
      </form>
    </Modal>
  );
};

export default GroupDialog;
