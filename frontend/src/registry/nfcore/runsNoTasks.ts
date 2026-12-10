/**
 * Whether an nf-core subworkflow runs no tasks: it includes no module and no
 * other subworkflow, only Nextflow code that sets up or reports on the run
 * (as the template's utils_* subworkflows: they check the parameters, print
 * the help and a summary, check the Nextflow version).
 */
export const runsNoTasks = (components: unknown): boolean => {
  const { modules, subworkflows } = (components ?? {}) as { modules?: unknown[]; subworkflows?: unknown[] };
  return Array.isArray(modules) && Array.isArray(subworkflows) && modules.length === 0 && subworkflows.length === 0;
};
