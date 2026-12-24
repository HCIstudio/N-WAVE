import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import WorkflowCheckButton, { type CheckProblem } from "./WorkflowCheckButton";

const problems: CheckProblem[] = [
  { id: "a", level: "error", message: "Add a file to “Reads”.", nodeId: "reads" },
  { id: "b", level: "warning", message: "The run asks for too much memory." },
];

const show = (list = problems, withServer = true) => {
  const onShowNode = vi.fn();
  const onRecheck = withServer ? vi.fn() : undefined;
  render(
    <WorkflowCheckButton
      problems={list}
      nodeLabels={{ reads: "Reads" }}
      onShowNode={onShowNode}
      onRecheck={onRecheck}
      isChecking={false}
    />,
  );
  return { onShowNode, onRecheck };
};

describe("WorkflowCheckButton", () => {
  it("sums up the problems", () => {
    show();
    expect(
      screen.getByRole("button", {
        name: "Workflow check: 1 problem to fix before running, 1 warning",
      }),
    ).toBeTruthy();
  });

  it("lists notes without counting them as problems", () => {
    show([
      { id: "code:a->b", level: "note", message: "A connection made in code." },
      { id: "code:a->c", level: "note", message: "Another one." },
    ]);
    const button = screen.getByRole("button", { name: "Workflow check: No problems found (2 notes)" });
    expect(button.textContent).toBe("");
    fireEvent.click(button);
    const list = screen.getByRole("region", { name: "Workflow check" });
    expect(list.textContent).toContain("Nothing to fix");
    expect(list.textContent).toContain("A connection made in code.");
    expect(screen.getAllByLabelText("Note")).toHaveLength(2);
  });

  it("lists them, shows a problem's node and closes", () => {
    const { onShowNode } = show();
    fireEvent.click(screen.getByRole("button", { name: /^Workflow check/ }));
    const list = screen.getByRole("region", { name: "Workflow check" });
    expect(list.textContent).toContain("Add a file to “Reads”.");
    expect(list.textContent).toContain("The run asks for too much memory.");
    fireEvent.click(screen.getByRole("button", { name: "Show “Reads”" }));
    expect(onShowNode).toHaveBeenCalledWith("reads");
    expect(screen.queryByRole("region", { name: "Workflow check" })).toBeNull();
  });

  it("closes on Escape and asks the server again on request", () => {
    const { onRecheck } = show();
    fireEvent.click(screen.getByRole("button", { name: /^Workflow check/ }));
    fireEvent.click(screen.getByRole("button", { name: "Check again" }));
    expect(onRecheck).toHaveBeenCalled();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("region", { name: "Workflow check" })).toBeNull();
  });

  it("says when there is nothing to fix, without a server to ask", () => {
    show([], false);
    fireEvent.click(screen.getByRole("button", { name: "Workflow check: No problems found" }));
    expect(screen.getByText(/the workflow is ready to run/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Check again" })).toBeNull();
  });

  it("says problems only warn when the check doesn't block the run", () => {
    render(
      <WorkflowCheckButton
        problems={problems}
        nodeLabels={{ reads: "Reads" }}
        onShowNode={vi.fn()}
        isChecking={false}
        blocking={false}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Workflow check: 1 problem, 1 warning" }));
    expect(screen.getByText(/you can run anyway/)).toBeTruthy();
  });

  it("lists more than five findings in sections, by kind or by group, each opened to see them", () => {
    const many: CheckProblem[] = [
      ...["a", "b", "c", "d"].map((id): CheckProblem => ({ id: `${id}:unconnected`, level: "warning", message: `${id} isn't connected.`, nodeId: id })),
      { id: "a:input", level: "error", message: "Connect a.", nodeId: "a" },
      { id: "import:0", level: "warning", message: "A note." },
    ];
    render(
      <WorkflowCheckButton problems={many} nodeLabels={{}} onShowNode={() => {}} isChecking={false} nodeGroups={{ a: "QC", b: "QC" }} />,
    );
    fireEvent.click(screen.getByRole("button", { name: /^Workflow check/ }));
    const summaries = () => [...document.querySelectorAll("summary")].map((summary) => summary.textContent);
    expect(summaries()).toEqual(["Not connected4 warnings", "Inputs to connect1 error", "Import notes1 warning"]);
    expect(screen.queryByText("a isn't connected.")).toBeNull();
    const section = document.querySelector('[data-section="kind:unconnected"]') as HTMLDetailsElement;
    section.open = true;
    fireEvent(section, new Event("toggle"));
    expect(screen.getByText("a isn't connected.")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "By group" }));
    expect(summaries()).toEqual(["Qc1 error2 warnings", "Not in a group3 warnings"]);
  });

  it("opens at a group's findings when asked", () => {
    const many: CheckProblem[] = ["a", "b", "c", "d", "e", "f"].map((id) => ({ id: `${id}:unconnected`, level: "warning", message: `${id} isn't connected.`, nodeId: id }));
    render(
      <WorkflowCheckButton
        problems={many}
        nodeLabels={{}}
        onShowNode={() => {}}
        isChecking={false}
        nodeGroups={{ a: "QC" }}
        focusGroup={{ group: "QC", at: 1 }}
      />,
    );
    expect(screen.getByRole("region", { name: "Workflow check" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "By group" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByText("a isn't connected.")).toBeTruthy();
    expect(screen.queryByText("b isn't connected.")).toBeNull();
  });
});
