import { describe, expect, it } from "vitest";
import { generateNextflowScript } from "../../generators/core/generateNextflowScript";
import catalog from "../../registry/nfcore/catalog.json";
import { registerDynamicNodeDefinitions } from "../../registry/nodeDefinitions";
import { importNextflowScript } from "./importScript";

const script = (skip: string, before = "") => `include { FAA_SEQFU_SEQKIT } from './subworkflows/nf-core/faa_seqfu_seqkit/main'

params.fasta = 'proteins.faa'
params.skip_qc = false

workflow {
    ch_fasta = channel.fromPath(params.fasta).map { f -> [[id: f.baseName], f] }
${before}    FAA_SEQFU_SEQKIT(ch_fasta, ${skip})
}
`;

const roundTrip = (skip: string, before = "") => {
  const imported = importNextflowScript(script(skip, before), { catalog: catalog as never });
  registerDynamicNodeDefinitions(imported.definitions);
  const step = imported.nodes.find((node) => node.data.label === "FAA_SEQFU_SEQKIT");
  return { step, written: generateNextflowScript(imported.nodes, imported.edges, "wf", "results") };
};

describe("an nf-core subworkflow's value set by code", () => {
  it("is written back as the code, not as its type's value", () => {
    const { step, written } = roundTrip("params.skip_qc || !params.fasta");
    expect(step?.data.nfcoreExpressions).toEqual(["skip_preprocessing"]);
    expect(written).toMatch(/FAA_SEQFU_SEQKIT\(.*, params\.skip_qc \|\| !params\.fasta\)/);
  });

  it("reads a variable of the workflow when one node makes it", () => {
    const { step, written } = roundTrip("skip_it", "    skip_it = params.skip_qc && params.fasta\n");
    expect(step?.data.nfcoreExpressions).toEqual(["skip_preprocessing"]);
    expect(written).toMatch(/FAA_SEQFU_SEQKIT\(.*, skip_it\)/);
  });

  it("reads a variable the workflow's code declares with def", () => {
    const { step, written } = roundTrip("skip_it", "    println 'checking'\n    def Boolean skip_it = params.skip_qc\n");
    expect(step?.data.nfcoreExpressions).toEqual(["skip_preprocessing"]);
    expect(written).toMatch(/FAA_SEQFU_SEQKIT\(.*, skip_it\)/);
  });

  it("stays a setting when it reads a variable the workflow doesn't make (nothing undefined is written)", () => {
    const { step, written } = roundTrip("nowhere_defined");
    expect(step?.data.nfcoreExpressions).toBeUndefined();
    expect(written).not.toMatch(/FAA_SEQFU_SEQKIT\(.*, nowhere_defined\)/);
  });

  it("is a value again when written as one", () => {
    const { step, written } = roundTrip("true");
    expect(step?.data.nfcoreExpressions).toBeUndefined();
    expect(written).toMatch(/FAA_SEQFU_SEQKIT\(.*, true\)/);
  });
});
