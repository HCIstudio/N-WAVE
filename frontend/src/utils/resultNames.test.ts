import { describe, expect, it } from "vitest";
import { resultName } from "./resultNames";

describe("resultName", () => {
  it("leaves out the workflow and node id of a Display Output's files", () => {
    const prefix = "My_Workflow_1208d046-21f0-4bf6-a476-7862e0ac1161_";
    expect(resultName(`${prefix}01_Display_Output.txt`)).toBe("01_Display_Output.txt");
    expect(resultName(`display/${prefix}02_Report_manifest.txt`)).toBe("display/02_Report_manifest.txt");
  });

  it("keeps every other name", () => {
    expect(resultName("fastqc/WT_REP1_1_fastqc.html")).toBe("fastqc/WT_REP1_1_fastqc.html");
  });
});
