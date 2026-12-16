import type React from "react";
import { useState, useEffect, useId, useRef } from "react";
import { Link, useNavigate } from "react-router";
import {
  Home,
  Save,
  Check,
  Download,
  Loader,
  Play,
  Settings,
  Container,
  Hourglass,
} from "lucide-react";
import { ConfirmDialog } from "../common";
import ExportDialog, { type ExportActions } from "./ExportDialog";
import { useBarPlacement } from "./useBarPlacement";
import ExecutionSettingsComponent from "../common/workflow/ExecutionSettings";
import type { ExecutionSettings } from "../../types/execution";
import { readStoredExecutionSettings, storeExecutionSettings } from "../../pages/workflow/executionSettings";
import {
  nameForEditing,
  nameFromEditing,
  UNTITLED_WORKFLOW,
} from "../../utils/workflowName";

interface BottomBarProps {
  workflowName: string;
  onWorkflowNameChange: (newName: string) => void;
  onSave: () => void;
  /** What the Export dialog offers. */
  exports: ExportActions;
  isExporting?: boolean;
  onRun?: (settings: ExecutionSettings) => void;
  isSaved: boolean;
  isSaving: boolean;
  isRunning?: boolean;
  /** Why the workflow can't run yet (from the workflow check), or null. */
  runBlockedReason?: string | null;
  /** The workflow check, shown before the Run button. */
  checkControl?: React.ReactNode;
  /** Analyse (the workflow's code and structure), shown before the check. */
  analysisControl?: React.ReactNode;
  /** The canvas view (Editor, Specification graph, Process dependency graph), shown before Analyse. */
  viewControl?: React.ReactNode;
  isLoading?: boolean; // Whether the workflow is being loaded
  executionSettings: ExecutionSettings;
  /** What runs use: the workflow's settings with the Settings page's defaults filled in. */
  runSettings?: ExecutionSettings;
  onExecutionSettingsChange: (settings: ExecutionSettings) => void;
  /** Open the run panel: the running workflow's steps and log. */
  onShowRuns?: () => void;
  /**
   * The Resume switch on the Run button, a setting of the next run: with a
   * cache from earlier runs, the run reuses the steps that haven't changed.
   * Off (greyed) while there is no cache.
   */
  resume?: {
    available: boolean;
    /** Why it can't be used at all (the demo), instead of "nothing to reuse yet". */
    unavailableReason?: string | null;
    on: boolean;
    onChange: (on: boolean) => void;
  };
  /** More sections at the end of the execution settings (the run cache). */
  settingsExtra?: React.ReactNode;
}

const BottomBar: React.FC<BottomBarProps> = ({
  workflowName,
  onWorkflowNameChange,
  onSave,
  exports,
  isExporting = false,
  onRun,
  isSaved,
  isSaving,
  isRunning = false,
  runBlockedReason = null,
  checkControl,
  analysisControl,
  viewControl,
  isLoading = false,
  executionSettings,
  runSettings = executionSettings,
  onExecutionSettingsChange,
  onShowRuns,
  resume,
  settingsExtra,
}) => {
  const [isEditingName, setIsEditingName] = useState(false);
  const [tempName, setTempName] = useState(workflowName);
  const [showExecutionSettings, setShowExecutionSettings] = useState(false);
  const [settingsChanged, setSettingsChanged] = useState(false);
  const [settingsSaved, setSettingsSaved] = useState(true);
  const [showConfirmDialog, setShowConfirmDialog] = useState(false);
  // Home while a run goes: ask first (the run goes on without the page).
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const navigate = useNavigate();
  const modalRef = useRef<HTMLDivElement>(null);
  const settingsTitleId = useId();
  const barRef = useRef<HTMLDivElement>(null);
  const placement = useBarPlacement(barRef);
  const nameInputRef = useRef<HTMLInputElement>(null);

  // Focus the name field when it switches into edit mode.
  useEffect(() => {
    if (isEditingName) nameInputRef.current?.focus();
  }, [isEditingName]);

  // Without settings from the workflow, use those kept in browser storage.
  useEffect(() => {
    if (executionSettings && Object.keys(executionSettings).length > 0) return;
    const stored = readStoredExecutionSettings();
    if (stored) {
      onExecutionSettingsChange(stored);
      setSettingsSaved(true);
    }
  }, [onExecutionSettingsChange, executionSettings]);

  // Handle click outside to close modal
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      // A dialog opened from the settings (e.g. "make an editable copy")
      // is on top of them; clicks there aren't clicks outside.
      const inOtherDialog = (event.target as Element | null)?.closest?.("dialog");
      if (
        modalRef.current &&
        !modalRef.current.contains(event.target as Node) &&
        !inOtherDialog
      ) {
        if (settingsChanged && !settingsSaved) {
          // Show confirmation dialog for unsaved changes
          setShowConfirmDialog(true);
          return;
        }
        setShowExecutionSettings(false);
      }
    };

    if (showExecutionSettings) {
      document.addEventListener("mousedown", handleClickOutside);
      return () =>
        document.removeEventListener("mousedown", handleClickOutside);
    }
  }, [showExecutionSettings, settingsChanged, settingsSaved]);

  // Escape closes the settings as a click outside does: it asks first when
  // there are unsaved changes. Not while a dialog on top of them (such as
  // that question) is open: Escape is that dialog's.
  useEffect(() => {
    if (!showExecutionSettings || showConfirmDialog) return;
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      const inOtherDialog = (event.target as Element | null)?.closest?.("dialog");
      if (inOtherDialog) return;
      if (settingsChanged && !settingsSaved) {
        setShowConfirmDialog(true);
        return;
      }
      setShowExecutionSettings(false);
    };
    document.addEventListener("keydown", handleEscape);
    return () => document.removeEventListener("keydown", handleEscape);
  }, [showExecutionSettings, showConfirmDialog, settingsChanged, settingsSaved]);

  // Opened, the focus goes into the settings, so Tab moves through them and
  // not through the canvas behind.
  useEffect(() => {
    const modal = modalRef.current;
    if (showExecutionSettings && modal && !modal.contains(document.activeElement)) modal.focus();
  }, [showExecutionSettings]);

  const handleNameDoubleClick = () => {
    setTempName(nameForEditing(workflowName));
    setIsEditingName(true);
  };

  const handleNameChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setTempName(e.target.value);
  };

  const handleNameSubmit = () => {
    const name = nameFromEditing(tempName);
    if (name !== workflowName) {
      onWorkflowNameChange(name);
    }
    setIsEditingName(false);
  };

  const handleNameKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      handleNameSubmit();
      onSave();
    } else if (e.key === "Escape") {
      setIsEditingName(false); // Revert changes
    }
  };

  const handleNameBlur = () => {
    handleNameSubmit();
  };

  const handleRun = () => {
    if (onRun) {
      onRun(executionSettings);
    }
  };

  const handleSettingsChange = (newSettings: Partial<ExecutionSettings>) => {
    const next = { ...executionSettings, ...newSettings };
    onExecutionSettingsChange(next);
    setSettingsChanged(true);
    setSettingsSaved(false);
    // Kept in browser storage straight away, for other workflows and tabs.
    storeExecutionSettings(next);
  };

  const handleSaveSettings = () => {
    storeExecutionSettings(executionSettings);
    setSettingsSaved(true);
    setSettingsChanged(false);
  };

  const handleRunAndClose = () => {
    if (onRun) {
      // Auto-save settings before running
      if (settingsChanged || !settingsSaved) {
        handleSaveSettings();
      }
      onRun(executionSettings);
      setShowExecutionSettings(false);
    }
  };

  return (
    <>
      {/* Execution Settings Modal */}
      {showExecutionSettings && (
        // Above the run panel (z-50), which stays open beside the canvas.
        <div className="fixed inset-0 bg-overlay flex items-center justify-center z-[60]">
          <div
            ref={modalRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby={settingsTitleId}
            tabIndex={-1}
            className="outline-none bg-panel-background rounded-lg shadow-2xl w-full max-w-4xl mx-4 max-h-[85vh] overflow-hidden border border-panel-border flex flex-col"
          >
            {/* Header */}
            <div className="flex justify-between items-center p-6 border-b border-panel-border bg-panel-background">
              <h2 id={settingsTitleId} className="text-xl font-semibold text-text">
                Execution Settings
              </h2>
              <div className="flex items-center gap-3">
                {/* Save Settings Button */}
                <button
                  type="button"
                  onClick={handleSaveSettings}
                  disabled={settingsSaved}
                  className={`flex items-center gap-2 px-3 py-1.5 rounded-md transition-colors text-sm ${
                    settingsSaved
                      ? "text-nextflow-green border border-nextflow-green/30 bg-nextflow-green/10"
                      : "text-text-light border border-panel-border hover:bg-accent"
                  } disabled:opacity-50`}
                >
                  {settingsSaved ? (
                    <>
                      <Check className="w-3 h-3" />
                      Saved
                    </>
                  ) : (
                    <>
                      <Save className="w-3 h-3" />
                      Save
                    </>
                  )}
                </button>

                {/* Close Button */}
                <button
                  type="button"
                  onClick={() => {
                    if (settingsChanged && !settingsSaved) {
                      setShowConfirmDialog(true);
                      return;
                    }
                    setShowExecutionSettings(false);
                  }}
                  aria-label="Close Execution Settings"
                  className="text-text-light hover:text-text transition-colors p-1 hover:bg-accent rounded-sm"
                >
                  ✕
                </button>
              </div>
            </div>

            {/* Content */}
            <div className="flex-1 overflow-y-auto p-6">
              <ExecutionSettingsComponent
                settings={executionSettings}
                onSettingsChange={handleSettingsChange}
              />
              {settingsExtra}
            </div>

            {/* Footer */}
            <div className="border-t border-panel-border bg-background p-4">
              <div className="flex justify-between items-center">
                <div className="text-sm text-text-light">
                  <div>
                    <span className="font-medium text-text">
                      {runSettings.runProfile
                        ? `Profile ${runSettings.runProfile}`
                        : `${runSettings.container?.enabled ? "Docker" : "Local"} execution`}
                    </span>
                    {runSettings.container?.enabled && (
                      <span className="ml-2">
                        {runSettings.container?.defaultImage}
                      </span>
                    )}
                    <span className="ml-2">
                      • {runSettings.resources?.maxCpus || 1} CPU cores,{" "}
                      {runSettings.resources?.maxMemory || "2.GB"}
                    </span>
                    <span className="ml-2">
                      •{" "}
                      {runSettings.resources?.maxTime
                        ? `${runSettings.resources.maxTime} timeout`
                        : "server default timeout"}
                    </span>
                  </div>
                  <div className="mt-1">
                    <span>
                      Output: {executionSettings.output?.directory || "results"}
                    </span>
                  </div>
                </div>

                <div className="flex gap-3">
                  <button
                    type="button"
                    onClick={() => {
                      if (settingsChanged && !settingsSaved) {
                        setShowConfirmDialog(true);
                        return;
                      }
                      setShowExecutionSettings(false);
                    }}
                    className="px-4 py-2 text-text-light border border-panel-border rounded-md hover:bg-accent transition-colors"
                  >
                    Close
                  </button>
                  {onRun && (
                    <button
                      type="button"
                      onClick={handleRunAndClose}
                      disabled={isRunning || runBlockedReason !== null}
                      className="px-4 py-2 text-white bg-nextflow-green hover:bg-nextflow-green/90 rounded-md transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-2"
                      title={
                        runBlockedReason
                          ? runBlockedReason
                          : isRunning
                          ? "Workflow is currently running"
                          : "Run workflow"
                      }
                    >
                      {isRunning ? (
                        <>
                          <Loader className="w-4 h-4 animate-spin" />
                          Running...
                        </>
                      ) : (
                        <>
                          <Play className="w-4 h-4" />
                          Run Workflow
                        </>
                      )}
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      <div
        ref={barRef}
        data-canvas-overlay
        // In the bottom row between the canvas controls and Runs, or one row up when it doesn't fit.
        className={`absolute max-w-[calc(100vw-2rem)] bg-background text-text rounded-lg border border-accent flex items-center justify-between p-1 space-x-2 shadow-lg z-10 ${
          placement.row === "bottom" ? "bottom-4 -translate-x-1/2" : "bottom-[4.25rem] right-4"
        }`}
        style={placement.row === "bottom" ? { left: placement.center || "50%" } : undefined}
        data-tutorial-bottom-bar
        data-row={placement.row}
      >
        <Link
          to="/"
          onClick={(event) => {
            if (!isRunning) return;
            event.preventDefault();
            setConfirmLeave(true);
          }}
          className="p-1.5 text-text hover:bg-accent rounded-md transition-colors"
          aria-label="Home"
        >
          <Home className="w-4 h-4" />
        </Link>

        <div className="min-w-0 max-w-[12rem] grow text-center">
          {isEditingName ? (
            <input
              type="text"
              value={tempName}
              placeholder={UNTITLED_WORKFLOW}
              aria-label="Workflow name"
              onChange={handleNameChange}
              onKeyDown={handleNameKeyDown}
              onBlur={handleNameBlur}
              className="bg-accent text-sm text-text text-center rounded-md p-0.5 outline-hidden w-32 focus:ring-1 focus:ring-nextflow-green"
              ref={nameInputRef}
            />
          ) : (
            <button
              type="button"
              onDoubleClick={handleNameDoubleClick}
              title={`${workflowName || UNTITLED_WORKFLOW} (double-click to rename)`}
              className="block w-full truncate px-2 py-0.5 cursor-pointer text-sm"
            >
              {isLoading ? "Loading..." : workflowName || UNTITLED_WORKFLOW}
            </button>
          )}
        </div>

        {/* Execution Settings Button */}
        <button
          type="button"
          onClick={() => setShowExecutionSettings(true)}
          className="p-1.5 text-text hover:bg-accent rounded-md transition-colors relative"
          aria-label="Execution Settings"
          title={
            executionSettings.container?.enabled
              ? `Docker: ${executionSettings.container?.defaultImage}`
              : "Local execution"
          }
        >
          {executionSettings.container?.enabled ? (
            <Container className="w-4 h-4 text-blue-600" />
          ) : (
            <Settings className="w-4 h-4" />
          )}
        </button>

        {viewControl}

        {analysisControl}

        {checkControl}

        {/* Run, with its Resume switch: a setting of the run, not an action.
            While a run goes, the button shows the hourglass and brings the
            run panel back. */}
        {onRun && (
          <div
            data-run-controls
            className="inline-flex shrink-0 items-stretch overflow-hidden rounded-md ring-1 ring-nextflow-green/50"
          >
            {isRunning ? (
              <button
                type="button"
                onClick={onShowRuns}
                className="inline-flex items-center gap-1.5 bg-nextflow-green px-2 py-1.5 text-xs font-medium text-white hover:bg-nextflow-green/90"
                aria-label="Show the running workflow"
                title="The workflow is running. Click to show its progress."
              >
                <Hourglass className="h-4 w-4 animate-pulse" aria-hidden />
                Running
              </button>
            ) : (
              <button
                type="button"
                onClick={handleRun}
                disabled={runBlockedReason !== null}
                className="p-1.5 text-white bg-nextflow-green hover:bg-nextflow-green/90 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                aria-label="Run Workflow"
                title={
                  runBlockedReason
                    ? runBlockedReason
                    : `${
                        runSettings.runProfile
                          ? `Run through the profile "${runSettings.runProfile}"`
                          : executionSettings.container?.enabled
                            ? "Run with Docker"
                            : "Run locally"
                      }${resume?.on ? ", resuming the last run" : ""}`
                }
              >
                <Play className="w-4 h-4" />
              </button>
            )}
            {resume && (
              <button
                type="button"
                role="switch"
                aria-checked={resume.on}
                aria-label="Resume"
                disabled={!resume.available || isRunning}
                onClick={() => resume.onChange(!resume.on)}
                className={`inline-flex items-center gap-1.5 border-l border-nextflow-green/40 px-2 text-xs transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
                  resume.on
                    ? "bg-nextflow-green/10 font-medium text-nextflow-green"
                    : "bg-background text-text-light hover:bg-accent"
                }`}
                title={
                  resume.unavailableReason
                    ? `Resume: ${resume.unavailableReason}`
                    : !resume.available
                    ? "Resume: a run reuses the steps an earlier run of this workflow finished. Nothing to reuse yet."
                    : resume.on
                      ? "Resume is on: the next run reuses the steps whose code and inputs haven't changed. Click to run every step."
                      : "Resume is off: the next run runs every step. Click to reuse the steps the last run finished."
                }
              >
                <span
                  aria-hidden
                  className={`relative h-3 w-5 rounded-full transition-colors ${
                    resume.on ? "bg-nextflow-green" : "bg-gray-300"
                  }`}
                >
                  <span
                    className={`absolute top-0.5 h-2 w-2 rounded-full bg-white transition-all ${
                      resume.on ? "left-2.5" : "left-0.5"
                    }`}
                  />
                </span>
                Resume
              </button>
            )}
          </div>
        )}

        <button
          type="button"
          onClick={() => setExportOpen(true)}
          disabled={isExporting}
          className="p-1.5 text-text hover:bg-accent rounded-md transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
          aria-label="Export"
          title="Export: the Nextflow script, a runnable project or a DAW model"
        >
          {isExporting ? <Loader className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
        </button>

        <button
          type="button"
          onClick={onSave}
          disabled={isSaving || isSaved}
          className="p-1.5 text-text hover:bg-accent rounded-md transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
          aria-label="Save Workflow"
        >
          {isSaving ? (
            <Loader className="w-4 h-4 animate-spin" />
          ) : isSaved ? (
            <Check className="w-4 h-4 text-nextflow-green" />
          ) : (
            <Save className="w-4 h-4" />
          )}
        </button>
      </div>

      {/* Outside the bar: its transform would hold a fixed dialog inside it. */}
      <ExportDialog isOpen={exportOpen} onClose={() => setExportOpen(false)} {...exports} />

      <ConfirmDialog
        isOpen={confirmLeave}
        variant="primary"
        title="A run is going"
        message="The run goes on when you leave this page. Open this workflow again to follow it, or stop it from the run list on the home page."
        confirmText="Leave"
        cancelText="Stay"
        onConfirm={() => {
          setConfirmLeave(false);
          navigate("/");
        }}
        onClose={() => setConfirmLeave(false)}
      />

      {/* Confirmation Dialog for Unsaved Changes */}
      <ConfirmDialog
        isOpen={showConfirmDialog}
        variant="primary"
        title="Unsaved Changes"
        message="You have unsaved changes to your execution settings. Would you like to save them before closing?"
        confirmText="Save & Close"
        cancelText="Close Without Saving"
        onConfirm={() => {
          handleSaveSettings();
          setShowConfirmDialog(false);
          setShowExecutionSettings(false);
        }}
        onClose={() => {
          setShowConfirmDialog(false);
          setShowExecutionSettings(false);
        }}
      />
    </>
  );
};

export default BottomBar;
