// A line the canvas draws but nobody drew: a connection made in code, or
// steps connected through hidden channel code (the "Steps only" view).
// Dashed, and not editable.

import {
  BaseEdge,
  EdgeLabelRenderer,
  type EdgeProps,
  getBezierPath,
  Position,
} from "@xyflow/react";
import type React from "react";
import { createContext, useContext, useState } from "react";
import { armStyle } from "../../branches/armStyles";
import type { ThroughData } from "../../canvas/canvasViews";

/** Shows the channel code a dashed connection goes through (#315): channel code shown again, there. */
export const ShowChannelCodeContext = createContext<(nodeId: string) => void>(() => {});

const DerivedEdge: React.FC<EdgeProps> = ({
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  markerEnd,
  data,
}) => {
  const [hovered, setHovered] = useState(false);
  const [open, setOpen] = useState(false);
  const showChannelCode = useContext(ShowChannelCodeContext);
  // Many lines into one step: side by side before it, each in its lane, then into its input (a bundle).
  const bundle = (data as Partial<ThroughData> | undefined)?.bundle;
  const side = targetPosition === Position.Right ? 1 : -1;
  const joinX = targetX + side * 60;
  const joinY = bundle ? bundle.y + (bundle.lane ?? 0) : targetY;
  const [curve, curveX, curveY] = getBezierPath({
    sourceX,
    sourceY,
    sourcePosition,
    targetX: bundle ? joinX : targetX,
    targetY: joinY,
    targetPosition,
  });
  const path = bundle ? `${curve} C ${joinX - side * 30},${joinY} ${targetX + side * 30},${targetY} ${targetX},${targetY}` : curve;
  // Its label where they meet: the same place for all of them.
  const labelX = bundle ? joinX : curveX;
  const labelY = bundle ? joinY : curveY;
  const kind = (data as { kind?: string } | undefined)?.kind;
  const inCode = kind === "code";
  const arm = (data as { arm?: string } | undefined)?.arm;
  const label = String((data as { label?: unknown } | undefined)?.label ?? "");
  // A branch's lines: to an arm's steps in the arm's color, from its parameters in violet.
  const stroke = kind === "branch" ? armStyle(arm ?? "if").line : kind === "branch-params" ? "#c026d3" : inCode ? "#d97706" : "#9ca3af";
  const dash = kind === "branch" ? "8 4" : kind === "branch-params" ? "3 3" : inCode ? "6 4" : "2 4";
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: hovering only shows what the line is.
    <g
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      // Through hidden channel code: a click lists it.
      onClick={kind === "through" ? () => setOpen((shown) => !shown) : undefined}
      // React Flow takes clicks off lines that can't be selected: this one lists what it goes through.
      style={kind === "through" ? { cursor: "pointer", pointerEvents: "stroke" } : undefined}
      data-derived={kind === "branch" || kind === "branch-params" ? kind : inCode ? "code" : "through"}
    >
      <path d={path} fill="none" stroke="transparent" strokeWidth={16} />
      <BaseEdge
        path={path}
        markerEnd={markerEnd}
        style={{
          stroke,
          strokeDasharray: dash,
          strokeWidth: kind === "branch" ? 2 : 1.5,
        }}
      />
      {open && kind === "through" && (
        <EdgeLabelRenderer>
          <div
            role="dialog"
            aria-label="Through channel code"
            style={{
              position: "absolute",
              transform: `translate(-50%, -100%) translate(${labelX}px,${labelY - 6}px)`,
              pointerEvents: "all",
              zIndex: 1002,
            }}
            className="nodrag nopan w-64 rounded-md border border-panel-border bg-panel-background p-2 text-xs text-text shadow-lg"
          >
            <p className="font-medium">Through channel code</p>
            <ol className="my-1 list-inside list-decimal text-text-light">
              {(data as ThroughData).via.map((item) => (
                <li key={item.id} className="truncate">
                  {item.label}
                </li>
              ))}
            </ol>
            <div className="flex justify-end gap-1">
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="rounded-sm px-2 py-0.5 text-text-light hover:bg-accent hover:text-text"
              >
                Close
              </button>
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  const first = (data as ThroughData).via[0];
                  if (first) showChannelCode(first.id);
                }}
                className="rounded-sm border border-panel-border px-2 py-0.5 hover:bg-accent"
              >
                Show channel code
              </button>
            </div>
          </div>
        </EdgeLabelRenderer>
      )}
      {hovered && !open && label && (
        <EdgeLabelRenderer>
          <div
            role="note"
            style={{
              position: "absolute",
              transform: `translate(-50%, -100%) translate(${labelX}px,${labelY - 6}px)`,
              zIndex: 1001,
            }}
            className="nodrag nopan rounded-sm border border-panel-border bg-panel-background px-2 py-0.5 text-xs text-text shadow-sm"
          >
            {bundle ? `${label}: one of the lines from ${bundle.count} steps into this one` : label}
          </div>
        </EdgeLabelRenderer>
      )}
    </g>
  );
};

export default DerivedEdge;
