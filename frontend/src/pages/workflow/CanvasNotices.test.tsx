import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import CanvasNotices from "./CanvasNotices";

describe("CanvasNotices", () => {
  it("says the workflow is locked while it runs, and shows nothing otherwise", () => {
    const { rerender, container } = render(<CanvasNotices isRunning />);
    expect(screen.getByRole("status", { name: "Workflow locked" })).toBeTruthy();
    rerender(<CanvasNotices isRunning={false} />);
    expect(container.textContent).toBe("");
  });
});
