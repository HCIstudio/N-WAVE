// The Project panel's Configuration: the nextflow.config runs and the export
// use (N-WAVE's, or an imported project's own with N-WAVE's changes), what of the project's own config it carries over,
// and the project's config files as imported (nextflow.config and what it
// includes, its profiles), shown as they are.

import { ChevronDown, ChevronRight, FileText, Settings2 } from "lucide-react";
import type React from "react";
import { useEffect, useMemo, useState } from "react";
import {
  carriedSummary,
  type ConfigInclude,
  configIncludes,
  configParameters,
  configProfiles,
  isTestConfig,
  profileParameters,
} from "../../project/projectConfig";
import { type RunValue, runValuesOf } from "../../project/runValues";
import type { ExecutionSettings } from "../../types/execution";

const SMALL_BUTTON = "rounded-sm border border-panel-border px-1.5 py-0.5 text-xs hover:bg-accent disabled:opacity-50";

interface ProjectConfigurationProps {
  /** The project's config files (`*.config`), by path. */
  configPaths: string[];
  /** A project file's text. */
  readText: (path: string) => Promise<string | null>;
  /** Runs and the export use the project's own nextflow.config, with N-WAVE's changes after it. */
  ownConfig?: boolean;
  /** The nextflow.config runs and the export use now. */
  workflowConfig: () => Promise<string>;
  /** What runs carry over from the project's config (the workflow's settings). */
  carried?: ExecutionSettings["project"];
  /** Puts values into a Parameters node, for runs; a message on what it did, or null when it can't. */
  onUseInRuns?: (values: RunValue[], from: string) => string | null;
}

/** One config file, with what it includes under it. */
interface ConfigNode {
  path: string;
  include?: ConfigInclude;
  children: ConfigNode[];
}

const Preview: React.FC<{ label: string; text: string }> = ({ label, text }) => (
  <pre
    data-project-file-content={label}
    className="max-h-48 overflow-auto rounded-sm bg-background p-1.5 font-mono text-[11px] leading-4"
  >
    {text}
  </pre>
);

/** What runs carry over from the project's config, named. */
const Carried: React.FC<{ carried: NonNullable<ExecutionSettings["project"]> }> = ({ carried }) => {
  const summary = carriedSummary(carried.config ?? "");
  const parts = [
    summary.plugins.length > 0 && `plugins ${summary.plugins.join(", ")}`,
    summary.labels.length > 0 && `resources for ${summary.labels.length} label${summary.labels.length === 1 ? "" : "s"} (${summary.labels.slice(0, 4).join(", ")}${summary.labels.length > 4 ? ", …" : ""})`,
    summary.defaults.length > 0 && `step defaults (${summary.defaults.join(", ")})`,
    summary.env.length > 0 && `environment ${summary.env.join(", ")}`,
    summary.shell && "the shell steps run in",
    carried.nextflowVersion && `Nextflow ${carried.nextflowVersion} or newer`,
  ].filter((part): part is string => Boolean(part));
  if (parts.length === 0 && !carried.leftOut?.length) return null;
  return (
    <section aria-label="Carried into runs" className="space-y-0.5 rounded-sm bg-accent/40 p-1.5 text-xs">
      <p>
        <span className="font-medium">From the project&apos;s config, in every run and the export: </span>
        {parts.join("; ")}.
      </p>
      {carried.leftOut && carried.leftOut.length > 0 && (
        <p className="text-text-light">
          Left out: {carried.leftOut.slice(0, 6).join(", ")}
          {carried.leftOut.length > 6 ? ` and ${carried.leftOut.length - 6} more` : ""}. They call a function the
          project&apos;s config defines, and runs don&apos;t read that config.
        </p>
      )}
    </section>
  );
};

const ProjectConfiguration: React.FC<ProjectConfigurationProps> = ({
  configPaths,
  readText,
  workflowConfig,
  ownConfig = false,
  carried,
  onUseInRuns,
}) => {
  const [used, setUsed] = useState<string | null>(null);
  const [written, setWritten] = useState<string | null>(null);
  const [importedOpen, setImportedOpen] = useState(false);
  const [texts, setTexts] = useState<Record<string, string>>({});
  const [shown, setShown] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);

  const paths = useMemo(() => new Set(configPaths), [configPaths]);
  const root = paths.has("nextflow.config") ? "nextflow.config" : null;

  // The project's config files are read when they are opened: a pipeline has dozens.
  useEffect(() => {
    if (!importedOpen) return;
    let cancelled = false;
    void (async () => {
      const read: Record<string, string> = {};
      await Promise.all(
        configPaths
          .filter((path) => !isTestConfig(path))
          .map(async (path) => {
            const text = await readText(path).catch(() => null);
            if (text !== null) read[path] = text;
          }),
      );
      if (!cancelled) setTexts(read);
    })();
    return () => {
      cancelled = true;
    };
  }, [importedOpen, configPaths, readText]);

  const tree = useMemo((): ConfigNode | null => {
    if (!root || texts[root] === undefined) return null;
    const build = (path: string, seen: Set<string>, include?: ConfigInclude): ConfigNode => {
      const text = texts[path];
      const children: ConfigNode[] = [];
      if (text !== undefined && !seen.has(path)) {
        for (const found of configIncludes(text, path, (candidate) => paths.has(candidate))) {
          for (const child of found.paths) children.push(build(child, new Set([...seen, path]), found));
        }
      }
      return { path, include, children };
    };
    return build(root, new Set());
  }, [root, texts, paths]);

  const reached = useMemo(() => {
    const all = new Set<string>();
    const walk = (node: ConfigNode) => {
      all.add(node.path);
      node.children.forEach(walk);
    };
    if (tree) walk(tree);
    return all;
  }, [tree]);
  const profiles = useMemo(() => (root && texts[root] ? configProfiles(texts[root]) : []), [root, texts]);
  // A profile's parameters a run can take (its other settings choose an executor or containers: run profiles do that).
  const profileValues = useMemo(() => {
    if (!root || texts[root] === undefined) return new Map<string, { values: RunValue[]; code: string[] }>();
    const defaults = new Map(configParameters(texts[root], root).map((entry) => [entry.name, entry.value]));
    return new Map(
      profiles.map((profile) => {
        const own = profileParameters(texts, profile, root);
        const lookup = (name: string) => own.find((entry) => entry.name === name)?.value ?? defaults.get(name);
        return [profile, runValuesOf(own, lookup)];
      }),
    );
  }, [root, texts, profiles]);
  const others = configPaths.filter((path) => tree && !reached.has(path));
  const tests = others.filter(isTestConfig);
  const unused = others.filter((path) => !isTestConfig(path));

  const toggleWritten = async () => {
    if (written !== null) {
      setWritten(null);
      return;
    }
    try {
      setWritten(await workflowConfig());
    } catch {
      setFailed("N-WAVE's nextflow.config couldn't be written for the workflow (see the workflow check).");
    }
  };

  const fileRow = (path: string, note?: string) => (
    <div className="flex items-center gap-1">
      <button
        type="button"
        aria-pressed={shown === path}
        aria-label={`Config ${path}`}
        onClick={() => setShown((current) => (current === path ? null : path))}
        className={`flex min-w-0 flex-1 items-center gap-1 rounded-sm px-1 text-left text-xs ${shown === path ? "bg-nextflow-green/15" : "hover:bg-accent"}`}
      >
        <FileText className="h-3 w-3 shrink-0" aria-hidden />
        <span className="truncate font-mono">{path}</span>
        {note && <span className="ml-auto shrink-0 text-text-light">{note}</span>}
      </button>
    </div>
  );

  const renderNode = (node: ConfigNode): React.ReactNode => {
    const note = node.include?.profile
      ? `profile ${node.include.profile}`
      : node.include?.conditional
        ? "by a condition"
        : undefined;
    return (
      <li key={`${node.path}:${note ?? ""}`}>
        {fileRow(node.path, note)}
        {shown === node.path && texts[node.path] !== undefined && <Preview label={node.path} text={texts[node.path]} />}
        {node.children.length > 0 && <ul className="ml-3 space-y-0.5 border-l border-panel-border pl-1">{node.children.map(renderNode)}</ul>}
      </li>
    );
  };

  const flatList = (label: string, list: string[]) =>
    list.length > 0 && (
      <details>
        <summary className="cursor-pointer text-xs text-text-light">
          {label} ({list.length})
        </summary>
        <ul className="ml-3 space-y-0.5">
          {list.map((path) => (
            <li key={path}>
              {fileRow(path)}
              {shown === path && texts[path] !== undefined && <Preview label={path} text={texts[path]} />}
            </li>
          ))}
        </ul>
      </details>
    );

  // Test configs aren't read until they are opened.
  useEffect(() => {
    if (!shown || texts[shown] !== undefined) return;
    let cancelled = false;
    void readText(shown).then((text) => {
      if (!cancelled && text !== null) setTexts((current) => ({ ...current, [shown]: text }));
    });
    return () => {
      cancelled = true;
    };
  }, [shown, texts, readText]);

  return (
    <section aria-label="Configuration" className="space-y-1.5">
      <h3 className="flex items-center gap-1 text-xs font-semibold uppercase tracking-wide text-text-light">
        <Settings2 className="h-3.5 w-3.5" aria-hidden />
        Configuration
      </h3>
      <div className="space-y-1">
        <div className="flex items-center gap-1">
          <FileText className="h-3 w-3 shrink-0" aria-hidden />
          <span className="font-mono text-xs">nextflow.config</span>
          <span className="min-w-0 truncate text-xs text-text-light">
            {ownConfig ? "the project's own, with N-WAVE's changes: what runs and the export use" : "written by N-WAVE: what runs and the export use"}
          </span>
          <button type="button" className={`${SMALL_BUTTON} ml-auto shrink-0`} onClick={() => void toggleWritten()}>
            {written === null ? "Open" : "Close"}
          </button>
        </div>
        {written !== null && <Preview label="written nextflow.config" text={written} />}
        {carried && !ownConfig && <Carried carried={carried} />}
        {failed && (
          <p role="alert" className="text-xs text-danger">
            {failed}
          </p>
        )}
      </div>
      {configPaths.length > 0 && (
        <div>
          <button
            type="button"
            aria-expanded={importedOpen}
            aria-label="As imported"
            onClick={() => setImportedOpen((open) => !open)}
            className="flex w-full items-center gap-1 rounded-sm px-1 text-left text-xs hover:bg-accent"
          >
            {importedOpen ? <ChevronDown className="h-3 w-3" aria-hidden /> : <ChevronRight className="h-3 w-3" aria-hidden />}
            <span className="font-medium">As imported</span>
            <span className="ml-auto text-text-light">
              {configPaths.length} file{configPaths.length === 1 ? "" : "s"}
            </span>
          </button>
          {importedOpen && (
            <div className="mt-1 space-y-1.5">
              <p className="text-xs text-text-light">
                {ownConfig
                  ? "The project's own config, as imported. Runs and the export use it; what you change in N-WAVE (step settings, parameters, run profiles) comes after it."
                  : "The project's own config, kept as it is. Runs don't read it: the step settings N-WAVE could take from it are in the nodes, and what else it could carry is named above. All of it is in the config N-WAVE writes."}
              </p>
              {tree ? (
                <ul aria-label="Config files as included" className="space-y-0.5">
                  {renderNode(tree)}
                </ul>
              ) : root ? (
                <p className="text-xs text-text-light">Reading …</p>
              ) : null}
              {profiles.length > 0 && (
                <div className="space-y-0.5">
                  <p className="text-xs text-text-light">
                    Profiles. Their parameters can go into runs; how to run the steps (containers, a cluster) is a run
                    profile in the execution settings.
                  </p>
                  <ul aria-label="Profiles" className="space-y-0.5">
                    {profiles.map((profile) => {
                      const found = profileValues.get(profile);
                      const count = found?.values.length ?? 0;
                      return (
                        <li key={profile} className="flex items-center gap-1 text-xs">
                          <span className="font-mono">{profile}</span>
                          {count > 0 && (
                            <span className="text-text-light">
                              {count} parameter{count === 1 ? "" : "s"}
                              {found?.code.length ? `, ${found.code.length} as code` : ""}
                            </span>
                          )}
                          {count > 0 && onUseInRuns && (
                            <button
                              type="button"
                              className={`${SMALL_BUTTON} ml-auto`}
                              aria-label={`Use the profile ${profile}'s parameters in runs`}
                              onClick={() => setUsed(onUseInRuns(found?.values ?? [], `the profile ${profile}`))}
                            >
                              Use in runs
                            </button>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                  {used && (
                    <p role="status" className="text-xs text-nextflow-green">
                      {used}
                    </p>
                  )}
                </div>
              )}
              {flatList(root ? "Not included by nextflow.config" : "Config files", root ? unused : configPaths.filter((path) => !isTestConfig(path)))}
              {flatList("For nf-test", root ? tests : configPaths.filter(isTestConfig))}
            </div>
          )}
        </div>
      )}
    </section>
  );
};

export default ProjectConfiguration;
