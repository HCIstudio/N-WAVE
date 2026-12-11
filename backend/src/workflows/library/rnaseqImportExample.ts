import { loadJsonExample } from "./jsonExample";

// Built-in example: nf-core/rnaseq 3.27.0 imported from its code on GitHub,
// every process, module and channel step a node. Made by
// frontend/scripts/demo/importDemoWorkflow.ts; the browser demo has the same
// file (frontend/src/demo/rnaseqImportExample.json, kept identical by a
// frontend test).
const example = loadJsonExample(
  "rnaseq_import_example.json",
  "examples/rnaseq-import",
  "nextflow"
);

export const getRnaseqImportExampleDescriptor = example.getDescriptor;
