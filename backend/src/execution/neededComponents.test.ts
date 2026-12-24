import { describe, expect, it } from "vitest";
import { neededComponents } from "./neededComponents";

describe("neededComponents", () => {
  const scripts = [
    "include { FASTQC } from './modules/nf-core/fastqc/main'",
    // A project's own script, in workflows/ or subworkflows/local/<name>/.
    "include { MULTIQC } from '../modules/nf-core/multiqc'",
    "include { SAMTOOLS_SORT } from '../../../modules/nf-core/samtools/sort/main.nf'",
    "include { BAM_SORT } from '../subworkflows/nf-core/bam_sort/main'",
    "include { UTILS_NFSCHEMA_PLUGIN } from '../../nf-core/utils_nfschema_plugin'",
    "include { UTILS } from './subworkflows/nf-core/utils/main'",
  ].join("\n");

  it("is everything the scripts include without a project", () => {
    expect(neededComponents(scripts)).toEqual({ modules: ["fastqc", "multiqc", "samtools/sort"], subworkflows: ["bam_sort", "utils"], own: [] });
  });

  it("leaves out what the project has, and follows what that includes", () => {
    const project: Record<string, string> = {
      "modules/nf-core/multiqc": "process MULTIQC { }",
      "subworkflows/nf-core/utils": "include { validateParameters } from 'plugin/nf-schema'",
      "subworkflows/nf-core/bam_sort":
        "include { SAMTOOLS_INDEX } from '../../../modules/nf-core/samtools/index/main'\ninclude { BAM_STATS } from '../bam_stats/main'",
    };
    expect(neededComponents(scripts, (folder) => project[folder])).toEqual({
      modules: ["fastqc", "samtools/sort", "samtools/index"],
      subworkflows: ["bam_stats"],
      own: ["modules/nf-core/multiqc", "subworkflows/nf-core/bam_sort", "subworkflows/nf-core/utils"],
    });
  });
});
