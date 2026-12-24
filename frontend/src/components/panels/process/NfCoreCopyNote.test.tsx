import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { NodeData } from "../../nodes/BaseNode";
import NfCoreCopyNote from "./NfCoreCopyNote";

const note = (data: Record<string, unknown>) => render(<NfCoreCopyNote data={data as unknown as NodeData} />);

describe("NfCoreCopyNote", () => {
  it("names the project's copy a step runs", () => {
    note({ nfcoreCopy: "project", nfcoreCopyDir: "modules/nf-core/fastqc" });
    expect(screen.getByText(/Runs the imported project's own copy/).textContent).toContain("modules/nf-core/fastqc");
    expect(screen.queryByText(/The settings here/)).toBeNull();
  });

  it("says that the settings are the catalog's where the project's other copy runs as written", () => {
    note({ nfcoreCopy: "catalog", nfcoreAsWritten: true });
    expect(screen.getByText(/Runs the imported project's own copy/).textContent).toContain("The settings here are of N-WAVE's catalog version");
  });

  it("says when the catalog version runs, and nothing for a step that isn't imported", () => {
    const { container } = note({ nfcoreCopy: "catalog" });
    expect(screen.getByText(/Runs N-WAVE's catalog version/)).toBeTruthy();
    container.remove();
    expect(note({}).container.textContent).toBe("");
  });
});
