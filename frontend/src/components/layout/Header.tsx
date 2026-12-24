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

  return (
    <div className="absolute top-4 right-4 z-10" data-canvas-overlay>
      <div className="relative" ref={dropdownRef}>
        <button
          type="button"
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
            onClose={() => setDropdownOpen(false)}
            onCustomNodeSaved={onCustomNodeSaved}
            onCustomNodeDeleteRequested={onCustomNodeDeleteRequested}
          />
        )}
      </div>
    </div>
  );
};

export default Header;
