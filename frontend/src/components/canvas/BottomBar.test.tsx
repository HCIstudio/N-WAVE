import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ExecutionSettings } from "../../types/execution";
import { DEFAULT_EXECUTION_SETTINGS } from "../../pages/workflow/executionSettings";

// The settings form has its own tests; here it only needs to report a change.
vi.mock("../common/workflow/ExecutionSettings", () => ({
  default: ({
    onSettingsChange,
  }: {
    onSettingsChange: (settings: Partial<ExecutionSettings>) => void;
  }) => (
    <button
      type="button"
      onClick={() =>
        onSettingsChange({
          resources: { ...DEFAULT_EXECUTION_SETTINGS.resources, maxCpus: 2 },
        })
      }
    >
      Use 2 CPUs
    </button>
  ),
}));

const { default: BottomBar } = await import("./BottomBar");
type Props = React.ComponentProps<typeof BottomBar>;

const show = (props: Partial<Props> = {}) => {
  const all: Props = {
    workflowName: "RNA-seq",
    onWorkflowNameChange: vi.fn(),
    onSave: vi.fn(),
    exports: { onDownload: vi.fn() },
    isSaved: false,
    isSaving: false,
    executionSettings: DEFAULT_EXECUTION_SETTINGS,
    onExecutionSettingsChange: vi.fn(),
    ...props,
  };
  const view = render(
    <MemoryRouter>
      <BottomBar {...all} />
    </MemoryRouter>,
  );
  return { ...view, all };
};

const button = (name: string) =>
  screen.getByRole("button", { name }) as HTMLButtonElement;

describe("BottomBar", () => {
  afterEach(() => {
    localStorage.clear();
  });

  describe("toolbar", () => {
    it("shows the workflow name, or a placeholder", () => {
      const { rerender, all } = show();
      expect(button("RNA-seq")).toBeTruthy();
      rerender(
        <MemoryRouter>
          <BottomBar {...all} workflowName="" />
        </MemoryRouter>,
      );
      expect(button("Untitled Workflow")).toBeTruthy();
      rerender(
        <MemoryRouter>
          <BottomBar {...all} isLoading />
        </MemoryRouter>,
      );
      expect(button("Loading...")).toBeTruthy();
    });

    it("has a Resume switch on Run, greyed while there is no cache", async () => {
      const onChange = vi.fn();
      const { rerender, all } = show({
        onRun: vi.fn(),
        resume: { available: true, on: true, onChange },
      });
      const toggle = screen.getByRole("switch", { name: "Resume" }) as HTMLButtonElement;
      expect(toggle.getAttribute("aria-checked")).toBe("true");
      expect(button("Run Workflow").title).toBe("Run with Docker, resuming the last run");
      await userEvent.click(toggle);
      expect(onChange).toHaveBeenCalledWith(false);
      rerender(
        <MemoryRouter>
          <BottomBar {...all} resume={{ available: false, on: false, onChange }} />
        </MemoryRouter>,
      );
      const off = screen.getByRole("switch", { name: "Resume" }) as HTMLButtonElement;
      expect(off.disabled).toBe(true);
      expect(off.title).toContain("Nothing to reuse yet");
      rerender(
        <MemoryRouter>
          <BottomBar {...all} isRunning />
        </MemoryRouter>,
      );
      expect((screen.getByRole("switch", { name: "Resume" }) as HTMLButtonElement).disabled).toBe(true);
    });

    it("asks before going home while a run goes", async () => {
      show({ onRun: vi.fn(), isRunning: true });
      const user = userEvent.setup();
      await user.click(screen.getByRole("link", { name: "Home" }));
      expect(screen.getByText(/The run goes on when you leave this page/)).toBeTruthy();
      await user.click(button("Stay"));
      expect(screen.queryByText(/The run goes on when you leave this page/)).toBeNull();
    });

        it("links home", () => {
      show();
      expect(screen.getByRole("link", { name: "Home" }).getAttribute("href")).toBe(
        "/",
      );
    });

    it("saves", async () => {
      const { all } = show();
      await userEvent.setup().click(button("Save Workflow"));
      expect(all.onSave).toHaveBeenCalledOnce();
    });

    it("exports from one dialog, which closes after a choice", async () => {
      const exports = {
        onDownload: vi.fn(),
        onCopyScript: vi.fn(),
        onExportProject: vi.fn(),
        onExportDawModel: vi.fn(),
      };
      show({ exports });
      const user = userEvent.setup();
      for (const [name, handler] of [
        ["Download script", exports.onDownload],
        ["Copy script", exports.onCopyScript],
        ["Download project", exports.onExportProject],
        ["Download DAW model", exports.onExportDawModel],
      ] as const) {
        await user.click(button("Export"));
        const dialog = screen.getByRole("dialog", { name: "Export workflow" });
        await user.click(within(dialog).getByRole("button", { name }));
        expect(handler).toHaveBeenCalledOnce();
        expect(screen.queryByRole("dialog", { name: "Export workflow" })).toBeNull();
      }
    });

    it("exports a diagram of the source and in the format chosen", async () => {
      const onDiagram = vi.fn();
      show({
        exports: {
          onDownload: vi.fn(),
          onDiagram,
          diagramSources: [
            { id: "canvas", label: "The canvas, as drawn" },
            { id: "steps", label: "Analysis: steps" },
          ],
        },
      });
      const user = userEvent.setup();
      await user.click(button("Export"));
      await user.selectOptions(screen.getByLabelText("Of"), "steps");
      await user.click(button("Download diagram as SVG"));
      expect(onDiagram).toHaveBeenCalledWith("steps", "svg");
    });

    it("offers only the formats a diagram has: the metro map as a picture", async () => {
      const onDiagram = vi.fn();
      show({
        exports: {
          onDownload: vi.fn(),
          onDiagram,
          diagramSources: [
            { id: "canvas", label: "The canvas, as drawn" },
            { id: "metro", label: "Metro map", formats: ["png"] },
          ],
        },
      });
      const user = userEvent.setup();
      await user.click(button("Export"));
      await user.selectOptions(screen.getByLabelText("Of"), "metro");
      expect(screen.queryByRole("button", { name: "Download diagram as SVG" })).toBeNull();
      await user.click(button("Download diagram as PNG"));
      expect(onDiagram).toHaveBeenCalledWith("metro", "png");
    });

    it("offers only the exports it has handlers for", async () => {
      show();
      await userEvent.setup().click(button("Export"));
      const dialog = screen.getByRole("dialog", { name: "Export workflow" });
      expect(within(dialog).getAllByRole("button", { name: /^(Download|Copy)/ }).map((b) => b.textContent)).toEqual([
        "Download script",
      ]);
    });

    it("disables save when saved or saving", () => {
      const { rerender, all } = show({ isSaved: true });
      expect(button("Save Workflow").disabled).toBe(true);
      rerender(
        <MemoryRouter>
          <BottomBar {...all} isSaved={false} isSaving />
        </MemoryRouter>,
      );
      expect(button("Save Workflow").disabled).toBe(true);
    });

    it("disables export while exporting", () => {
      show({ isExporting: true });
      expect(button("Export").disabled).toBe(true);
    });

    it("hides Run without a handler", () => {
      show();
      expect(screen.queryByRole("button", { name: "Run Workflow" })).toBeNull();
    });

    it("names the run profile a run goes through", () => {
      show({ onRun: vi.fn(), executionSettings: { ...DEFAULT_EXECUTION_SETTINGS, runProfile: "hpc" } });
      expect(button("Run Workflow").title).toBe('Run through the profile "hpc"');
    });

        it("runs with the current settings", async () => {
      const onRun = vi.fn();
      show({ onRun });
      expect(button("Run Workflow").title).toBe("Run with Docker");
      await userEvent.setup().click(button("Run Workflow"));
      expect(onRun).toHaveBeenCalledWith(DEFAULT_EXECUTION_SETTINGS);
    });

    it("says it runs locally when Docker is off", () => {
      const local = {
        ...DEFAULT_EXECUTION_SETTINGS,
        container: { ...DEFAULT_EXECUTION_SETTINGS.container, enabled: false },
      };
      show({ onRun: vi.fn(), executionSettings: local });
      expect(button("Run Workflow").title).toBe("Run locally");
      expect(button("Execution Settings").title).toBe("Local execution");
    });

    it("cannot run while the workflow check finds a problem, and says why", () => {
      show({ onRun: vi.fn(), runBlockedReason: "Can't run yet: add a file." });
      expect(button("Run Workflow").disabled).toBe(true);
      expect(button("Run Workflow").title).toBe("Can't run yet: add a file.");
    });

    it("shows the run panel while running", async () => {
      const onRun = vi.fn();
      const onShowRuns = vi.fn();
      show({ onRun, onShowRuns, isRunning: true });
      expect(screen.queryByRole("button", { name: "Run Workflow" })).toBeNull();
      const user = userEvent.setup();
      await user.click(button("Show the running workflow"));
      expect(onShowRuns).toHaveBeenCalledOnce();
      expect(onRun).not.toHaveBeenCalled();
    });
  });

  describe("renaming", () => {
    const startEditing = async () => {
      const user = userEvent.setup();
      await user.dblClick(button("RNA-seq"));
      const input = screen.getByRole("textbox") as HTMLInputElement;
      return { user, input };
    };

    it("renames and saves on Enter", async () => {
      const { all } = show();
      const { user, input } = await startEditing();
      expect(document.activeElement).toBe(input);
      await user.clear(input);
      await user.type(input, "ChIP-seq{Enter}");
      expect(all.onWorkflowNameChange).toHaveBeenCalledWith("ChIP-seq");
      expect(all.onSave).toHaveBeenCalledOnce();
      expect(screen.queryByRole("textbox")).toBeNull();
    });

    it("renames on blur", async () => {
      const { all } = show();
      const { user, input } = await startEditing();
      await user.type(input, " v2");
      fireEvent.blur(input);
      expect(all.onWorkflowNameChange).toHaveBeenCalledWith("RNA-seq v2");
      expect(all.onSave).not.toHaveBeenCalled();
    });

    it("keeps the name on Escape", async () => {
      const { all } = show();
      const { user, input } = await startEditing();
      await user.type(input, " v2{Escape}");
      expect(screen.queryByRole("textbox")).toBeNull();
      expect(all.onWorkflowNameChange).not.toHaveBeenCalled();
    });

    it("names an unnamed workflow without its placeholder in the way", async () => {
      const { all } = show({ workflowName: "Untitled Workflow" });
      const user = userEvent.setup();
      await user.dblClick(button("Untitled Workflow"));
      const input = screen.getByRole("textbox") as HTMLInputElement;
      expect(input.value).toBe("");
      expect(input.placeholder).toBe("Untitled Workflow");
      await user.type(input, "rnaseq{Enter}");
      expect(all.onWorkflowNameChange).toHaveBeenCalledWith("rnaseq");
    });

    it("leaves an unnamed workflow unnamed when nothing is typed", async () => {
      const { all } = show({ workflowName: "Untitled Workflow" });
      const user = userEvent.setup();
      await user.dblClick(button("Untitled Workflow"));
      await user.keyboard("{Enter}");
      expect(all.onWorkflowNameChange).not.toHaveBeenCalled();
    });

    it("does not rename when the name is unchanged", async () => {
      const { all } = show();
      const { user } = await startEditing();
      await user.keyboard("{Enter}");
      expect(all.onWorkflowNameChange).not.toHaveBeenCalled();
      expect(all.onSave).toHaveBeenCalledOnce();
    });
  });

  describe("settings dialog", () => {
    const open = async () => {
      const user = userEvent.setup();
      await user.click(button("Execution Settings"));
      return user;
    };

    it("summarises the settings", async () => {
      show({
        executionSettings: {
          ...DEFAULT_EXECUTION_SETTINGS,
          resources: { ...DEFAULT_EXECUTION_SETTINGS.resources, maxTime: "PT2H" },
        },
      });
      await open();
      expect(screen.getByRole("heading", { name: "Execution Settings" })).toBeTruthy();
      expect(screen.getByText("Docker execution")).toBeTruthy();
      expect(screen.getByText("ubuntu:22.04")).toBeTruthy();
      expect(screen.getByText(/4 CPU cores,\s*4\.GB/)).toBeTruthy();
      expect(screen.getByText(/PT2H timeout/)).toBeTruthy();
      expect(screen.getByText("Output: results")).toBeTruthy();
    });

    it("falls back to defaults in the summary", async () => {
      const sparse = {
        container: { enabled: false },
        resources: {},
        output: {},
      } as unknown as ExecutionSettings;
      show({ executionSettings: sparse });
      await open();
      expect(screen.getByText("Local execution")).toBeTruthy();
      expect(screen.getByText(/1 CPU cores,\s*2\.GB/)).toBeTruthy();
      expect(screen.getByText(/server default timeout/)).toBeTruthy();
      expect(screen.getByText("Output: results")).toBeTruthy();
    });

    it("closes without asking when nothing changed", async () => {
      show();
      const user = await open();
      expect(button("Saved").disabled).toBe(true);
      await user.click(button("Close"));
      expect(screen.queryByRole("heading", { name: "Execution Settings" })).toBeNull();
    });

    it("closes on a click outside when nothing changed", async () => {
      show();
      await open();
      fireEvent.mouseDown(document.body);
      expect(screen.queryByRole("heading", { name: "Execution Settings" })).toBeNull();
    });

    it("is a dialog named Execution Settings, with the focus in it", async () => {
      show();
      await open();
      const dialog = screen.getByRole("dialog", { name: "Execution Settings" });
      expect(dialog.contains(document.activeElement)).toBe(true);
    });

    it("closes on Escape when nothing changed", async () => {
      show();
      const user = await open();
      await user.keyboard("{Escape}");
      expect(screen.queryByRole("heading", { name: "Execution Settings" })).toBeNull();
    });

    it("asks on Escape with unsaved changes, and Escape there closes without saving", async () => {
      show();
      const user = await open();
      await user.click(button("Use 2 CPUs"));
      await user.keyboard("{Escape}");
      expect(screen.getByText("Unsaved Changes")).toBeTruthy();
      expect(screen.getByRole("heading", { name: "Execution Settings" })).toBeTruthy();
      await user.keyboard("{Escape}");
      expect(screen.queryByText("Unsaved Changes")).toBeNull();
      expect(screen.queryByRole("heading", { name: "Execution Settings" })).toBeNull();
    });

    it("passes changes up and stores them", async () => {
      const { all } = show();
      const user = await open();
      await user.click(button("Use 2 CPUs"));
      const expected = {
        ...DEFAULT_EXECUTION_SETTINGS,
        resources: { ...DEFAULT_EXECUTION_SETTINGS.resources, maxCpus: 2 },
      };
      expect(all.onExecutionSettingsChange).toHaveBeenCalledWith(expected);
      expect(JSON.parse(localStorage.getItem("executionSettings") ?? "")).toEqual(
        expected,
      );
      expect(button("Save").disabled).toBe(false);
    });

    it("saves the settings", async () => {
      show();
      const user = await open();
      await user.click(button("Use 2 CPUs"));
      await user.click(button("Save"));
      expect(button("Saved").disabled).toBe(true);
      expect(JSON.parse(localStorage.getItem("executionSettings") ?? "")).toEqual(
        DEFAULT_EXECUTION_SETTINGS,
      );
      await user.click(button("Close"));
      expect(screen.queryByText("Unsaved Changes")).toBeNull();
    });

    it("asks before closing with unsaved changes", async () => {
      show();
      const user = await open();
      await user.click(button("Use 2 CPUs"));
      await user.click(button("Close Execution Settings"));
      expect(screen.getByText("Unsaved Changes")).toBeTruthy();
      await user.click(button("Close Without Saving"));
      expect(screen.queryByText("Unsaved Changes")).toBeNull();
      expect(screen.queryByRole("heading", { name: "Execution Settings" })).toBeNull();
    });

    it("can save while closing", async () => {
      show();
      const user = await open();
      await user.click(button("Use 2 CPUs"));
      fireEvent.mouseDown(document.body);
      expect(screen.getByText("Unsaved Changes")).toBeTruthy();
      await user.click(button("Save & Close"));
      expect(screen.queryByText("Unsaved Changes")).toBeNull();
      expect(screen.queryByRole("heading", { name: "Execution Settings" })).toBeNull();
      expect(JSON.parse(localStorage.getItem("executionSettings") ?? "")).toEqual(
        DEFAULT_EXECUTION_SETTINGS,
      );
    });

    it("asks from the footer Close button too", async () => {
      show();
      const user = await open();
      await user.click(button("Use 2 CPUs"));
      await user.click(button("Close"));
      expect(screen.getByText("Unsaved Changes")).toBeTruthy();
    });

    it("runs and closes", async () => {
      const onRun = vi.fn();
      show({ onRun });
      const user = await open();
      await user.click(button("Use 2 CPUs"));
      await user.click(screen.getByTitle("Run workflow"));
      expect(onRun).toHaveBeenCalledWith(DEFAULT_EXECUTION_SETTINGS);
      expect(screen.queryByRole("heading", { name: "Execution Settings" })).toBeNull();
      expect(screen.queryByText("Unsaved Changes")).toBeNull();
    });

    it("cannot run from the dialog while running or blocked by the check", async () => {
      const { rerender, all } = show({ onRun: vi.fn(), isRunning: true });
      await open();
      const running = screen.getByTitle("Workflow is currently running");
      expect((running as HTMLButtonElement).disabled).toBe(true);
      expect(running.textContent).toContain("Running...");
      rerender(
        <MemoryRouter>
          <BottomBar {...all} isRunning={false} runBlockedReason="Can't run yet: add a file." />
        </MemoryRouter>,
      );
      expect(
        (
          screen.getAllByTitle("Can't run yet: add a file.")[0] as HTMLButtonElement
        ).disabled,
      ).toBe(true);
    });
  });

  describe("settings from storage", () => {
    it("loads stored settings when none are given", () => {
      localStorage.setItem(
        "executionSettings",
        JSON.stringify(DEFAULT_EXECUTION_SETTINGS),
      );
      const { all } = show({ executionSettings: {} as ExecutionSettings });
      expect(all.onExecutionSettingsChange).toHaveBeenCalledWith(
        DEFAULT_EXECUTION_SETTINGS,
      );
    });

    it("ignores stored settings when some are given", () => {
      localStorage.setItem(
        "executionSettings",
        JSON.stringify(DEFAULT_EXECUTION_SETTINGS),
      );
      const { all } = show();
      expect(all.onExecutionSettingsChange).not.toHaveBeenCalled();
    });

    it("ignores unreadable stored settings", () => {
      const consoleError = vi
        .spyOn(console, "error")
        .mockImplementation(() => {});
      localStorage.setItem("executionSettings", "{not json");
      const { all } = show({ executionSettings: {} as ExecutionSettings });
      expect(all.onExecutionSettingsChange).not.toHaveBeenCalled();
      expect(consoleError).toHaveBeenCalled();
      consoleError.mockRestore();
    });
  });
});
