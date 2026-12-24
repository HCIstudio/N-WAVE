import { type RunValue, withRunValues } from "../project/runValues";
import type { SaveNodeData } from "../components/panels/base/saveNodeData";
import { Loader } from "lucide-react";
import type React from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate, useParams } from "react-router";
import { type Node, ReactFlowProvider, useReactFlow } from "@xyflow/react";
import api, { isDemoMode } from "../api";
import { refreshCustomNodes } from "../api/customNodes";
import BottomBar from "../components/canvas/BottomBar";
import Canvas from "../components/canvas/Canvas";
import DeleteDropZone from "../components/canvas/DeleteDropZone";
import WorkflowCheckButton from "../components/canvas/WorkflowCheckButton";
import { useFitNodes, useFitWhole } from "../components/canvas/useFitWhole";
import { useKeepWholeInView } from "../components/canvas/useKeepWholeInView";
import {
  ConfirmDialog,
  ErrorBoundary,
  ErrorFallback,
  Toast,
  WorkflowExecutionErrorNotification,
} from "../components/common";
import CustomNodeModal from "../components/common/forms/CustomNodeModal";
import ShortcutsDialog from "../components/canvas/ShortcutsDialog";
import ExecutionStatusPanel from "../components/common/workflow/ExecutionStatusPanel";
import Header from "../components/layout/Header";
import type { NodeData } from "../components/nodes/BaseNode";
import { useWorkflowContext, WorkflowProvider } from "../context/WorkflowContext";
import type { NextflowProcess } from "../data/types";
import { explainFailure, failedProcessOf } from "../execution/failureExplanations";
import { nodeIdForProcess } from "../execution/nodeRuns";
import { ConnectionHintsContext } from "../execution/ConnectionHintsContext";
import { NodeProblemsContext } from "../execution/NodeProblemsContext";
import { connectionHints } from "../registry/portTypes";
import { RunTasksContext } from "../execution/RunTasksContext";
import type { ExecutionSettings } from "../types/execution";
import { getApiErrorMessage } from "../utils/errors";
import { findFreePosition } from "../utils/nodePlacement";
import CanvasNotices from "./workflow/CanvasNotices";
import CopyPromptDialog from "./workflow/CopyPromptDialog";
import { SettingsPrediction, useRunModel } from "../components/common/workflow/RunBottlenecks";
import { memoryBytes } from "../utils/memory";
import SaveConflictDialog from "./workflow/SaveConflictDialog";
import NodePanels from "./workflow/NodePanels";
import { useCanvasHistory } from "./workflow/useCanvasHistory";
import { useCanvasShortcuts } from "./workflow/useCanvasShortcuts";
import { useCustomNodeActions } from "./workflow/useCustomNodeActions";
import { useEditGuards } from "./workflow/useEditGuards";
import { useLibraryNodes } from "./workflow/useLibraryNodes";
import { useNodeDeletion } from "./workflow/useNodeDeletion";
import { useNodePanels } from "./workflow/useNodePanels";
import { useRunTasks } from "./workflow/useRunTasks";
import {
  type CopiedFromState,
  useWorkflowDocument,
} from "./workflow/useWorkflowDocument";
import { useWorkflowCheck } from "./workflow/useWorkflowCheck";
import type { WorkflowProblem } from "./workflow/workflowCheck";
import { useWorkflowRun } from "./workflow/useWorkflowRun";
import { useRunResume } from "./workflow/useRunResume";
import { useCanvasActivity } from "./workflow/useCanvasActivity";
import { logActivity } from "../activity/activityLog";
import NestedView from "../components/canvas/NestedView";
import AnalysisPanel from "../components/canvas/AnalysisPanel";
import AnalyseButton from "../components/canvas/AnalyseButton";
import { useWorkflowAnalysis } from "../analysis/useWorkflowAnalysis";
import { useStepConditions } from "../analysis/useStepConditions";
import { NodeConditionsContext } from "../execution/NodeConditionsContext";
import { useCanvasView } from "../canvas/useCanvasView";
import CanvasViewSwitch from "../components/canvas/CanvasViewSwitch";
import NeedsInstall, { demoUnavailable, NEEDS_INSTALL } from "../components/common/ui/NeedsInstall";
import GraphView, { type GraphUnavailable } from "../components/graphView/GraphView";
import GroupDialog from "../components/canvas/GroupDialog";
import { GroupActionsContext } from "../components/canvas/GroupNodes";
import GroupBar from "../components/canvas/GroupBar";
import ProjectPanel, { type ProjectFocus } from "../components/canvas/ProjectPanel";
import { projectContents } from "../project/projectContents";
import FindStep from "../components/canvas/FindStep";
import type { FoundStep } from "../canvas/findSteps";
import { ShowChannelCodeContext } from "../components/canvas/DerivedEdge";
import { isChannelCode, LARGE_WORKFLOW_STEPS } from "../canvas/canvasViews";
import { groupColor, groupColorsOf } from "../groups/groupColors";
import { dimEdgeOffPath, dimOffPath, stepPath } from "../canvas/stepPath";
import { useChannelCodeHidden } from "./workflow/useChannelCodeHidden";
import { CONTEXT_CLASS, foldedGroups, foldId, foldShowing, withFolded } from "../groups/folding";
import { drawnGroupsOf, groupOf, groupParentsOf, isGroupable } from "../groups/groups";
import { useGroups } from "./workflow/useGroups";
import { buildSubworkflowCopy, CopySubworkflowContext } from "../workflows/copySubworkflowWorkflow";
import { nestedEntryOf } from "../workflows/nested/nestedEntry";
import { NestedViewContext } from "../workflows/nested/NestedViewContext";
import { getProcessNameForNode } from "../generators/core/generateNextflowScript";
import { runStages } from "../execution/runStages";
import { applyRunDefaults } from "../settings/effectiveSettings";
import { useRunDefaults } from "../settings/useRunDefaults";
import { useFeature, useFeatures } from "../settings/useFeatures";
import { autoLayoutBranches } from "../workflows/import/autoLayout";
import RunCacheSettings from "../components/common/workflow/RunCacheSettings";
import { publishCourseStage } from "../courses/courseStage";
import { nextflowConfigFor, usesOwnConfig, type WorkflowSource } from "./workflow/workflowExport";
import { useWorkflowExports } from "./workflow/useWorkflowExports";
import { setMetroMode, useMetroMode } from "../canvas/metroView";
import { useNfCoreInstall } from "./workflow/useNfCoreInstall";
import MissingNfCoreNotice from "../components/canvas/MissingNfCoreNotice";
import InstallComponentsDialog, { type InstallNeed } from "../components/canvas/InstallComponentsDialog";

const WorkflowPageContent: React.FC = () => {
  const {
    nodes,
    edges,
    onNodesChange,
    onEdgesChange,
    onConnect,
    setNodes,
    setEdges,
    updateNodeData,
    isDirty,
    setIsDirty,
    isValidConnection,
    onConnectStart,
    onConnectEnd,
    toast,
    closeToast,
    showToast,
  } = useWorkflowContext();
  // Errors from user actions (save, duplicate, script generation) are shown as
  // toasts so the editor stays usable.
  const showError = useCallback(
    (message: string) => showToast(message, "error"),
    [showToast]
  );
  const showNotice = useCallback(
    (message: string) => showToast(message, "info"),
    [showToast]
  );
  const { id: workflowId } = useParams<{ id: string }>();
  const { screenToFlowPosition, getNodes, getZoom, getViewport, setViewport } = useReactFlow();
  const fitWhole = useFitWhole();
  const fitNodes = useFitNodes();

  const workflow = useWorkflowDocument({
    workflowId,
    nodes,
    edges,
    setNodes,
    setEdges,
    isDirty,
    setIsDirty,
    showError,
    showNotice,
  });
  const {
    readOnly,
    requestCopy,
    workflowName,
    executionSettings,
    rename,
    changeExecutionSettings,
  } = workflow;
  // What runs and exports use: the workflow's settings with the defaults of
  // the Settings page filled in.
  const runDefaults = useRunDefaults();
  // Without run profiles (Global Settings → Features), runs use this computer.
  const runProfilesOn = useFeature("runProfiles");
  const runSettings = useMemo(
    () => applyRunDefaults(executionSettings, runDefaults.defaults, runProfilesOn),
    [executionSettings, runDefaults.defaults, runProfilesOn]
  );
  // A fresh copy of an example says so once it's open.
  const location = useLocation();
  const navigate = useNavigate();
  // A notice the page that opened this one left for it (a new page per workflow).
  const copied = location.state as (CopiedFromState & { notice?: string }) | null;
  useEffect(() => {
    const notice = copied?.copiedFrom
      ? `You're editing “${copied.copyName}”, your own copy. The example “${copied.copiedFrom}” is unchanged.`
      : copied?.notice;
    if (!notice) return;
    showToast(notice, "success");
    navigate(location.pathname, { replace: true, state: null });
  }, [copied, showToast, navigate, location.pathname]);
  const run = useWorkflowRun({
    nodes,
    edges,
    workflowId,
    workflowName: workflow.workflowName,
    rawSource: workflow.rawSource,
    sourceFormat: workflow.sourceFormat,
    updateNodeData,
    showToast,
  });
  // The run panel opening over the canvas: the whole workflow stays in view, clear of it.
  useKeepWholeInView(!run.panelMinimized, '[aria-label="Run panel"]');
  const { isRunning } = run;
  // A notification about a run opens the workflow with its run panel.
  const notifiedRun = new URLSearchParams(location.search).get("run");
  useEffect(() => {
    if (!notifiedRun) return;
    run.setPanelTab(notifiedRun === run.lastRunId ? "steps" : "history");
    run.openPanel();
    navigate(location.pathname, { replace: true });
  }, [notifiedRun, run.lastRunId, run.setPanelTab, run.openPanel, navigate, location.pathname]);
  // Closing or reloading the tab while a run goes asks first (the run goes
  // on, and opening the workflow again follows it), and so does closing it
  // with a change not saved yet (autosave waits a moment after the last one).
  useEffect(() => {
    if (!isRunning && !isDirty) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [isRunning, isDirty]);
  const guards = useEditGuards({
    isRunning,
    readOnly,
    requestCopy,
    showToast,
    setIsDirty,
    onNodesChange,
    onEdgesChange,
    onConnect,
  });
  const { blockedByRun, canEdit, ensureEditable } = guards;
  const history = useCanvasHistory({
    nodes,
    edges,
    setNodes,
    setEdges,
    setIsDirty,
    enabled: !workflow.isLoading && !readOnly && !isRunning,
    documentKey: workflowId,
    isLoading: workflow.isLoading,
  });
  // Verbose mode: what changes on the canvas.
  useCanvasActivity({ workflowId, nodes, edges, isLoading: workflow.isLoading });
  const { missingNfCoreComponents, reloadInstalledNfCore } =
    useLibraryNodes(nodes);
  // Installing them: from the workflow check, or the dialog that comes up
  // when running or opening a step needs them.
  const nfCoreInstall = useNfCoreInstall(missingNfCoreComponents, reloadInstalledNfCore);
  const [installNeed, setInstallNeed] = useState<InstallNeed | null>(null);
  const closeInstallDialog = useCallback(() => setInstallNeed(null), []);
  // Opening a step asks once per workflow: after "Not now", its other steps open without asking.
  const askedForStep = useRef<string | undefined>(undefined);
  const needsInstall = missingNfCoreComponents.length > 0;
  // Analyse: the generated code checked (nextflow lint, BioFlow-Insight) and its structure.
  const analysisOn = useFeature("analysis");
  // Steps or metro map, chosen in the canvas's bar (metroView.ts).
  const metroOn = useFeature("metroMap");
  const metroMode = useMetroMode();
  const analysis = useWorkflowAnalysis(nodes, edges, workflowName, workflowId, workflow.sourceFormat);
  const [analysisOpen, setAnalysisOpen] = useState(false);
  // When steps run: the analysis's conditions with the Parameters node's values.
  const stepConditions = useStepConditions(analysis, nodes, useFeature("conditions") && analysisOn, useFeature("conditions"));
  // The editor or a graph of the code, and the connections the code makes that the canvas doesn't show.
  // The group stepped into (#313): the canvas shows only its steps.
  const [stepIn, setStepIn] = useState<string | null>(null);
  // Groups and folding switched off (Global Settings → Features): groups are drawn as their steps.
  const groupsOn = useFeature("groups");
  // Channel code shown or hidden (#315): remembered per workflow; can be switched off for everyone.
  const channelCodeToggleOn = useFeature("hideChannelCode");
  // A large workflow (an imported pipeline) starts with it hidden: its tools stand out.
  const largeWorkflow = useMemo(() => nodes.filter(isGroupable).length > LARGE_WORKFLOW_STEPS, [nodes]);
  const [channelCodeChoice, setChannelCodeHidden] = useChannelCodeHidden(workflowId, largeWorkflow);
  const hasChannelCode = useMemo(() => nodes.some(isChannelCode), [nodes]);
  const channelCodeHidden = channelCodeToggleOn && channelCodeChoice && hasChannelCode;
  const canvasView = useCanvasView(nodes, edges, workflowName, {
    showCodeConnections: useFeature("connectionHints"),
    stepIn: groupsOn ? stepIn : null,
    groups: groupsOn,
    hideChannelCode: channelCodeHidden,
  });
  // Groups of steps (#221): grouped from a selection or the analysis's suggestions.
  const grouping = useGroups({ nodes, edges, setNodes, setIsDirty, ensureEditable });
  // A group that is gone (ungrouped, renamed) can't stay stepped into.
  useEffect(() => {
    if (stepIn && (!groupsOn || !grouping.groups.has(stepIn))) setStepIn(null);
  }, [stepIn, groupsOn, grouping.groups]);
  // Switching groups on or off lays the workflow out again in full (#314):
  // with each group's steps together, or as one flat workflow.
  const { loaded: featuresLoaded } = useFeatures();
  const groupsLaidOutFor = useRef<boolean | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: only when the switch changes, on the nodes as they are then.
  useEffect(() => {
    if (!featuresLoaded || workflow.isLoading) return;
    const before = groupsLaidOutFor.current;
    groupsLaidOutFor.current = groupsOn;
    if (before === null || before === groupsOn || grouping.groups.size === 0) return;
    const laidOut = nodes.map((node) => ({ ...node, position: { ...node.position } }));
    autoLayoutBranches(laidOut, edges, new Set(), { groups: groupsOn });
    setNodes(laidOut);
    if (!readOnly) setIsDirty(true);
    window.setTimeout(() => void fitWhole({ duration: 300 }), 50);
  }, [groupsOn, featuresLoaded, workflow.isLoading]);
  // Folding (#313) changes only what the canvas shows: saved, but no edit of the code.
  const foldGroups = useCallback(
    (folded: boolean, groups?: string[]) => {
      setNodes((current) => withFolded(current, folded, groups));
      if (!readOnly) setIsDirty(true);
      logActivity(folded ? "group.folded" : "group.unfolded", { groups: groups?.length ?? "all" });
    },
    [setNodes, setIsDirty, readOnly],
  );
  const foldedCount = useMemo(() => foldedGroups(nodes).size, [nodes]);
  // What the import couldn't do as written: findings of their own in the check (#321), not a banner.
  const importNotes = useMemo(
    () => workflow.importWarnings.map((message, index): WorkflowProblem => ({ id: `import:${index}`, level: "warning", message, advisory: true })),
    [workflow.importWarnings],
  );
  const extraProblems = useMemo(
    () => [...canvasView.problems, ...(analysisOn ? analysis.problems : []), ...importNotes],
    [canvasView.problems, analysisOn, analysis.problems, importNotes],
  );
  const check = useWorkflowCheck({
    nodes,
    edges,
    settings: runSettings,
    missingNfCoreComponents,
    analysisProblems: extraProblems,
  });
  // Connections whose ports don't fit; stable while a drag moves nodes.
  const hintsOn = useFeature("connectionHints");
  const hintsKey = useMemo(
    () => JSON.stringify(hintsOn ? connectionHints(nodes, edges) : {}),
    [nodes, edges, hintsOn]
  );
  const edgeHints = useMemo(() => JSON.parse(hintsKey), [hintsKey]);
  const nodeLabels = useMemo(
    () =>
      Object.fromEntries(
        nodes.map((node) => [node.id, String(node.data.label || node.type || node.id)]),
      ),
    [nodes]
  );
  // The group each step is in: the check lists findings by group (#321).
  const nodeGroups = useMemo(
    () => Object.fromEntries(nodes.flatMap((node) => { const group = groupOf(node); return group ? [[node.id, group]] : []; })),
    [nodes],
  );
  // A count on a group clicked: the check opens at that group's findings.
  const [checkFocus, setCheckFocus] = useState<{ group: string; at: number } | null>(null);
  // Stepping into a group shows its steps; stepping out, the view as it was.
  const viewBeforeStepIn = useRef<ReturnType<typeof getViewport> | null>(null);
  const changeStepIn = useCallback(
    (group: string | null) => {
      if (group === stepIn) return;
      if (!stepIn) viewBeforeStepIn.current = getViewport();
      setStepIn(group);
      logActivity(group ? "group.steppedIn" : "group.steppedOut");
      // What can't be seen isn't selected (and so not deleted).
      setNodes((current) =>
        current.some((node) => node.selected && group && groupOf(node) !== group)
          ? current.map((node) => (node.selected && groupOf(node) !== group ? { ...node, selected: false } : node))
          : current,
      );
      if (!group && viewBeforeStepIn.current) {
        const before = viewBeforeStepIn.current;
        viewBeforeStepIn.current = null;
        void setViewport(before, { duration: 300 });
      }
    },
    [stepIn, getViewport, setViewport, setNodes],
  );
  const stepIntoGroup = useCallback(
    (group: string) => {
      changeStepIn(group);
      const ids = nodes.filter((node) => groupOf(node) === group).map((node) => ({ id: node.id }));
      // Once its steps show (they were hidden while folded).
      window.setTimeout(() => void fitNodes(ids, { duration: 300, maxZoom: 1.2 }), 50);
    },
    [changeStepIn, nodes, fitNodes],
  );
  // What the workflow holds besides its flow (the Project panel): its parameters, code outside the
  // flow, its project's files. The nodes the panel holds aren't drawn on the canvas.
  const panels = useNodePanels();
  const project = useMemo(() => projectContents(nodes, edges), [nodes, edges]);
  const [projectExpanded, setProjectExpanded] = useState(false);
  const [projectFocus, setProjectFocus] = useState<ProjectFocus>(null);
  const [projectFlash, setProjectFlash] = useState(false);
  // Opened over the canvas: the whole workflow stays in view, clear of it (as for the run panel).
  useKeepWholeInView(projectExpanded, "[data-project-panel]");
  // biome-ignore lint/correctness/useExhaustiveDependencies: another workflow starts with nothing looked at.
  useEffect(() => {
    setProjectFocus(null);
  }, [workflowId]);
  // A node that was on the canvas and is now held by the panel (a Parameters node given values only):
  // the panel opens and is outlined for a moment, to show where it went.
  const shownBefore = useRef<{ workflowId?: string; ids: Set<string> } | null>(null);
  useEffect(() => {
    const onCanvas = new Set(nodes.filter((node) => !project.offCanvas.has(node.id)).map((node) => node.id));
    const before = shownBefore.current;
    shownBefore.current = { workflowId, ids: onCanvas };
    if (!before || before.workflowId !== workflowId || before.ids.size === 0) return;
    if (![...project.offCanvas].some((id) => before.ids.has(id))) return;
    setProjectExpanded(true);
    setProjectFlash(true);
    const timer = window.setTimeout(() => setProjectFlash(false), 1600);
    return () => window.clearTimeout(timer);
  }, [nodes, project.offCanvas, workflowId]);

  const showNode = useCallback(
    (nodeId: string) => {
      // Held by the Project panel: its settings, and the panel open.
      if (project.offCanvas.has(nodeId)) {
        setProjectExpanded(true);
        panels.open(nodeId);
        return;
      }
      // A step in a folded group: step into it. Stepped into a group, a node outside it: step out.
      const node = nodes.find((entry) => entry.id === nodeId);
      const group = node ? groupOf(node) : null;
      // Stepped into a group it is in, it stays; else into the folded group it is in, the outermost.
      const path = node && group ? [...(groupParentsOf(nodes).get(group) ?? []), group] : [];
      const target = groupsOn ? (stepIn && path.includes(stepIn) ? stepIn : group ? foldShowing(nodes, group) : null) : null;
      changeStepIn(target);
      // Hidden channel code: shown again, to show it.
      const reveal = channelCodeHidden && node !== undefined && isChannelCode(node);
      if (reveal) setChannelCodeHidden(false);
      setNodes((current) =>
        current.map((node) => ({ ...node, selected: node.id === nodeId }))
      );
      const show = () => void fitNodes([{ id: nodeId }], { duration: 300, maxZoom: 1.2 });
      if (target === stepIn && !reveal) show();
      else window.setTimeout(show, 50);
    },
    [nodes, stepIn, groupsOn, channelCodeHidden, setChannelCodeHidden, changeStepIn, setNodes, fitNodes, project.offCanvas, panels]
  );
  // Find a step (#316): the chosen node (or group) outlined for a moment.
  const [findOpen, setFindOpen] = useState(false);
  const [flashId, setFlashId] = useState<string | null>(null);
  const flash = useCallback((id: string) => {
    setFlashId(id);
    window.setTimeout(() => setFlashId((current) => (current === id ? null : current)), 1600);
  }, []);
  const goToFound = useCallback(
    (found: FoundStep) => {
      logActivity("canvas.stepFound", { kind: found.kind });
      if (found.kind === "step") {
        showNode(found.id);
        flash(found.id);
        return;
      }
      // A group: its folded node, or its steps in their frame.
      const folded = groupsOn ? foldShowing(nodes, found.group) : null;
      if (stepIn && stepIn !== found.group) changeStepIn(null);
      const ids = folded
        ? [{ id: foldId(folded) }]
        : (drawnGroupsOf(nodes).get(found.group) ?? []).map((node) => ({ id: node.id }));
      window.setTimeout(() => void fitNodes(ids, { duration: 300, maxZoom: 1.2 }), 50);
      flash(folded ? foldId(folded) : `frame:${found.group}`);
    },
    [nodes, stepIn, groupsOn, changeStepIn, showNode, flash, fitNodes],
  );
  const [showShortcuts, setShowShortcuts] = useState(false);
  // The node whose steps inside are open (a subworkflow or pipeline).
  const [nestedNodeId, setNestedNodeId] = useState<string | null>(null);
  const openNested = useCallback((nodeId: string) => {
    logActivity("nested.opened", { nodeId, depth: 0 });
    setNestedNodeId(nodeId);
  }, []);
  const closeNested = useCallback(() => setNestedNodeId(null), []);
  // "Copy into new workflow" for an nf-core subworkflow: a new workflow with its steps, opened.
  const copySubworkflow = useCallback(
    async (id: string) => {
      try {
        const draft = await buildSubworkflowCopy(id);
        const response = await api.post("/workflows", draft);
        logActivity("workflow.copiedSubworkflow", { subworkflow: id, workflowId: response.data._id, nodes: draft.nodes.length });
        setNestedNodeId(null);
        // The new workflow's page shows it (this page closes).
        navigate(`/workflow/${response.data._id}`, {
          state: { notice: `“${draft.name}” is a new workflow with the subworkflow's steps. The original is unchanged.` },
        });
      } catch (caught) {
        showToast(getApiErrorMessage(caught, "The subworkflow couldn't be copied."), "error");
      }
    },
    [navigate, showToast],
  );
  // The save conflict dialog can be closed to keep looking; saving opens it
  // again, since nothing is saved until a version is picked.
  const [conflictDismissed, setConflictDismissed] = useState(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new conflict opens the dialog again.
  useEffect(() => setConflictDismissed(false), [workflow.conflict]);
  const saveWorkflow = useCallback(() => {
    if (workflow.conflict) setConflictDismissed(false);
    else void workflow.save();
  }, [workflow]);
  // Stepped into a group, Select all selects its steps (not those hidden).
  const selectShown = useMemo(
    () => (stepIn ? (node: Node<NodeData>) => groupOf(node) === stepIn : undefined),
    [stepIn],
  );
  useCanvasShortcuts({
    nodes,
    edges,
    setNodes,
    setEdges,
    setIsDirty,
    enabled: !workflow.isLoading,
    readOnly,
    blockedByRun,
    showToast,
    onSave: saveWorkflow,
    onRun: () => {
      if (isRunning) return;
      if (needsInstall) {
        setInstallNeed({ kind: "run" });
        return;
      }
      if (check.blockedReason) {
        showToast(check.blockedReason, "info");
        return;
      }
      void run.run(runSettings);
    },
    onFitView: () => void fitWhole({ duration: 200 }),
    onShowShortcuts: () => setShowShortcuts(true),
    onFind: canvasView.view === "editor" ? () => setFindOpen(true) : undefined,
    shown: selectShown,
  });
  const deletion = useNodeDeletion({
    readOnly,
    requestCopy,
    canEdit,
    setNodes,
    setEdges,
  });
  const customNodes = useCustomNodeActions({
    nodes,
    edges,
    setNodes,
    setEdges,
    setIsDirty,
    ensureEditable,
    showToast,
    showError,
  });
  // In the demo, the last run is a recorded one shown from History.
  const runTasks = useRunTasks(run.lastRunId, isRunning, nodes);
  // Resume can be switched off in Global Settings → Features.
  const resumeOn = useFeature("resume");
  const resume = useRunResume({
    workflowId,
    enabled: !isDemoMode,
    isRunning,
    mode: runDefaults.defaults.resume,
  });

  // Why the last run failed, and the step it failed in, if the log says
  // (unless failure explanations are switched off).
  const explanationsOn = useFeature("failureExplanations");
  const failure = useMemo(
    () => (explanationsOn && !isRunning && run.output ? explainFailure(run.output) : null),
    [explanationsOn, isRunning, run.output]
  );
  // The step Nextflow names, also for a failure N-WAVE doesn't recognise.
  const failedProcess = failure?.process ?? (!isRunning && run.output ? failedProcessOf(run.output) : undefined);
  const failedNodeId = failedProcess
    ? nodeIdForProcess(
        failedProcess,
        nodes,
        nodes.find((node) => node.type === "pipeline")?.id
      )
    : undefined;
  const failedStepLabel = failedNodeId ? nodeLabels[failedNodeId] : undefined;
  // Zoom to the failing step: the one the log names, else the first that failed.
  const failingNodeId =
    failedNodeId ??
    (isRunning ? undefined : Object.entries(runTasks.nodeRuns).find(([, nodeRun]) => nodeRun.status === "failed")?.[0]);
  const nestedNode = nestedNodeId ? nodes.find((node) => node.id === nestedNodeId) : undefined;
  const nestedEntry = nestedNode ? nestedEntryOf(nestedNode, getProcessNameForNode(nestedNode, nodes)) : null;
  const showFailedStep = failedNodeId ? () => showNode(failedNodeId) : undefined;

  // A course's tasks (CourseRunner, at the app level) watch the page: the canvas,
  // the open panels, the view, the runs and the analysis.
  const runStepStates = useMemo(
    () => Object.fromEntries(Object.entries(runTasks.nodeRuns).map(([id, nodeRun]) => [id, nodeRun.status])),
    [runTasks.nodeRuns],
  );
  useEffect(() => {
    publishCourseStage({
      nodes,
      edges,
      openPanels: panels.openIds,
      editor: canvasView.view === "editor",
      path: location.pathname,
      run: {
        running: isRunning,
        runId: run.lastRunId,
        steps: runStepStates,
        explained: failure !== null,
        panelOpen: !run.panelMinimized,
      },
      analysis: analysis.current ? { problems: analysis.problems.length } : null,
      view: canvasView.view,
      nested: nestedNodeId,
      // The workflow's own choice ("" is this computer; unset, Global Settings' default).
      runProfile: executionSettings.runProfile || null,
    });
  }, [
    nodes,
    edges,
    panels.openIds,
    canvasView.view,
    location.pathname,
    isRunning,
    run.lastRunId,
    runStepStates,
    failure,
    run.panelMinimized,
    analysis.current,
    analysis.problems.length,
    nestedNodeId,
    executionSettings.runProfile,
  ]);
  useEffect(() => () => publishCourseStage(null), []);

  // Values of the imported project's config, for runs: into a Parameters node (a new one off the canvas if there is none).
  const takeIntoRuns = useCallback(
    (values: RunValue[], from: string): string | null => {
      if (!canEdit() || values.length === 0) return null;
      // The workflow's nodes (all of them, in folded groups too), not the ones the canvas draws.
      const result = withRunValues(nodes, values, () => ({
        id: `node-${Date.now()}`,
        type: "parameters",
        position: findFreePosition(screenToFlowPosition({ x: window.innerWidth / 2, y: window.innerHeight / 3 }), getNodes()),
        data: { label: "Parameters", icon: "Settings2", parameters: [], outputs: [] },
      }));
      if (result.added + result.changed === 0) return `The Parameters node has these values of ${from} already.`;
      setNodes(result.nodes);
      setIsDirty(true);
      logActivity("canvas.projectUsedInRuns", { added: result.added, changed: result.changed });
      const parts = [result.added > 0 && `${result.added} added`, result.changed > 0 && `${result.changed} changed`].filter(Boolean);
      return `Parameters of ${from} in the Parameters node, for runs: ${parts.join(", ")}.`;
    },
    [canEdit, nodes, getNodes, screenToFlowPosition, setNodes, setIsDirty],
  );

  const handleProcessSelect = useCallback(
    (process: NextflowProcess) => {
      if (blockedByRun()) return;
      if (readOnly) {
        void requestCopy();
        return;
      }
      const desired = screenToFlowPosition({
        x: window.innerWidth / 2 - 150, // Adjust for panel width
        y: window.innerHeight / 3,
      });
      const newNode: Node<NodeData> = {
        id: `node-${Date.now()}`,
        type: process.type,
        // Next to what's on the canvas, never on top of another node.
        position: findFreePosition(desired, getNodes()),
        data: {
          label: process.label,
          icon: process.icon,
          ...process.initialData,
        },
      };
      // Stepped into a group: a new step is one of its steps.
      if (stepIn && isGroupable(newNode)) newNode.data = { ...newNode.data, group: stepIn };
      setNodes((current) => current.concat(newNode));
      setIsDirty(true);
      // It goes where there is room, which can be off screen (right of
      // everything): the canvas then fits the whole workflow, the new node
      // with what it is to be connected to, never zooming in. In view means
      // whole, with the size it is drawn at: a Branch is wider than a step,
      // and its exits on the right side are what the user connects next.
      window.setTimeout(() => {
        const drawn = getNodes().find((node) => node.id === newNode.id)?.measured;
        const size = { width: drawn?.width ?? 220, height: drawn?.height ?? 140 };
        // Room for the handles, which stick out of the node's edge.
        const margin = 16 / getZoom();
        const topLeft = screenToFlowPosition({ x: 0, y: 0 });
        const bottomRight = screenToFlowPosition({ x: window.innerWidth, y: window.innerHeight });
        const { x, y } = newNode.position;
        const inView =
          x - margin >= topLeft.x &&
          y - margin >= topLeft.y &&
          x + size.width + margin <= bottomRight.x &&
          y + size.height + margin <= bottomRight.y;
        if (!inView) void fitWhole({ maxZoom: getZoom(), duration: 300 });
      }, 50);
    },
    [
      blockedByRun,
      readOnly,
      requestCopy,
      screenToFlowPosition,
      fitWhole,
      getZoom,
      getNodes,
      setNodes,
      setIsDirty,
      stepIn,
    ]
  );

  const handleUpdateNodeData: SaveNodeData = useCallback(
    async (nodeId, data, options) => {
      const current = nodes.find((node) => node.id === nodeId);
      const isNoop =
        current &&
        Object.entries(data).every(([key, value]) => current.data[key] === value);
      if (isNoop) return;
      // What a panel works out by itself isn't an edit: an example stays as it is
      // (no copy offered), and a running workflow isn't changed.
      if (options?.derived) {
        if (!readOnly && !isRunning) updateNodeData(nodeId, data);
        return;
      }
      if (!(await ensureEditable())) return;
      updateNodeData(nodeId, data);
    },
    [nodes, ensureEditable, updateNodeData, readOnly, isRunning]
  );

  const handleWorkflowNameChange = useCallback(
    (name: string) => {
      if (canEdit()) rename(name);
    },
    [canEdit, rename]
  );

  const handleExecutionSettingsChange = useCallback(
    (settings: ExecutionSettings) => {
      if (canEdit()) changeExecutionSettings(settings);
    },
    [canEdit, changeExecutionSettings]
  );

  const workflowSource: WorkflowSource = {
    nodes,
    edges,
    workflowName: workflow.workflowName,
    settings: runSettings,
    rawSource: workflow.rawSource,
    sourceFormat: workflow.sourceFormat,
    workflowId,
  };

  // The analysis's graphs, while it is of the workflow's steps as they are.
  const analysedStructure =
    analysis.structureCurrent && analysis.analysis?.bioflow.status === "done"
      ? analysis.analysis.bioflow.result
      : null;
  const checkOwnConfig = useCallback(() => usesOwnConfig({ workflowId, sourceFormat: workflow.sourceFormat }), [workflowId, workflow.sourceFormat]);
  const { exports, isExporting } = useWorkflowExports(workflowSource, analysedStructure, showToast);

  // Interaction flags on the nodes the canvas shows: the node of the panel
  // under the pointer is highlighted, and a run stops editing. Nodes of a
  // read-only workflow stay draggable: dropping one opens an editable copy.
  // The editor draws a frame around each group's steps.
  // The model of the run shown on the canvas, for the prediction in Execution Settings.
  const runModel = useRunModel(isRunning ? null : run.lastRunId, nodes, edges);
  // The chain of steps that set a run's runtime, highlighted from the Performance tab.
  const [criticalChain, setChainState] = useState<string[]>([]);
  const setCriticalChain = useCallback((ids: string[] | null) => setChainState(ids ?? []), []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: another run, or a new one, clears it.
  useEffect(() => setChainState([]), [run.lastRunId]);
  // A selected step's path (#317): the rest dimmed; not during a run, whose colors come first.
  const pathOn = useFeature("stepPath");
  const path = useMemo(() => {
    if (isRunning || canvasView.view !== "editor") return null;
    // Something looked at in the Project panel: the nodes that use it, the rest dimmed.
    const users = (projectFocus?.users ?? []).filter((id) => !project.offCanvas.has(id));
    if (users.length > 0) return { nodes: new Set(users), edges: new Set<string>() };
    return pathOn ? stepPath(canvasView.nodes, canvasView.edges) : null;
  }, [pathOn, isRunning, canvasView.view, canvasView.nodes, canvasView.edges, projectFocus, project.offCanvas]);
  const canvasEdges = useMemo(
    () => (path ? canvasView.edges.map((edge) => dimEdgeOffPath(edge, path)) : canvasView.edges),
    [path, canvasView.edges],
  );
  const canvasNodes = useMemo(
    () =>
      canvasView.nodes
        .map((shown) => (project.offCanvas.has(shown.id) ? { ...shown, hidden: true } : dimOffPath(shown, path)))
        .map((node) =>
        node.id === flashId && (node.type === "groupFrame" || node.type === "groupFold")
          ? { ...node, className: [node.className, "find-flash"].filter(Boolean).join(" "), ...(node.type === "groupFold" ? { draggable: !isRunning } : {}) }
          : node.type === "groupFrame"
          ? node
          : node.type === "groupFold"
            ? { ...node, draggable: !isRunning }
            : node.className?.includes(CONTEXT_CLASS)
              ? // Stepped into a group: the nodes outside it that it connects to, faded.
                { ...node, selectable: false, draggable: false, deletable: false, connectable: !isRunning }
              : {
                  ...node,
                  data: { ...node.data, isHighlight: node.id === panels.highlightedId },
                  className:
                    [
                      node.className,
                      node.id === flashId && "find-flash",
                      criticalChain.includes(node.id) && "critical-chain",
                    ]
                      .filter(Boolean)
                      .join(" ") || undefined,
                  selectable: true,
                  draggable: !isRunning,
                  connectable: !isRunning,
                  deletable: !isRunning,
                },
      ),
    [canvasView.nodes, panels.highlightedId, isRunning, criticalChain, flashId, path, project.offCanvas]
  );
  // Each group's color (#318) in the graph views, by its subworkflow's name.
  const groupColorsByName = useMemo(
    () => new Map([...groupColorsOf(grouping.groups)].map(([group, color]) => [group, groupColor(color)])),
    [grouping.groups],
  );
  const groupActions = useMemo(
    () => ({
      rename: grouping.startRename,
      ungroup: (group: string) => void grouping.ungroup(group),
      fold: (group: string, folded: boolean) => foldGroups(folded, [group]),
      stepIn: stepIntoGroup,
      showProblems: (group: string) => setCheckFocus({ group, at: Date.now() }),
      editable: !isRunning,
    }),
    [grouping.startRename, grouping.ungroup, foldGroups, stepIntoGroup, isRunning],
  );
  // The graph views draw BioFlow-Insight's analysis, which needs an installation's server.
  const graphsUnavailable: GraphUnavailable | null = isDemoMode
    ? {
        reason:
          "It is drawn from BioFlow-Insight's analysis of the workflow's code, which runs on the server of an installation. The browser demo has none.",
        demo: true,
      }
    : !analysisOn
      ? { reason: "The analysis is switched off in Global Settings → Features.", demo: false }
      : null;

  if (workflow.loadError) {
    return (
      <ErrorFallback
        fullPage
        title={workflow.loadError.title}
        description={workflow.loadError.detail}
        onRetry={workflow.retryLoad}
      />
    );
  }

  // A double-click, or Enter on the step that has the focus: its panel (a folded group: its steps).
  const openNode = (node: Node) => {
    if (node.type === "groupFrame" || node.className?.includes(CONTEXT_CLASS)) return;
    if (node.type === "groupFold") {
      stepIntoGroup((node.data as { group: string }).group);
      return;
    }
    panels.open(node.id);
    const component = (node.data as NodeData).nwaveNfCoreModuleId;
    if (
      typeof component === "string" &&
      missingNfCoreComponents.includes(component) &&
      askedForStep.current !== workflowId
    ) {
      askedForStep.current = workflowId;
      setInstallNeed({ kind: "step", label: nodeLabels[node.id] ?? component, component });
    }
  };

  return (
    <RunTasksContext.Provider value={runTasks}>
      <NestedViewContext.Provider value={openNested}>
      <CopySubworkflowContext.Provider value={copySubworkflow}>
      <NodeConditionsContext.Provider value={stepConditions}>
      <GroupActionsContext.Provider value={groupActions}>
      <ShowChannelCodeContext.Provider value={showNode}>
    <NodeProblemsContext.Provider value={check.nodeProblems}>
      <ConnectionHintsContext.Provider value={edgeHints}>
      <main className="flex flex-col h-screen w-screen bg-canvas-background text-text">
        <h1 className="sr-only">{workflowName}</h1>
        {/* Nodes are added in the editor; the graph views are read-only. */}
        {canvasView.view === "editor" && (
          <Header
            onProcessSelect={handleProcessSelect}
            onCustomNodeSaved={customNodes.applyDefinition}
            onCustomNodeDeleteRequested={customNodes.requestDelete}
          />
        )}
        <div className="grow relative min-h-0">
          {workflow.isLoading && (
            <div className="absolute inset-0 bg-background/80 flex items-center justify-center z-50">
              <div className="text-text-light text-xl flex items-center gap-2">
                <Loader className="animate-spin text-nextflow-green" />
                <span className="text-nextflow-green">Loading Workflow...</span>
              </div>
            </div>
          )}
          <ErrorBoundary
            title="The canvas ran into a problem"
            description="Your last saved version of this workflow is safe. Try again to re-render the canvas, or reload the page."
          >
            {canvasView.view !== "editor" ? (
              <GraphView
                kind={canvasView.view}
                analysis={analysis}
                unavailable={graphsUnavailable}
                onBack={() => canvasView.setView("editor")}
                groupColors={groupColorsByName}
                onShowInEditor={(nodeId) => {
                  canvasView.setView("editor");
                  window.setTimeout(() => showNode(nodeId), 0);
                }}
              />
            ) : (
            <Canvas
              nodes={canvasNodes}
              edges={canvasEdges}
              onNodesChange={guards.handleNodesChange}
              onEdgesChange={guards.handleEdgesChange}
              onConnect={guards.handleConnect}
              onNodeDragStart={deletion.onNodeDragStart}
              onNodeDrag={deletion.onNodeDrag}
              onNodeDragStop={deletion.onNodeDragStop}
              onNodeDoubleClick={(_, node) => openNode(node)}
              onNodeOpen={openNode}
              isValidConnection={isValidConnection}
              onConnectStart={onConnectStart}
              onConnectEnd={onConnectEnd}
              history={history}
              onShowShortcuts={() => setShowShortcuts(true)}
              onZoomToFailed={failingNodeId ? () => showNode(failingNodeId) : undefined}
            />
            )}
          </ErrorBoundary>
          {canvasView.view === "editor" && (
            // Top left: the canvas's bar, and under it the Project panel.
            <div className="pointer-events-none absolute left-3 top-3 z-[9] flex max-w-[calc(100%-1.5rem)] flex-col items-start gap-2">
              <GroupBar
                find={<FindStep nodes={nodes} groups={groupsOn} open={findOpen} onOpenChange={setFindOpen} onChoose={goToFound} />}
                workflowName={workflowName}
                stepIn={stepIn}
                steps={stepIn ? (grouping.groups.get(stepIn)?.length ?? 0) : 0}
                groups={groupsOn ? grouping.groups.size : 0}
                folded={foldedCount}
                onFoldAll={(folded) => {
                  foldGroups(folded);
                  // The workflow takes another size: fit it.
                  window.setTimeout(() => void fitWhole({ duration: 300 }), 50);
                }}
                onStepOut={() => changeStepIn(null)}
                channelCode={
                  channelCodeToggleOn && hasChannelCode
                    ? {
                        hidden: channelCodeHidden,
                        onToggle: () => {
                          setChannelCodeHidden(!channelCodeHidden);
                          logActivity(channelCodeHidden ? "canvas.channelCodeShown" : "canvas.channelCodeHidden");
                        },
                      }
                    : undefined
                }
                view={
                  metroOn
                    ? {
                        mode: metroMode,
                        onChange: (mode) => {
                          setMetroMode(mode);
                          logActivity("canvas.viewChosen", { mode });
                        },
                      }
                    : undefined
                }
              />
              <ProjectPanel
                workflowId={workflowId}
                nodes={nodes}
                contents={project}
                labels={nodeLabels}
                expanded={projectExpanded}
                onExpandedChange={(expanded) => {
                  setProjectExpanded(expanded);
                  if (!expanded) setProjectFocus(null);
                  logActivity(expanded ? "canvas.projectOpened" : "canvas.projectFolded");
                }}
                flash={projectFlash}
                focus={projectFocus}
                onFocus={(focus) => {
                  setProjectFocus(focus);
                  if (focus) logActivity("canvas.projectLookedAt", { kind: focus.kind });
                }}
                onOpenNode={(id) => panels.open(id)}
                onShowNode={showNode}
                editable={!readOnly && !isRunning}
                workflowConfig={() => nextflowConfigFor(workflowSource)}
                checkOwnConfig={checkOwnConfig}
                carried={executionSettings.project}
                onUseInRuns={takeIntoRuns}
              />
            </div>
          )}
          {canvasView.view === "editor" && groupsOn && grouping.selection.length > 0 && !isRunning && (
            <div
              role="toolbar"
              aria-label="Selected steps"
              data-canvas-overlay
              // Under verbose mode's marker, which is at the top while it records.
              className="absolute left-1/2 top-3 z-[9] flex -translate-x-1/2 [body:has([data-recording-marker])_&]:top-12 items-center gap-2 rounded-md border border-panel-border bg-panel-background px-3 py-1.5 text-sm text-text shadow-sm"
            >
              {grouping.selection.length} {grouping.selection.length === 1 ? "step" : "steps"} selected
              <button
                type="button"
                onClick={() => grouping.startGrouping(grouping.selection.map((node) => node.id), "selection")}
                className="rounded-sm border border-panel-border px-2 py-0.5 hover:bg-accent"
              >
                Group into subworkflow…
              </button>
            </div>
          )}
          {grouping.dialog && (
            <GroupDialog
              isOpen
              mode={grouping.dialog.mode}
              initialName={grouping.dialog.initialName}
              initialColor={grouping.dialog.initialColor}
              steps={grouping.dialogSteps}
              problemFor={grouping.problemFor}
              onConfirm={(name, color) => void grouping.confirm(name, color)}
              onUngroup={
                grouping.dialog.group
                  ? () => {
                      const group = grouping.dialog?.group;
                      grouping.closeDialog();
                      if (group) void grouping.ungroup(group);
                    }
                  : undefined
              }
              onClose={grouping.closeDialog}
            />
          )}
          {nestedNode && nestedEntry && (
            <NestedView
              title={String(nestedNode.data.label || nestedNode.type)}
              entry={nestedEntry}
              workflowName={workflowName}
              tasks={runTasks.nodeRuns[nestedNode.id]?.tasks ?? []}
              isRunning={isRunning}
              onClose={closeNested}
            />
          )}
          {analysisOn && analysisOpen && (
            <AnalysisPanel
              state={analysis}
              nodes={nodes}
              workflowName={workflowName}
              nodeLabels={nodeLabels}
              onShowNode={(nodeId) => {
                setAnalysisOpen(false);
                showNode(nodeId);
              }}
              onGroup={
                isRunning || !groupsOn
                  ? undefined
                  : (ids) => {
                      setAnalysisOpen(false);
                      grouping.startGrouping(ids, "suggestion");
                    }
              }
              onOpenView={(kind) => {
                setAnalysisOpen(false);
                canvasView.setView(kind);
              }}
              onClose={() => setAnalysisOpen(false)}
            />
          )}
          <CanvasNotices isRunning={isRunning} />
          <InstallComponentsDialog need={installNeed} install={nfCoreInstall} onClose={closeInstallDialog} />
          <DeleteDropZone
            isDragging={deletion.isDragging}
            isHovering={deletion.isHoveringDropZone}
          />
          <ErrorBoundary
            title="A properties panel ran into a problem"
            description="Your workflow on the canvas is unaffected. Try again, or reload the page."
            className="absolute bottom-4 right-4 z-50 text-text"
          >
            <NodePanels
              nodes={nodes}
              panels={panels}
              locked={isRunning}
              onNodeDataChange={handleUpdateNodeData}
              onDeleteNode={deletion.requestDelete}
              onConvertToCustom={customNodes.convert}
              onEditCustomNode={customNodes.edit}
            />
          </ErrorBoundary>
        </div>

        <BottomBar
          workflowName={workflow.workflowName}
          onWorkflowNameChange={handleWorkflowNameChange}
          onSave={saveWorkflow}
          exports={exports}
          isExporting={isExporting}
          onRun={() => {
            // Missing components keep Run clickable: it offers to install them.
            if (needsInstall) setInstallNeed({ kind: "run" });
            else void run.run(runSettings, { resume: resume.resume });
          }}
          isSaved={workflow.isSaved}
          isSaving={workflow.isSaving}
          isRunning={isRunning}
          runBlockedReason={needsInstall && !demoUnavailable ? null : (check.blockedReason ?? demoUnavailable)}
          viewControl={
            <CanvasViewSwitch
              view={canvasView.view}
              onChange={canvasView.setView}
              graphsUnavailable={graphsUnavailable ? (graphsUnavailable.demo ? NEEDS_INSTALL : graphsUnavailable.reason) : null}
            />
          }
          analysisControl={
            analysisOn ? (
              <AnalyseButton
                running={analysis.running}
                current={analysis.current}
                onAnalyse={() => {
                  setAnalysisOpen(true);
                  if (!analysis.current && !analysis.running) void analysis.analyse();
                }}
              />
            ) : undefined
          }
          checkControl={
            check.mode === "off" && check.problems.length === 0 && !needsInstall && nfCoreInstall.failures.length === 0 ? undefined : (
              <WorkflowCheckButton
                problems={check.problems}
                nodeLabels={nodeLabels}
                onShowNode={showNode}
                onRecheck={() => void check.recheck()}
                isChecking={check.isChecking}
                blocking={check.mode === "block"}
                nodeGroups={nodeGroups}
                focusGroup={checkFocus}
                notice={
                  needsInstall || nfCoreInstall.failures.length > 0
                    ? {
                        content: <MissingNfCoreNotice install={nfCoreInstall} />,
                        label: nfCoreInstall.installing
                          ? "Installing nf-core components"
                          : `${missingNfCoreComponents.length} nf-core component${missingNfCoreComponents.length === 1 ? "" : "s"} to install`,
                      }
                    : null
                }
              />
            )
          }
          isLoading={workflow.isLoading}
          executionSettings={executionSettings}
          runSettings={runSettings}
          onExecutionSettingsChange={handleExecutionSettingsChange}
          onShowRuns={run.openPanel}
          resume={
            resumeOn
              ? {
                  available: resume.available && !demoUnavailable,
                  unavailableReason: demoUnavailable,
                  on: resume.resume,
                  onChange: resume.setResume,
                }
              : undefined
          }
          settingsExtra={
            <>
              <SettingsPrediction
                state={runModel}
                cpus={runSettings.resources?.maxCpus ?? 0}
                memory={memoryBytes(runSettings.resources?.maxMemory ?? "")}
              />
              {resumeOn ? (
              <NeedsInstall>
                <RunCacheSettings
                  cache={resume.cache}
                  onClear={() => void resume.clear()}
                  isClearing={resume.isClearing}
                  isRunning={isRunning}
                  error={resume.error}
                />
              </NeedsInstall>
              ) : null}
            </>
          }
        />
        <CopyPromptDialog
          isOpen={workflow.isCopyPromptOpen}
          workflowName={workflowName}
          onCopy={() => void workflow.confirmCopy()}
          onJustLook={workflow.declineCopy}
        />
        <SaveConflictDialog
          isOpen={workflow.conflict !== null && !conflictDismissed}
          workflowName={workflowName}
          onReload={workflow.reloadSaved}
          onSaveAsCopy={() => void workflow.saveAsCopy()}
          onOverwrite={() => void workflow.overwriteSaved()}
          onClose={() => setConflictDismissed(true)}
        />
        <ShortcutsDialog
          isOpen={showShortcuts}
          onClose={() => setShowShortcuts(false)}
        />
        {deletion.nodeToDelete && (
          <ConfirmDialog
            isOpen
            title="Delete Node"
            message={`Are you sure you want to delete the "${
              deletion.nodeToDelete.data.label || deletion.nodeToDelete.id
            }" node?`}
            onConfirm={deletion.confirmDelete}
            onClose={deletion.cancelDelete}
          />
        )}
        {customNodes.deleteCandidate && (
          <ConfirmDialog
            isOpen
            title="Delete Custom Node"
            message={
              customNodes.deleteError ||
              `Delete "${customNodes.deleteCandidate.label}" from N-WAVE? This removes the node from the node library and purges all placed instances from saved workflows.`
            }
            confirmText="Delete"
            onConfirm={customNodes.confirmDelete}
            onClose={customNodes.cancelDelete}
          />
        )}
        <CustomNodeModal
          isOpen={customNodes.editing !== null}
          node={customNodes.editing}
          onClose={customNodes.closeEditor}
          onSaved={(savedNode) => {
            customNodes.applyDefinition(savedNode);
            refreshCustomNodes().catch(() => 0);
          }}
        />
        {toast && (
          <Toast message={toast.message} type={toast.type} onClose={closeToast} />
        )}
        {run.error && (
          <WorkflowExecutionErrorNotification
            isVisible
            onClose={run.dismissError}
            onRetry={() => {
              run.dismissError();
              void run.run(runSettings);
            }}
            onResume={
              resume.available
                ? () => {
                    run.dismissError();
                    void run.run(runSettings, { resume: true });
                  }
                : undefined
            }
            onShowLog={run.showLog}
            error={run.error}
            explanation={failure}
            stepLabel={failedStepLabel}
            onShowStep={showFailedStep}
            onShowEvidence={run.showLogLine}
            panelOpen={!run.panelMinimized}
          />
        )}
        <ExecutionStatusPanel
          status={run.executionStatus.status}
          nodes={canvasNodes}
          onCancel={run.executionStatus.cancelExecution}
          canCancel={run.canCancel}
          // Always there: minimized, it is the Runs bar.
          isVisible
          runId={run.lastRunId}
          onShowRun={run.showRun}
          edges={edges}
          onShowChain={setCriticalChain}
          shownChain={criticalChain.length > 0}
          output={run.output}
          workflowId={workflowId}
          tab={run.panelTab}
          onTabChange={run.setPanelTab}
          minimized={run.panelMinimized}
          onMinimizedChange={run.setPanelMinimized}
          failure={failure}
          failedStepLabel={failedStepLabel}
          onShowFailedStep={showFailedStep}
          logHighlight={run.logHighlight}
          onShowLogLine={run.showLogLine}
          stages={
            run.lastRunId || isRunning
              ? runStages({
                  nodes,
                  edges,
                  nodeRuns: runTasks.nodeRuns,
                  consoleProcesses: run.executionStatus.status.totalProcesses,
                })
              : []
          }
          // In the order their first task started.
          steps={Object.entries(runTasks.nodeRuns).map(([id, nodeRun]) => ({
            id,
            label: nodes.find((node) => node.id === id)?.data.label || id,
            status: nodeRun.status,
            done: nodeRun.done,
            total: nodeRun.total,
            cached: nodeRun.cached,
            ignored: nodeRun.ignored,
            running: nodeRun.running,
            substeps: nodeRun.processes?.map((process) => ({
              id: process.process,
              label: process.label,
              status: process.status,
              done: process.done,
              total: process.total,
              cached: process.cached,
              ignored: process.ignored,
              running: process.running,
            })),
          }))}
        />
      </main>
      </ConnectionHintsContext.Provider>
      </NodeProblemsContext.Provider>
      </ShowChannelCodeContext.Provider>
      </GroupActionsContext.Provider>
    </NodeConditionsContext.Provider>
      </CopySubworkflowContext.Provider>
      </NestedViewContext.Provider>
    </RunTasksContext.Provider>
  );
};

/**
 * A page per workflow: opening another one (the next course, a copied
 * subworkflow) starts afresh, without the last one's run, log or panels.
 */
const WorkflowPage: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  return (
    <ReactFlowProvider key={id}>
      <WorkflowProvider>
        <WorkflowPageContent />
      </WorkflowProvider>
    </ReactFlowProvider>
  );
};

export default WorkflowPage;
