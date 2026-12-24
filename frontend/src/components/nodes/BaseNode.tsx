import {
  Handle,
  Position,
  type Node,
  type NodeProps,
  useConnection,
  useReactFlow,
  useStore,
  useUpdateNodeInternals,
} from "@xyflow/react";
import { memo, type ReactNode, useEffect, useRef } from "react";
import { DynamicIcon } from "../common";
import clsx from "clsx";
import { AlertTriangle, ArrowDownToDot, CheckCircle2, GitBranch, Loader2, XCircle } from "lucide-react";
import { useNodeConditions } from "../../execution/NodeConditionsContext";
import { useNodeProblems } from "../../execution/NodeProblemsContext";
import { useNodeRun } from "../../execution/RunTasksContext";
import { NODE_KINDS, nodeKindOf } from "../../workflows/nodeKinds";
import { armLabel, armProblem, canJoinArm } from "../../branches/branches";
import { useArmDrag } from "../../branches/useArmDrag";
import { acceptsManyConnections } from "../../registry/portArity";
import { useFeature } from "../../settings/useFeatures";
import { nestedEntryOf } from "../../workflows/nested/nestedEntry";
import NodeStack, { STACK_BORDER, type StackTone } from "./NodeStack";
import { useOpenNestedView } from "../../workflows/nested/NestedViewContext";
import { checkPortFit, portSummary, sourceContents, takesAnyFile, targetContents } from "../../registry/portTypes";
import type { SelectedFile } from "../../data/types";
import type { FileEncoding } from "../../utils/fileContent";

/** A port's label: one line on node hover, above the others when its port is hovered. */
const PORT_LABEL_CLASS =
  "absolute top-1/2 -translate-y-1/2 whitespace-nowrap pointer-events-none opacity-0 group-hover:opacity-100 group-hover/port:z-20 transition-opacity bg-white px-1 py-px rounded-sm shadow-xs border z-10";
/** What a port takes or gives, shown only while its port is hovered. */
const PORT_DETAIL_CLASS = "hidden text-[10px] leading-tight text-gray-400 group-hover/port:block";

export interface PortData {
  name: string;
  isConnectable?: boolean;
  label?: string; // Display label for the port
  fileType?: string;
  filePattern?: string;
  /** What the port carries, when its module says (nf-core meta.yml). */
  kind?: PortKind;
  /** Inputs: takes any number of connections, mixed (otherwise one). */
  multiple?: boolean;
  /** Outputs: each item is `[meta, files]` (nf-core `tuple val(meta), path(...)`). */
  metaTuple?: boolean;
  /** Outputs: the names of each item's parts, when it is a tuple (`id, tif`). */
  fields?: string[];
}

/** Files, a folder (e.g. an index), a value, or a tool's versions. */
export type PortKind = "file" | "directory" | "value" | "version";

export interface FileObject {
  name: string;
  /** Text, or base64 when `encoding` says so (binary files such as .fastq.gz). */
  content: string;
  encoding?: FileEncoding;
  size: number;
  fileType?: string; // Detected file type
  order?: number; // Stable display/merge ordering metadata
  originalName?: string; // Legacy name field in older saved workflows
}

// Define the shape of the node's data
export interface NodeData {
  icon?: string;
  label?: string;
  subtitle?: string;
  note?: string; // Small additional note below subtitle
  /** Why nothing connects to this channel code (drawn by the canvas, canvasViews.ts unconnectedCode). */
  unconnected?: string;
  status?: "running" | "success" | "error" | "waiting" | "disabled";
  inputs?: PortData[];
  outputs?: PortData[];
  cpuUsage?: number;
  memoryUsage?: number;
  // Custom data properties
  files?: FileObject[];
  selectedFiles?: SelectedFile[];
  selectedFilterFiles?: FileObject[]; // Files selected for filter operations
  fileContent?: string;
  processedContent?: string;
  // Operator-specific properties
  operatorType?: string; // Specifies which operator: 'filter', 'map', 'reduce'
  filterText?: string;
  isHighlight?: boolean;
  _hasWarning?: boolean; // Warning state (e.g., missing file content)
  previewUnavailable?: boolean;
  previewUnavailableReason?: string;
  // Node-type-specific settings (operator options, process parameters,
  // nf-core and custom-node values, ...) are still read and written through
  // this untyped index signature by many panels. Replacing it with per-node
  // data types is a larger refactor; this is the one allowed explicit any.
  // biome-ignore lint/suspicious/noExplicitAny: see comment above.
  [key: string]: any;

  // Process-specific properties
  processInputs?: { type: string; name: string }[];
}

const onMouseDown = (event: React.MouseEvent) => {
  event.preventDefault();
  event.stopPropagation();
};

const BaseNode = ({
  id,
  data = {},
  type,
  selected,
  isConnectable,
  children,
}: NodeProps<Node<NodeData>> & {
  children?: ReactNode;
}) => {
  // Ports can change at runtime (Parameters references, custom node edits);
  // React Flow has to re-measure the handles to connect to new ones.
  const updateNodeInternals = useUpdateNodeInternals();

  // While a connection is dragged from an output: which inputs here fit it.
  // The selector gives a string, so nodes only re-render when a drag starts
  // or ends, not on every pointer move.
  const dragFrom = useConnection((connection) =>
    connection.inProgress && connection.fromHandle?.type === "source" && connection.fromNode.type !== "branch"
      ? `${connection.fromNode.id}\n${connection.fromHandle.id ?? ""}`
      : "",
  );
  const { getNode, getNodes } = useReactFlow();
  // A branch's arm line is being drawn: the top connection point is where it goes, the data ports aren't.
  const armDrag = useArmDrag();
  const hintsOn = useFeature("connectionHints");
  // Branch handles only show in a workflow with a Branch node (a boolean: re-renders when that changes).
  const hasBranches = useStore((state) => state.nodes.some((node) => node.type === "branch"));
  const joinsArm = hasBranches && canJoinArm({ id, type, data });
  // While an arm's line is drawn: whether this node can go into that arm (null), or why not.
  const armRefusal =
    armDrag && joinsArm
      ? armProblem(armDrag.branch, { id, type, data } as Node<NodeData>, getNodes() as Node<NodeData>[])
      : null;
  const armTarget = Boolean(armDrag) && joinsArm && armRefusal === null;
  const openNested = useOpenNestedView();
  const fitOf = (portName: string): { fits: boolean; message?: string } | null => {
    if (!dragFrom || !hintsOn) return null;
    const [fromId, fromHandle = ""] = dragFrom.split("\n");
    const from = fromId === id ? undefined : (getNode(fromId) as Node<NodeData> | undefined);
    if (!from) return null;
    const self = { id, type, position: { x: 0, y: 0 }, data } as Node<NodeData>;
    const hint = checkPortFit(from, fromHandle, self, portName);
    if (hint) return { fits: false, message: hint.message };
    const given = sourceContents(from, fromHandle);
    if (given && targetContents(self, portName)) return { fits: true };
    // An input that takes any files (MultiQC's) fits any file output.
    if (given && given.kind !== "directory" && takesAnyFile(self, portName))
      return { fits: true, message: "Takes any files" };
    return null;
  };
  // A connection is being drawn from another node: its inputs show their names.
  const dragging = hintsOn && dragFrom !== "" && dragFrom.split("\n")[0] !== id;
  const portKey = [...(data.inputs ?? []), ...(data.outputs ?? [])]
    .map((port) => port.name)
    .join("|");
  // React Flow measures a node when it appears: only later changes need a new
  // measure (one per node on mount would re-render the canvas once per node).
  const measured = useRef("");
  const handleKey = `${id}\n${portKey}\n${hasBranches}`;
  useEffect(() => {
    if (measured.current && measured.current !== handleKey) updateNodeInternals(id);
    measured.current = handleKey;
  }, [id, handleKey, updateNodeInternals]);

  // The last run's state for this node wins over a stored status.
  const { summary: run } = useNodeRun(id);
  // Finished, but past errors Nextflow was told to ignore.
  const ignoredErrors = run?.status === "succeeded" ? run.ignored : 0;
  const status = run
    ? ({ running: "running", succeeded: "success", cached: "success", failed: "error" } as const)[
        run.status
      ]
    : data.status;

  const iconName = data.icon || "DefaultIcon";
  const maxPortCount = Math.max(data.inputs?.length ?? 0, data.outputs?.length ?? 0);
  // Subworkflows and pipelines hold several steps: drawn as a stack, with a
  // Step in bar to see them.
  const hasStepsInside = nestedEntryOf({ type, data }, "") !== null;
  const dynamicMinHeight = Math.max(100, 56 + maxPortCount * 32) + (hasStepsInside ? 28 : 0);
  const dynamicMinWidth = Math.max(120, maxPortCount > 6 ? 152 : 120);

  // Base classes for the node
  const nodeClasses = [
    "group",
    "min-w-[120px]", // Ensure a minimum width
    "on-light bg-[#fcfcfc]", // Corresponds to --color-node-background, a light grey
    "rounded-lg",
    "flex",
    "flex-col",
    "items-center",
    "justify-center",
    // The Step in bar takes the bottom of a stacked node: its content stays above it.
    // The top strip (what kind of node) takes the first 16px.
    hasStepsInside ? "px-4 pt-6 pb-11" : "px-4 pt-6 pb-4",
    "relative",
    "transition-all",
    "duration-300", // Smoother transitions for status changes
    "ease-in-out",
  ];

  const kind = nodeKindOf({ type, data });

  // What the workflow check found here: errors block the run.
  const problems = useNodeProblems(id);
  const problemLevel = problems.some((problem) => problem.level === "error")
    ? "error"
    : problems.length > 0
      ? "warning"
      : null;

  // When the step runs (from the analysis): greyed out when the parameters'
  // values say it won't.
  const conditions = useNodeConditions(id);
  if (conditions?.runs === false) nodeClasses.push("opacity-40", "grayscale");

  // Conditional classes based on node state
  if (problemLevel === "error") {
    nodeClasses.push("ring-2", "ring-red-500", "border-red-500");
  } else if (data._hasWarning) {
    // Warning state takes precedence: missing files or content
    nodeClasses.push(
      "ring-2",
      "ring-yellow-500",
      "border-yellow-500",
      "bg-yellow-50"
    );
    // If selected AND has warning, add extra glow
    if (selected || data.isHighlight) {
      nodeClasses.push("shadow-lg", "shadow-yellow-500/50");
    }
  } else if (selected || data.isHighlight) {
    nodeClasses.push("ring-2", "ring-blue-500", "border-transparent");
  } else {
    nodeClasses.push("border-gray-600"); // Default border
  }

  // A running step keeps its look; its label at the bottom says it runs.
  if (status === "error") {
    nodeClasses.push("border-red-500", "border-2", "bg-red-50");
  } else if (status === "waiting") {
    nodeClasses.push("border-purple-400", "border-2", "bg-purple-50");
  } else if (status === "disabled") {
    nodeClasses.push("opacity-60", "bg-gray-100");
  }

  // The cards of the stack show the same state as the node.
  const stackTone: StackTone =
    problemLevel === "error" || status === "error" || run?.status === "failed"
      ? "error"
      : data._hasWarning
        ? "warning"
        : status === "running" || run?.status === "running"
          ? "running"
          : run?.status === "cached"
            ? "cached"
            : status === "success" || run?.status === "succeeded"
              ? "success"
              : selected || data.isHighlight
                ? "selected"
                : "default";

  // A stacked node draws its state as the same 2px border its cards have
  // (not as a ring outside it), so the edges are evenly spaced.
  const cardClasses = hasStepsInside
    ? [
        ...nodeClasses.filter((name) => !/^(ring-|border-)/.test(name)),
        "border-2",
        STACK_BORDER[stackTone],
      ]
    : nodeClasses;

  return (
    <div
      className={clsx(cardClasses, {
        "shadow-lg shadow-blue-500/40": selected || data.isHighlight,
      })}
      style={{ minHeight: dynamicMinHeight, minWidth: dynamicMinWidth }}
    >
      {hasStepsInside && <NodeStack tone={stackTone} insideBorder />}
      {/* What kind of node this is, in the colors of the workflow previews. */}
      {/* Clipped by a layer with the node's own shape, so its corners are the node's. */}
      {kind && (
        <div
          aria-hidden="true"
          className={clsx(
            "pointer-events-none absolute overflow-hidden rounded-lg",
            cardClasses.includes("border-2") ? "-inset-0.5" : "inset-0",
          )}
        >
          <div
            data-kind={kind}
            title={NODE_KINDS[kind].label}
            className="flex h-4 items-center justify-center text-[9px] font-semibold uppercase leading-none tracking-wider"
            style={{ backgroundColor: NODE_KINDS[kind].color, color: NODE_KINDS[kind].text }}
          >
            {NODE_KINDS[kind].short}
          </div>
        </div>
      )}

      {/* Input Handles */}
      {data.inputs?.map((port, index, arr) => {
        const fit = fitOf(port.name);
        const detail = port.fileType || port.filePattern
          ? [port.fileType, port.filePattern].filter(Boolean).join(" ")
          : portSummary({ type, data }, port.name, "inputs");
        // A taller handle takes any number of connections; a dot takes one.
        const many = acceptsManyConnections(
          { id, type, data, position: { x: 0, y: 0 } },
          port.name,
        );
        return (
        <div
          key={port.name}
          className="group/port absolute left-0"
          style={{ top: `${(100 / (arr.length + 1)) * (index + 1)}%` }}
        >
          <Handle
            type="target"
            position={Position.Left}
            id={port.name}
            className={clsx(
              "!-left-1.5",
              many ? "!w-3 !h-6 !rounded-full" : "!w-3 !h-3",
              fit?.fits === true && "!bg-nextflow-green ring-4 ring-nextflow-green/40",
              fit?.fits === false && "!bg-yellow-400 ring-4 ring-yellow-300/70",
              !fit && "!bg-gray-400",
              armDrag && "!bg-gray-300 !opacity-30",
            )}
            data-fit={fit ? (fit.fits ? "fits" : "mismatch") : undefined}
            data-connections={many ? "many" : "one"}
            data-unavailable={armDrag ? "true" : undefined}
            title={armDrag ? "A branch's line goes to the top of a step, not to its data ports" : fit?.message}
            isConnectable={isConnectable && !armDrag}
            onMouseDown={onMouseDown}
          />
          {(port.label || many || dragging) && (
            // Hovering the node names each port in one short line, so the
            // labels of a node with many ports don't overlap; hovering a
            // port also shows what it takes. While a connection is drawn,
            // every input says what it is, inside the node, where the line
            // coming in from the left doesn't run, colored by whether it fits.
            <div
              className={clsx(
                PORT_LABEL_CLASS,
                dragging ? "left-3 !opacity-100" : "right-3",
                dragging && fit?.fits === true && "!border-nextflow-green",
                dragging && fit?.fits === false && "!border-yellow-400",
              )}
            >
              <div className="text-[10px] leading-tight text-gray-600">{port.label || port.name}</div>
              {detail && <div className={PORT_DETAIL_CLASS}>{detail}</div>}
              <div className={PORT_DETAIL_CLASS}>
                {many ? "any number of connections, mixed" : "one connection"}
              </div>
            </div>
          )}
        </div>
        );
      })}

      <div className="flex items-center justify-center w-10 h-10 mb-1">
        <DynamicIcon name={iconName} className="w-8 h-8 text-gray-700" />
      </div>

      <div className="text-center">
        <div className="text-xs font-semibold text-gray-800 truncate">
          {data.label || "Unnamed Node"}
        </div>
        {(data.subtitle || type) && (
          <div className="text-[10px] text-gray-500 truncate">
            {data.subtitle || type}
          </div>
        )}
        {data.note && (
          <div className="text-[8px] text-gray-400 truncate mt-0.5">
            {data.note}
          </div>
        )}
        {data.unconnected && (
          <div className="text-[9px] italic text-gray-500 truncate mt-0.5" data-unconnected>
            {data.unconnected}
          </div>
        )}
      </div>

      {/* Where a branch's line comes in (on top): a line from a Branch's exit puts the node in that arm. */}
      {joinsArm && (
        <>
          <Handle
            type="target"
            position={Position.Top}
            id="branch"
            title={
              armRefusal ??
              (armTarget
                ? `Drop here: puts this step in the ${armLabel(armDrag?.arm ?? "")} arm`
                : data.branch
                  ? "In a branch's arm"
                  : "Draw a line from a Branch node's exit here to put this step in that arm")
            }
            data-arm-target={armDrag ? (armTarget ? "fits" : "refused") : undefined}
            isConnectable={!dragFrom && (!armDrag || armTarget)}
            onMouseDown={onMouseDown}
            className={clsx(
              "!border-0",
              armTarget
                ? "!h-4 !w-4 !bg-fuchsia-500 ring-4 ring-fuchsia-300/70 animate-pulse"
                : "!h-2 !w-2",
              !armTarget && (data.branch ? "!bg-fuchsia-400" : "!bg-fuchsia-300 !opacity-40"),
              (dragFrom || (armDrag && !armTarget)) && "!opacity-20",
            )}
          />
          {armTarget && (
            <div className="pointer-events-none absolute -top-7 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-sm border border-fuchsia-400 bg-white px-1.5 py-0.5 text-[10px] font-medium text-fuchsia-800 shadow-xs">
              Into the {armLabel(armDrag?.arm ?? "")} arm
            </div>
          )}
        </>
      )}
            {/* Execution Status Indicator */}
      {status && status !== "disabled" && (
        <div className="absolute top-2 right-2">
          {/* A failed run says so in its label below; the dot only for a stored failure without one. */}
          {status === "error" && !run && (
            <div className="w-3 h-3 bg-red-500 rounded-full" title="Failed" />
          )}
          {status === "waiting" && (
            <div
              className="w-3 h-3 bg-purple-400 rounded-full"
              title="Waiting"
            />
          )}
        </div>
      )}

      {/* The workflow check's problems; the full text shows on hover. */}
      {problemLevel && (
        <span
          role="img"
          aria-label={`${problemLevel === "error" ? "Problem" : "Warning"}: ${problems.map((problem) => problem.message).join(" ")}`}
          title={problems.map((problem) => problem.message).join("\n")}
          className={clsx(
            "absolute -top-3 -left-3 flex h-6 min-w-6 items-center justify-center gap-0.5 rounded-full border px-1 text-[10px] font-semibold shadow-xs",
            problemLevel === "error"
              ? "border-red-500 bg-red-100 text-red-700"
              : "border-yellow-500 bg-yellow-100 text-yellow-800",
          )}
        >
          {problemLevel === "error" ? (
            <XCircle className="h-3.5 w-3.5" aria-hidden />
          ) : (
            <AlertTriangle className="h-3.5 w-3.5" aria-hidden />
          )}
          {problems.length > 1 && problems.length}
        </span>
      )}

      {/* The conditions it runs under; greyed when they don't hold now. */}
      {conditions && (
        <span
          role="img"
          aria-label={`${conditions.runs === false ? "Won't run with these parameters" : "Runs when"}: ${conditions.conditions.map((entry) => entry.text).join(" and ")}`}
          title={`${conditions.runs === false ? "Won't run with these parameters. " : ""}Runs when ${conditions.conditions
            .map((entry) => `${entry.text}${entry.holds === null ? " (can't tell before the run)" : entry.holds ? " ✓" : " ✗"}`)
            .join("\nand ")}`}
          data-runs={conditions.runs === null ? "unknown" : String(conditions.runs)}
          className={clsx(
            "absolute -top-3 -right-3 flex h-6 items-center gap-0.5 rounded-full border px-1.5 text-[10px] font-semibold shadow-xs",
            conditions.runs === false ? "border-gray-400 bg-gray-100 text-gray-600" : "border-sky-500 bg-sky-50 text-sky-800",
          )}
        >
          <GitBranch className="h-3.5 w-3.5" aria-hidden />
          if
        </span>
      )}

      {/* What the last run did here; double-click shows its results. */}
      {(run || status === "success" || status === "running") && (
        <output
          aria-label={`Last run: ${run?.status ?? (status === "running" ? "running" : "succeeded")}`}
          title={
            status === "running"
              ? "This step is running: its tasks are counted as they finish. The run panel follows it live."
              : !run
              ? "This step ran without errors"
              : ignoredErrors > 0
                ? "Some tasks failed, but the pipeline is set to go on without them. Double-click to see which."
                : "Double-click to see what this step produced"
          }
          className={clsx(
            "absolute left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full border px-2 py-0.5 text-[10px] font-medium shadow-xs",
            // Below the stack of a node with steps inside.
            hasStepsInside ? "-bottom-7" : "-bottom-3",
            "inline-flex items-center gap-1",
            status === "running" &&
              "border-yellow-400 bg-yellow-100 text-yellow-900",
            (!run || run.status === "succeeded") &&
              status !== "running" &&
              ignoredErrors === 0 &&
              "border-nextflow-green bg-emerald-50 text-nextflow-green-dark",
            ignoredErrors > 0 && "border-amber-500 bg-amber-100 text-amber-900",
            run?.status === "cached" &&
              "border-sky-500 bg-sky-100 text-sky-900",
            run?.status === "failed" && "border-red-500 bg-red-100 text-red-900"
          )}
        >
          {(!run || run.status === "succeeded") && ignoredErrors === 0 && status !== "running" && (
            <CheckCircle2 className="h-3 w-3" aria-hidden />
          )}
          {status === "running" && <Loader2 className="h-3 w-3 animate-spin" aria-hidden />}
          {status === "running"
            ? run && run.total > 1
              ? `Running, ${run.done} of ${run.total} tasks done`
              : "Running"
            : !run
            ? "Done"
            : run.status === "failed"
              ? `Failed${run.total > 1 ? ` ${run.failed}/${run.total}` : ""}`
              : ignoredErrors > 0
                ? `Results ready, ${ignoredErrors} error${ignoredErrors === 1 ? "" : "s"} ignored`
                : run.status === "cached"
                  ? "Reused from cache"
                  : "Results ready"}
        </output>
      )}

      {/* Subworkflows and pipelines: step in, like a debugger, to the steps inside. */}
      {openNested && hasStepsInside && (
        <button
          type="button"
          onClick={(event) => {
            event.stopPropagation();
            openNested(id);
          }}
          onDoubleClick={(event) => event.stopPropagation()}
          aria-label={`Step in: show the steps inside “${data.label || type}”`}
          title="Step in: show the steps inside"
          className="nodrag absolute inset-x-0 bottom-0 flex h-7 items-start justify-center gap-1 rounded-b-lg border-t border-gray-300 bg-gray-100 pt-1 text-[10px] font-medium text-gray-700 hover:bg-nextflow-green hover:text-white"
        >
          <ArrowDownToDot className="h-3.5 w-3.5" aria-hidden />
          Step in
        </button>
      )}

      {/* Render children if they exist */}
      {children}

      {/* Output Handles */}
      {data.outputs?.map((port, index, arr) => (
        <div
          key={port.name}
          className="group/port absolute right-0"
          style={{ top: `${(100 / (arr.length + 1)) * (index + 1)}%` }}
        >
          <Handle
            type="source"
            position={Position.Right}
            id={port.name}
            // A stack's cards reach 14px past the node's inner edge (its 2px
            // border, then 12px). Its outputs touch the outer card's border
            // from outside (the handle is centred on its offset), so they
            // look attached without covering the cards.
            className={clsx(
              "!w-3 !h-3 !bg-gray-400",
              hasStepsInside ? "!-right-[19px]" : "!-right-1.5",
              armDrag && "!bg-gray-300 !opacity-30",
            )}
            data-unavailable={armDrag ? "true" : undefined}
            isConnectable={(port.isConnectable ?? true) && !armDrag}
            onMouseDown={onMouseDown}
          />
          {port.label && (
            <div className={clsx(PORT_LABEL_CLASS, hasStepsInside ? "left-8" : "left-3")}>
              <div className="text-[10px] leading-tight text-gray-600">{port.label}</div>
              {(port.fileType || port.filePattern || portSummary({ type, data }, port.name, "outputs")) && (
                <div className={PORT_DETAIL_CLASS}>
                  {port.fileType || port.filePattern
                    ? [port.fileType, port.filePattern].filter(Boolean).join(" ")
                    : portSummary({ type, data }, port.name, "outputs")}
                </div>
              )}
            </div>
          )}
        </div>
      ))}
      {/* Parameters a branch reads: its dashed line to the branch leaves at the bottom.
          After the outputs, so it is never taken for one (not connectable either). */}
      {hasBranches && type === "parameters" && (
        <Handle
          type="source"
          position={Position.Bottom}
          id="branch-params"
          isConnectable={false}
          className="!h-1.5 !w-1.5 !border-0 !bg-fuchsia-300 !opacity-60"
        />
      )}
    </div>
  );
};

export default memo(BaseNode);
