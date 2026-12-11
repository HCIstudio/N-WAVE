// What the metro map's marks mean (MetroLayer): opened from the map's banner.
// For people new to it: a station is a step, a line a connection, and what
// the colors, dashes and stubs say. Also where the lines of shared inputs
// (a prepared genome read by most steps) are drawn in full or as stubs.

import type React from "react";
import { useEffect, useRef, useState } from "react";
import { setMetroFullLines, useMetroFullLines } from "../../canvas/metroView";

const Swatch: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <svg aria-hidden width="34" height="14" viewBox="0 0 34 14" className="shrink-0">
    {children}
  </svg>
);

const ROWS: Array<{ mark: React.ReactNode; text: string }> = [
  {
    mark: (
      <Swatch>
        <line x1="2" y1="7" x2="32" y2="7" stroke="#3b82f6" strokeWidth="4" strokeLinecap="round" />
        <circle cx="17" cy="7" r="5" fill="var(--color-background, #111)" stroke="#3b82f6" strokeWidth="2" />
      </Swatch>
    ),
    text: "A step is a station, a connection a line, in its group's color. Steps of no group are grey.",
  },
  {
    mark: (
      <Swatch>
        <line x1="2" y1="4" x2="32" y2="4" stroke="#60a5fa" strokeWidth="3" />
        <line x1="2" y1="10" x2="32" y2="10" stroke="#2563eb" strokeWidth="3" />
      </Swatch>
    ),
    text: "Lines of one color side by side come in shades, to tell them apart.",
  },
  {
    mark: (
      <Swatch>
        <circle cx="17" cy="7" r="6" fill="#ffffff" stroke="#a855f7" strokeWidth="2" />
      </Swatch>
    ),
    text: "White: an interchange, where lines of several groups meet.",
  },
  {
    mark: (
      <Swatch>
        <line x1="2" y1="7" x2="32" y2="7" stroke="#d97706" strokeWidth="2" strokeDasharray="5 4" />
      </Swatch>
    ),
    text: "Dashed amber: a connection made in the code, not drawn on the canvas.",
  },
  {
    mark: (
      <Swatch>
        <line x1="2" y1="7" x2="11" y2="7" stroke="#3b82f6" strokeWidth="2" opacity="0.6" />
        <line x1="23" y1="7" x2="32" y2="7" stroke="#3b82f6" strokeWidth="2" opacity="0.6" />
      </Swatch>
    ),
    text: "Short stubs: a shared input, such as a prepared genome, that many steps read. Point at a station to see where its stubs go.",
  },
  {
    mark: (
      <Swatch>
        <circle cx="17" cy="7" r="3" fill="var(--color-background, #111)" stroke="#94a3b8" strokeWidth="2" />
      </Swatch>
    ),
    text: "A small unnamed dot: channel code where lines meet (with channel code hidden). A small diamond: a branch.",
  },
  {
    mark: (
      <Swatch>
        <circle cx="9" cy="7" r="5" fill="#22c55e" />
        <circle cx="25" cy="7" r="5" fill="#ef4444" />
      </Swatch>
    ),
    text: "During and after a run: green done, amber running, red failed. A red ring: a problem to fix.",
  },
];

const MetroLegend: React.FC = () => {
  const [open, setOpen] = useState(false);
  const full = useMetroFullLines();
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (event: PointerEvent | KeyboardEvent) => {
      if (event instanceof KeyboardEvent ? event.key === "Escape" : !box.current?.contains(event.target as globalThis.Node)) setOpen(false);
    };
    window.addEventListener("pointerdown", close);
    window.addEventListener("keydown", close);
    return () => {
      window.removeEventListener("pointerdown", close);
      window.removeEventListener("keydown", close);
    };
  }, [open]);
  return (
    <div ref={box} className="pointer-events-auto relative inline-block">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
        className="ml-1 rounded-full px-1.5 font-medium text-nextflow-green hover:underline"
      >
        Legend
      </button>
      {open && (
        <section
          aria-label="Metro map legend"
          className="absolute left-1/2 top-full mt-2 w-[22rem] -translate-x-1/2 rounded-lg border border-panel-border bg-background p-3 text-left text-xs text-text shadow-xl"
        >
          <ul className="space-y-1.5">
            {ROWS.map((row) => (
              <li key={row.text} className="flex items-start gap-2">
                {row.mark}
                <span>{row.text}</span>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-text-light">
            Moving dashes: data flowing from step to step. Point at a line to see what it carries; click a station to
            select its step and see its path; double-click it to zoom to it.
          </p>
          <label className="mt-2 flex items-center gap-2">
            <input type="checkbox" checked={full} onChange={(event) => setMetroFullLines(event.target.checked)} />
            Draw shared inputs' lines in full
          </label>
        </section>
      )}
    </div>
  );
};

export default MetroLegend;
