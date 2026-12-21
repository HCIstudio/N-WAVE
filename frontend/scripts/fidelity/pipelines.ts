// The pipelines the fidelity checks import and export (issue #402): nf-core
// releases of different sizes and styles, and three small nextflow-io examples.
// `small` ones run on every pull request; all of them on demand.

export interface FidelityPipeline {
  /** A short id: `<name>-<ref>`. */
  id: string;
  repository: string;
  /** A tag (a release) or a branch. */
  ref: string;
  small?: boolean;
}

const nfCore = (name: string, ref: string, small = false): FidelityPipeline => ({
  id: `${name}-${ref}`,
  repository: `https://github.com/nf-core/${name}`,
  ref,
  ...(small ? { small } : {}),
});

const nextflowIo = (name: string, ref: string): FidelityPipeline => ({
  id: `${name}-${ref}`,
  repository: `https://github.com/nextflow-io/${name}`,
  ref,
  small: true,
});

export const PIPELINES: FidelityPipeline[] = [
  nextflowIo("hello", "master"),
  nextflowIo("rnaseq-nf", "v2.4"),
  nextflowIo("blast-example", "master"),
  nfCore("fetchngs", "1.13.0", true),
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
  nfCore("rnaseq", "3.28.0"),
  nfCore("sarek", "3.10.0"),
  nfCore("sarek", "3.12.0"),
  nfCore("scrnaseq", "4.2.0"),
  nfCore("smrnaseq", "3.0.0"),
  nfCore("taxprofiler", "2.0.1"),
  nfCore("viralrecon", "3.0.0"),
];
