import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import CanvasNotices from "./CanvasNotices";

describe("CanvasNotices", () => {
  it("shows what the import couldn't do, until closed", () => {
    render(
      <CanvasNotices isRunning={false} missingNfCoreComponents={[]} onNfCoreInstalled={() => {}} importWarnings={["x is set in if blocks."]} />,
    );
    expect(screen.getByText("x is set in if blocks.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Close the import notes" }));
    expect(screen.queryByText("x is set in if blocks.")).toBeNull();
  });
});
