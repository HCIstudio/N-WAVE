import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { writeProjectFile } from "../workflows/projectFiles";
import { buildAnalysisProject, isProjectPath } from "./bioflowProject";

describe("isProjectPath", () => {
  it.each(["main.nf", "modules/local/x/main.nf", "nextflow.config"])("accepts %s", (file) => {
    expect(isProjectPath(file)).toBe(true);
  });
  it.each(["", "/etc/passwd", "../x.nf", "a/../../b.nf", "a\\b.nf", "a//b.nf"])("refuses %s", (file) => {
    expect(isProjectPath(file)).toBe(false);
  });
});

describe("buildAnalysisProject", () => {
  it("writes the script as main.nf without N-WAVE's config blocks", async () => {
    const script = "/* N-WAVE_NEXTFLOW_CONFIG\nprocess.cpus = 2\n*/\nworkflow {\n}\n";
    const project = await buildAnalysisProject(script, { "modules/local/a/main.nf": "process A {}" });
    expect(project.entry).toBe("main.nf");
    // The settings comment's lines stay, empty, so lines match the script sent.
    expect(project.files["main.nf"]).toBe("\n\n\nworkflow {\n}\n");
    expect(project.files["modules/local/a/main.nf"]).toBe("process A {}");
  });

  it("keeps the script over a sent main.nf, and refuses files outside the project", async () => {
    expect((await buildAnalysisProject("workflow {}", { "main.nf": "other" })).files["main.nf"]).toBe("workflow {}");
    await expect(buildAnalysisProject("workflow {}", { "../x.nf": "" })).rejects.toThrow("inside the project");
  });

  describe("of an imported project", () => {
    const data = fs.mkdtempSync(path.join(os.tmpdir(), "nwave-test-"));
    afterEach(() => vi.unstubAllEnvs());

    it("reads the project's own components, the ones its script uses, and installs none", async () => {
      vi.stubEnv("NWAVE_DATA_DIR", data);
      const own: Record<string, string> = {
        // From a Nextflow plugin: the library can't install it.
        "subworkflows/nf-core/utils_nfschema_plugin/main.nf": "include { X } from '../../../modules/nf-core/x/main'\nworkflow UTILS_NFSCHEMA_PLUGIN {}",
        "subworkflows/nf-core/utils_nfschema_plugin/tests/main.nf": "workflow T {}",
        "modules/nf-core/x/main.nf": "process X {}",
        "modules/nf-core/unused/main.nf": "process UNUSED {}",
        "lib/Checks.groovy": "class Checks {}",
        "assets/logo.txt": "logo",
      };
      for (const [file, text] of Object.entries(own)) writeProjectFile("wf1", file, Buffer.from(text));
      const script = "include { UTILS_NFSCHEMA_PLUGIN } from './subworkflows/nf-core/utils_nfschema_plugin/main'\nworkflow {}";
      const { files } = await buildAnalysisProject(script, {}, { workflowId: "wf1" });
      expect(Object.keys(files).sort()).toEqual(["lib/Checks.groovy", "main.nf", "modules/nf-core/x/main.nf", "subworkflows/nf-core/utils_nfschema_plugin/main.nf"]);
    });

    it("finds what scripts as written include by their paths", async () => {
      vi.stubEnv("NWAVE_DATA_DIR", data);
      const nested = "subworkflows/nf-core/utils/main.nf";
      const own: Record<string, string> = {
        [nested]: "include { Y } from '../../../modules/nf-core/y'\nworkflow UTILS {}",
        "modules/nf-core/y/main.nf": "process Y {}",
        "modules/local/z.nf": "process Z {}",
        "../outside.nf": "",
      };
      for (const [file, text] of Object.entries(own)) if (!file.startsWith("..")) writeProjectFile("wf2", file, Buffer.from(text));
      const local = "include { UTILS } from '../../nf-core/utils'\ninclude { Z } from '../../../modules/local/z'\ninclude { O } from '../../../../outside'\nworkflow LOCAL {}";
      const script = "include { LOCAL } from './subworkflows/local/l/main'\nworkflow {}";
      const { files } = await buildAnalysisProject(script, { "subworkflows/local/l/main.nf": local }, { workflowId: "wf2" });
      expect(Object.keys(files).sort()).toEqual(["main.nf", "modules/local/z.nf", "modules/nf-core/y/main.nf", "subworkflows/local/l/main.nf", nested]);
      fs.rmSync(data, { recursive: true, force: true });
    });
  });
});
