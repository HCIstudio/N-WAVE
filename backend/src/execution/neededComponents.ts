// The nf-core components a run or an analysis takes from N-WAVE's library: those
// its scripts include and the imported project has no copy of.

import { getReferencedNfCoreModules, getReferencedNfCoreSubworkflows } from "./nextflowScript";

export interface NfCoreComponents {
  /** Module names, e.g. "samtools/sort". */
  modules: string[];
  /** Subworkflow names, e.g. "bam_stats_samtools". */
  subworkflows: string[];
}

/** What is needed from the library, and the folders of the project's own components the scripts use. */
export interface UsedComponents extends NfCoreComponents {
  own: string[];
}

/** The project's own main.nf of a component folder ("modules/nf-core/fastqc"); undefined when it has none. */
export type OwnComponent = (folder: string) => string | undefined;

/** Subworkflows a subworkflow includes from the folder next to it (`../bam_stats_samtools/main`). */
const besideIncludes = (source: string): string[] =>
  [...source.matchAll(/from\s+['"]\.\.\/([A-Za-z0-9_-]+)(?:\/main(?:\.nf)?)?['"]/g)].flatMap((match) => match[1] ?? []);

/**
 * What the scripts include, without the components the project has itself. What
 * those include is followed: the project may lack one of them.
 */
export const neededComponents = (scripts: string, own: OwnComponent = () => undefined): UsedComponents => {
  const modules = new Set<string>();
  const subworkflows = new Set<string>();
  const ownFolders = new Set<string>();
  const seen = new Set<string>();
  const visit = (source: string, beside: string[]) => {
    for (const name of getReferencedNfCoreModules(source)) {
      if (own(`modules/nf-core/${name}`) === undefined) modules.add(name);
      else ownFolders.add(`modules/nf-core/${name}`);
    }
    for (const name of [...getReferencedNfCoreSubworkflows(source), ...beside]) {
      if (seen.has(name)) continue;
      seen.add(name);
      const copy = own(`subworkflows/nf-core/${name}`);
      if (copy === undefined) subworkflows.add(name);
      else {
        ownFolders.add(`subworkflows/nf-core/${name}`);
        visit(copy, besideIncludes(copy));
      }
    }
  };
  visit(scripts, []);
  return { modules: [...modules], subworkflows: [...subworkflows], own: [...ownFolders] };
};
