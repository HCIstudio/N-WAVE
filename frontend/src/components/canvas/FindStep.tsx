// "Find a step" (#316): a search box at the top left of the canvas, opened
// with Ctrl+F or ⌘+F. It matches as you type; choosing a result goes to it.

import type { Node } from "@xyflow/react";
import { Search, X } from "lucide-react";
import type React from "react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { type FoundStep, findSteps } from "../../canvas/findSteps";

interface FindStepProps {
  nodes: Node[];
  /** Groups found too (Global Settings → Features). */
  groups: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onChoose: (found: FoundStep) => void;
}

const BUTTON = "flex items-center gap-1 rounded-sm px-1.5 py-0.5 text-text hover:bg-accent";
const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);

const FindStep: React.FC<FindStepProps> = ({ nodes, groups, open, onOpenChange, onChoose }) => {
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const listId = useId();
  const found = useMemo(() => findSteps(nodes, query, { groups }), [nodes, query, groups]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: other results: the first one again.
  useEffect(() => setActive(0), [query]);
  // Opened (again, with the shortcut too): the text selected, to type over.
  useEffect(() => {
    if (open) input.current?.select();
  }, [open]);

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => onOpenChange(true)}
        className={BUTTON}
        title={`Find a step by its name, process name or group (${isMac ? "⌘" : "Ctrl"}+F)`}
      >
        <Search className="h-4 w-4" aria-hidden />
        Find a step
      </button>
    );
  }

  const choose = (item: FoundStep | undefined) => {
    if (!item) return;
    onChoose(item);
    onOpenChange(false);
  };
  const optionId = (index: number) => `${listId}-${index}`;
  const onKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (found.length === 0) return;
      const step = event.key === "ArrowDown" ? 1 : -1;
      setActive((index) => (index + step + found.length) % found.length);
    } else if (event.key === "Enter") {
      event.preventDefault();
      choose(found[active]);
    } else if (event.key === "Escape") {
      event.preventDefault();
      onOpenChange(false);
    } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "f") {
      // Already open: not the browser's find.
      event.preventDefault();
      input.current?.select();
    }
  };

  return (
    <div className="relative">
      <div className="flex items-center gap-1">
        <Search className="h-4 w-4 shrink-0 text-text-light" aria-hidden />
        <input
          ref={input}
          // biome-ignore lint/a11y/noAutofocus: it opens to be typed in.
          autoFocus
          type="search"
          role="combobox"
          aria-label="Find a step"
          aria-expanded={query.trim() !== ""}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={found[active] ? optionId(active) : undefined}
          placeholder="Find a step…"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={onKeyDown}
          // A click elsewhere closes it (a click on a result chooses it first).
          onBlur={() => onOpenChange(false)}
          className="nodrag w-56 rounded-sm border border-panel-border bg-background px-1.5 py-0.5 text-sm text-text outline-hidden focus:border-nextflow-green"
        />
        <button
          type="button"
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => onOpenChange(false)}
          className="rounded-sm p-0.5 text-text-light hover:bg-accent hover:text-text"
          aria-label="Close find"
        >
          <X className="h-4 w-4" aria-hidden />
        </button>
      </div>
      {query.trim() !== "" && (
        <div
          id={listId}
          role="listbox"
          aria-label="Steps found"
          className="absolute left-0 top-full z-30 mt-2 max-h-80 w-80 overflow-y-auto rounded-md border border-panel-border bg-panel-background py-1 shadow-lg"
        >
          {found.length === 0 && <p className="px-3 py-1.5 text-text-light">No step is called that.</p>}
          {found.map((item, index) => (
            <div
              key={item.kind === "step" ? item.id : `group:${item.group}`}
              id={optionId(index)}
              role="option"
              // Focus stays in the search box (aria-activedescendant).
              tabIndex={-1}
              aria-selected={index === active}
              // Before the search box's blur, which would close it.
              onMouseDown={(event) => {
                event.preventDefault();
                choose(item);
              }}
              onMouseEnter={() => setActive(index)}
              className={`cursor-pointer px-3 py-1 ${index === active ? "bg-accent" : ""}`}
            >
              <span className="block truncate text-text">{item.label}</span>
              <span className="block truncate text-xs text-text-light">{item.detail}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

export default FindStep;
