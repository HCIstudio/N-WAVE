// The pipelines the fidelity checks import and export (issue #402): nf-core
// releases of different sizes and styles, three small nextflow-io examples, and
// pattern projects of our own (scripts/fidelity/patterns), small enough to run.
// `small` ones run on every pull request; all of them on demand.

export interface FidelityPipeline {
  /** A short id: `<name>-<ref>`. */
  id: string;
  repository: string;
  /** A tag (a release) or a branch. */
  ref: string;
  small?: boolean;
  /** Small enough for a run with its test profile (--run): it finishes in minutes. */
  run?: boolean;
  /** A pattern project in scripts/fidelity/patterns, instead of a repository. */
  local?: string;
}

const nfCore = (name: string, ref: string, small = false, run = false): FidelityPipeline => ({
  id: `${name}-${ref}`,
  repository: `https://github.com/nf-core/${name}`,
  ref,
  ...(small ? { small } : {}),
  ...(run ? { run } : {}),
});

const nextflowIo = (name: string, ref: string): FidelityPipeline => ({
  id: `${name}-${ref}`,
  repository: `https://github.com/nextflow-io/${name}`,
  ref,
  small: true,
  run: true,
});

/** A project of the patterns a pipeline's code has (in scripts/fidelity/patterns/<name>). */
const pattern = (name: string): FidelityPipeline => ({ id: `patterns-${name}`, repository: "", ref: "", small: true, run: true, local: name });

export const PIPELINES: FidelityPipeline[] = [
  // Values set in if blocks one after another and in several places (#407); subworkflow interfaces (#403).
  pattern("values"),
  nextflowIo("hello", "master"),
  nextflowIo("rnaseq-nf", "v2.4"),
  nextflowIo("blast-example", "master"),
  nfCore("fetchngs", "1.13.0", true, true),
  nfCore("fetchngs", "2.0.0"),
  nfCore("ampliseq", "3.0.0"),
  nfCore("ampliseq", "3.2.0"),
  nfCore("atacseq", "2.1.2"),
  nfCore("bacass", "2.7.0"),
  nfCore("chipseq", "2.1.0"),
  nfCore("differentialabundance", "2.0.0"),
  nfCore("eager", "2.5.3"),
  nfCore("mag", "5.5.0"),
  nfCore("methylseq", "5.0.0"),
  nfCore("nanoseq", "3.1.0"),
  nfCore("rnaseq", "3.27.0"),
  nfCore("rnaseq", "3.28.0", false, true),
  nfCore("sarek", "3.10.0"),
  nfCore("sarek", "3.12.0"),
  nfCore("scrnaseq", "4.2.0"),
  nfCore("smrnaseq", "3.0.0"),
  nfCore("taxprofiler", "2.0.1"),
  nfCore("viralrecon", "3.0.0"),
];
