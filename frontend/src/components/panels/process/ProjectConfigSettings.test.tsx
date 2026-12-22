import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { NodeData } from "../../nodes/BaseNode";
import ProjectConfigSettings from "./ProjectConfigSettings";

describe("the settings from the project's config", () => {
  it("are shown as written, read-only", () => {
    render(<ProjectConfigSettings data={{ label: "FASTQC", projectConfigSettings: ["memory = { 6.GB * task.attempt }"] } as NodeData} />);
    const section = screen.getByRole("region", { name: "Settings from the project's config" });
    expect(section.textContent).toContain("memory = { 6.GB * task.attempt }");
    expect(section.querySelector("textarea, input")).toBeNull();
  });

  it("aren't shown for a step without any", () => {
    const { container } = render(<ProjectConfigSettings data={{ label: "FASTQC" } as NodeData} />);
    expect(container.textContent).toBe("");
  });
});
