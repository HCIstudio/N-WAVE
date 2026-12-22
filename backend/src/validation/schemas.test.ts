import { describe, expect, it } from "vitest";
import { executeRequestSchema, executionSettingsSchema } from "./schemas";

describe("execution settings", () => {
  it("takes Nextflow's error strategies, and nothing else (it goes into the run's config)", () => {
    for (const strategy of ["terminate", "ignore", "retry", "finish"]) {
      expect(executionSettingsSchema.parse({ errorStrategy: strategy }).errorStrategy).toBe(strategy);
    }
    expect(executionSettingsSchema.safeParse({ errorStrategy: "ignore'\nprocess.x = 1" }).success).toBe(false);
  });

  it("keeps a failed run's cache unless asked", () => {
    const settings = executionSettingsSchema.parse({});
    expect(settings.errorStrategy).toBe("terminate");
    expect(settings.cleanupOnFailure).toBe(false);
  });
});

describe("a run of an imported project", () => {
  it("takes its own scripts by path inside the project, and runs its script as written", () => {
    const body = executeRequestSchema.parse({
      nextflowScript: "workflow {}",
      projectScripts: { "subworkflows/local/fetch/main.nf": "workflow FETCH {}" },
      asWritten: true,
    });
    expect(body.projectScripts).toEqual({ "subworkflows/local/fetch/main.nf": "workflow FETCH {}" });
    expect(body.asWritten).toBe(true);
    for (const path of ["../escape.nf", "/etc/x.nf", "a//b.nf", "a\\b.nf"]) {
      expect(executeRequestSchema.safeParse({ nextflowScript: "workflow {}", projectScripts: { [path]: "x" } }).success).toBe(false);
    }
  });
});
