import type React from "react";
import { useState, useRef, useEffect } from "react";
import { ProcessDropdown } from "../common";
import type { NextflowProcess } from "../../data/types";
import type { StoredCustomNode } from "../../registry/customNodes";

interface HeaderProps {
  onProcessSelect: (process: NextflowProcess) => void;
  onCustomNodeSaved?: (node: StoredCustomNode) => void;
  onCustomNodeDeleteRequested?: (node: StoredCustomNode) => void;
}

const Header: React.FC<HeaderProps> = ({
  onProcessSelect,
  onCustomNodeSaved,
  onCustomNodeDeleteRequested,
}) => {
  const [isDropdownOpen, setDropdownOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  const handleSelectProcess = (process: NextflowProcess) => {
    onProcessSelect(process);
    setDropdownOpen(false);
  };

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (
        dropdownRef.current &&
        !dropdownRef.current.contains(event.target as Node) &&
        // Not in a dialog the menu opened (it is in the body), nor on its backdrop.
        document.querySelector('[aria-modal="true"]') === null
      ) {
        setDropdownOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  // Escape closes the menu, unless a dialog or a term's card opened from it is on top (that closes first).
  useEffect(() => {
    if (!isDropdownOpen) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      if (document.querySelector('dialog[open], [role="dialog"]:not([data-floating-panel]), [aria-modal="true"]')) return;
      // Not the node's panel behind it as well.
      event.stopPropagation();
      setDropdownOpen(false);
      buttonRef.current?.focus();
    };
    // Before the dialogs' own listeners: when one of them has closed its dialog, none is there anymore.
    document.addEventListener("keydown", closeOnEscape, true);
    return () => document.removeEventListener("keydown", closeOnEscape, true);
  }, [isDropdownOpen]);

  return (
    <div className="absolute top-4 right-4 z-10" data-canvas-overlay>
      <div className="relative" ref={dropdownRef}>
        <button
          ref={buttonRef}
          type="button"
          aria-expanded={isDropdownOpen}
          onClick={() => {
            setDropdownOpen((prev) => !prev);
          }}
          data-tutorial-add-node
          className="p-2 bg-background border border-accent rounded-md shadow-xs text-text hover:bg-accent"
          aria-label="Add node"
        >
          <svg
            aria-hidden="true"
            xmlns="http://www.w3.org/2000/svg"
            width="24"
            height="24"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <line x1="12" y1="5" x2="12" y2="19" />
            <line x1="5" y1="12" x2="19" y2="12" />
          </svg>
        </button>
        {isDropdownOpen && (
          <ProcessDropdown
            onSelectProcess={handleSelectProcess}
            onCustomNodeSaved={onCustomNodeSaved}
            onCustomNodeDeleteRequested={onCustomNodeDeleteRequested}
          />
        )}
      </div>
    </div>
  );
};

export default Header;
