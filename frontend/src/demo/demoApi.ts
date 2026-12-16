// Axios-compatible client used in the browser-only demo build.
//
// It exposes the same get/post/put/delete surface as the real axios instance in
// api.ts, but resolves requests against the in-browser demoStore instead of the
// backend. Call sites (HomePage, WorkflowPage, FileInputPanel, useExecution
// status) don't change — they still get `{ data }` responses and axios-shaped
// errors (`error.response.status`, `error.response.data.message`).

import { demoProjectFiles } from "./demoProjectFiles";
import { demoCustomNodes } from "./demoCustomNodes";
import { demoStore, DemoStoreError, type WorkflowPayload } from "./demoStore";
import { demoActivity } from "./demoActivity";
import type { ActivityEvent } from "../activity/activityEvents";
import { answerRecordedRun } from "./recordedRuns";

interface DemoResponse<T = unknown> {
  data: T;
  status: number;
}

/** An error shaped like an axios error so existing catch blocks keep working. */
class DemoApiError extends Error {
  response: {
    status: number;
    data: Record<string, unknown> & { message: string; error: string };
  };
  code: number;
  constructor(
    status: number,
    message: string,
    details?: Record<string, unknown>
  ) {
    super(message);
    this.name = "DemoApiError";
    this.code = status;
    this.response = { status, data: { ...details, message, error: message } };
  }
}

const ok = <T>(data: T, status = 200): Promise<DemoResponse<T>> =>
  Promise.resolve({ data, status });

const fail = (
  status: number,
  message: string,
  details?: Record<string, unknown>
): Promise<never> => Promise.reject(new DemoApiError(status, message, details));

// Normalize "/api/workflows" and "/workflows" to a common form, drop querystring.
const normalize = (url: string): string =>
  url.replace(/^\/?api/, "").replace(/\?.*$/, "").replace(/\/+$/, "") || "/";

/** Shown when the browser refuses to store more (localStorage or IndexedDB). */
export const STORAGE_FULL_MESSAGE =
  "The browser's storage for N-WAVE is full. Delete workflows you no longer need, or clear N-WAVE's storage in Global Settings.";

const isQuotaError = (error: unknown): boolean => {
  const name = (error as { name?: unknown } | null)?.name;
  return name === "QuotaExceededError" || name === "NS_ERROR_DOM_QUOTA_REACHED";
};

/** A store error as the axios-shaped error the backend would have sent. */
const failWith = (error: unknown): Promise<never> => {
  if (error instanceof DemoStoreError) {
    return fail(error.status, error.message, error.details);
  }
  if (isQuotaError(error)) return fail(507, STORAGE_FULL_MESSAGE);
  return fail(500, error instanceof Error ? error.message : "Demo store error");
};

const runStore = <T>(fn: () => T): Promise<DemoResponse<T>> => {
  try {
    return ok(fn());
  } catch (error) {
    return failWith(error);
  }
};

// The nf-core support (manifest building, catalog loading) is only needed
// when the library is used, so it is loaded on demand, outside the entry chunk.
const loadNfCore = () => import("./demoNfCore");

/** A pipeline's nextflow_schema.json, straight from GitHub. */
const fetchPipelineSchema = async (
  name: string,
  version: string,
): Promise<unknown> => {
  if (
    !/^[a-z0-9][a-z0-9_-]*$/.test(name) ||
    !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(version)
  ) {
    throw new DemoStoreError(400, "Invalid pipeline name or version");
  }
  const response = await fetch(
    `https://raw.githubusercontent.com/nf-core/${name}/${version}/nextflow_schema.json`,
  );
  if (response.status === 404) {
    throw new DemoStoreError(
      404,
      `nf-core/${name} ${version} has no nextflow_schema.json (check the pipeline name and version).`,
    );
  }
  if (!response.ok) {
    throw new Error(`Could not load the pipeline schema (HTTP ${response.status}).`);
  }
  return response.json();
};

/** A pipeline's workflow file (main.nf, workflows/, subworkflows/) from GitHub. */
const fetchPipelineWorkflowFile = async (name: string, version: string, file: string): Promise<string> => {
  if (
    !/^[a-z0-9][a-z0-9_-]*$/.test(name) ||
    !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(version) ||
    !/^(main\.nf|(workflows|subworkflows)\/[A-Za-z0-9_][A-Za-z0-9_./-]*\.nf)$/.test(file) ||
    file.split("/").includes("..")
  ) {
    throw new DemoStoreError(400, "Invalid pipeline file");
  }
  const response = await fetch(`https://raw.githubusercontent.com/nf-core/${name}/${version}/${file}`);
  if (response.status === 404) throw new DemoStoreError(404, `nf-core/${name} ${version} has no ${file}.`);
  if (!response.ok) throw new Error(`Could not load the pipeline's workflow (HTTP ${response.status}).`);
  return response.text();
};

/** runStore for async handlers: store errors become axios-shaped errors. */
const runAsync = <T>(fn: () => Promise<T>): Promise<DemoResponse<T>> =>
  fn().then((data) => ({ data, status: 200 }), failWith);

/** runStore for handlers that read or change the saved workflows. */
const runWorkflows = <T>(fn: () => T): Promise<DemoResponse<T>> =>
  runAsync(() => demoStore.transaction(fn));

const DEMO_SETTINGS_KEY = "nwave-demo-run-defaults";

/** The query of a URL, e.g. the activity log's filter. */
const queryOf = (url: string): Record<string, string> =>
  Object.fromEntries(new URLSearchParams(url.split("?")[1] ?? ""));

const demoRecording = (): boolean =>
  (readDemoFeatures() as { verbose?: unknown }).verbose === true;
const DEMO_FEATURES_KEY = "nwave-demo-features";

const readDemoFeatures = (): unknown => {
  try {
    return JSON.parse(localStorage.getItem(DEMO_FEATURES_KEY) ?? "null") ?? {};
  } catch {
    return {};
  }
};

const readDemoRunDefaults = (): unknown => {
  try {
    return JSON.parse(localStorage.getItem(DEMO_SETTINGS_KEY) ?? "null") ?? {};
  } catch {
    return {};
  }
};

const EXECUTION_DISABLED_MESSAGE =
  "Workflow execution is disabled in the hosted demo. Download the Docker version to run workflows for real. You can still build, edit, import and inspect the generated Nextflow script here.";

const demoApi = {
  get<T = unknown>(
    url: string,
    config?: { params?: Record<string, unknown> },
  ): Promise<DemoResponse<T>> {
    const path = normalize(url);
    // Runs: the examples' recorded runs.
    if (path === "/execute/runs" || path.startsWith("/execute/runs/")) {
      const query = {
        ...queryOf(url),
        ...Object.fromEntries(
          Object.entries(config?.params ?? {}).map(([key, value]) => [key, String(value)]),
        ),
      };
      return answerRecordedRun(path, query).then((answer) =>
        !answer
          ? fail(404, `No demo handler for GET ${path}`)
          : answer.status === 200
            ? ok(answer.data as T)
            : fail(answer.status, (answer.data as { message: string }).message),
      );
    }
    if (path === "/custom-nodes") {
      return ok(demoCustomNodes.list() as T);
    }
    if (path === "/nfcore/catalog") {
      return runAsync(
        async () => (await loadNfCore()).demoNfCore.catalog() as Promise<T>
      );
    }
    if (path === "/nfcore/installed") {
      return runAsync(
        async () => (await loadNfCore()).demoNfCore.installed() as Promise<T>
      );
    }
    if (path === "/nfcore/modules/files") {
      const id = new URL(url, "http://demo").searchParams.get("id") ?? "";
      return loadNfCore()
        .then(({ fetchNfCoreModuleFiles }) => fetchNfCoreModuleFiles(id))
        .then(
          (files) => ok({ id, files } as T),
          (error: unknown) =>
            fail(404, error instanceof Error ? error.message : String(error))
        );
    }
    if (path === "/nfcore/modules/source") {
      const id = new URL(url, "http://demo").searchParams.get("id") ?? "";
      return loadNfCore()
        .then(({ fetchNfCoreModuleSource, fetchNfCoreModuleMeta }) =>
          Promise.all([
            fetchNfCoreModuleSource(id),
            fetchNfCoreModuleMeta(id),
          ]),
        )
        .then(
        ([source, meta]) => ok({ id, source, ...(meta ? { meta } : {}) } as T),
        (error: unknown) =>
          fail(404, error instanceof Error ? error.message : String(error))
      );
    }
    if (path === "/pipelines") {
      // Straight from nf-co.re; the Pipeline panel copes when it can't be read.
      return runAsync(async () => {
        const { PIPELINES_URL, parsePipelinesJson } = await import(
          "../registry/pipelines/catalog"
        );
        const response = await fetch(PIPELINES_URL);
        if (!response.ok) {
          throw new DemoStoreError(
            502,
            `Could not load the list of nf-core pipelines (HTTP ${response.status}).`,
          );
        }
        return { pipelines: parsePipelinesJson(await response.json()) } as T;
      });
    }
    if (path === "/pipelines/workflow-file") {
      const query = new URL(url, "http://demo").searchParams;
      return runAsync(
        async () =>
          ({
            path: query.get("path"),
            source: await fetchPipelineWorkflowFile(
              query.get("name") ?? "",
              query.get("version") ?? "",
              query.get("path") ?? "",
            ),
          }) as T,
      );
    }
    if (path === "/pipelines/schema") {
      const query = new URL(url, "http://demo").searchParams;
      return runAsync(
        async () =>
          ({
            name: query.get("name"),
            version: query.get("version"),
            schema: await fetchPipelineSchema(
              query.get("name") ?? "",
              query.get("version") ?? "",
            ),
          }) as T
      );
    }
    if (path === "/workflows") {
      return runWorkflows(() => demoStore.list() as T);
    }
    const workflowMatch = path.match(/^\/workflows\/([^/]+)$/);
    if (workflowMatch) {
      return runWorkflows(() => {
        const workflow = demoStore.get(decodeURIComponent(workflowMatch[1]));
        if (!workflow) throw new DemoStoreError(404, "Workflow not found");
        return workflow as T;
      });
    }

    // No backend runtime in the demo, so Docker/Nextflow are simply unavailable.
    // Returning the same shape as the real endpoints keeps the settings UI happy
    // (it shows "unavailable") without firing a request that would 404.
    if (path === "/execute/docker-status") {
      return ok({
        dockerAvailable: false,
        error: EXECUTION_DISABLED_MESSAGE,
      } as T);
    }
    if (path === "/execute/nextflow-status") {
      return ok({
        nextflowAvailable: false,
        dockerNextflowAvailable: false,
        error: EXECUTION_DISABLED_MESSAGE,
      } as T);
    }

    if (path === "/execute/io-monitor") {
      return ok({
        available: false,
        reason: "The browser demo can't run workflows, so it can't monitor them.",
        image: "",
        imagePresent: false,
      } as T);
    }
    if (path === "/execute/caches") {
      return ok({ bytes: 0, folders: 0 } as T);
    }
    if (path === "/settings") {
      return ok({
        runDefaults: readDemoRunDefaults(),
        features: readDemoFeatures(),
        lockedFeatures: [],
      } as T);
    }
    if (path === "/health") {
      return ok({ ok: true } as T);
    }
    // Verbose mode's activity log, kept in this browser.
    if (path === "/activity") {
      return runStore(() => ({ events: demoActivity.list(queryOf(url)) }) as T);
    }
    if (path === "/activity/summary") {
      return runStore(() => demoActivity.summary(demoRecording()) as T);
    }

    return fail(404, `No demo handler for GET ${path}`);
  },

  post<T = unknown>(url: string, data?: unknown): Promise<DemoResponse<T>> {
    const path = normalize(url);

    if (path === "/workflows") {
      // Callers send the same bodies the real API validates.
      return runWorkflows(() => demoStore.create(data as WorkflowPayload) as T);
    }
    const duplicateMatch = path.match(/^\/workflows\/([^/]+)\/duplicate$/);
    if (duplicateMatch) {
      const id = decodeURIComponent(duplicateMatch[1]);
      return runWorkflows(() => demoStore.duplicate(id)).then(async (answer) => {
        // The copy gets the project's files too.
        const copyId = (answer.data as { _id?: string } | undefined)?._id;
        if (copyId) await demoProjectFiles.copy(id, copyId);
        return answer as DemoResponse<T>;
      });
    }

    if (path === "/nfcore/install" || path === "/nfcore/uninstall") {
      const id = (data as { id?: unknown } | undefined)?.id;
      if (typeof id !== "string" || id.trim() === "") {
        return fail(400, "Module id is required");
      }
      return runAsync(async () => {
        const { demoNfCore } = await loadNfCore();
        return (path === "/nfcore/install"
          ? demoNfCore.install(id.trim())
          : demoNfCore.uninstall(id.trim())) as Promise<T>;
      });
    }

    if (path === "/custom-nodes") {
      // Saving a custom node also updates the workflows that use it.
      return runWorkflows(
        () =>
          demoCustomNodes.save(
            (data as { node: Parameters<typeof demoCustomNodes.save>[0] }).node
          ) as T
      );
    }

    // Execution can't run in a static, backend-less demo.
    if (path === "/execute/execute") {
      return fail(501, EXECUTION_DISABLED_MESSAGE);
    }
    if (path === "/activity") {
      const events = (data as { events?: unknown } | undefined)?.events;
      if (!Array.isArray(events)) return fail(400, "events is required");
      return runStore(
        () => ({ recorded: demoActivity.record(events as ActivityEvent[], demoRecording()) }) as T,
      );
    }
    // Cancelling a (non-existent) run is a harmless no-op.
    if (path === "/execute/cancel") {
      return ok({ message: "No active execution in demo mode" } as T);
    }
    return fail(404, `No demo handler for POST ${path}`);
  },

  put<T = unknown>(url: string, data?: unknown): Promise<DemoResponse<T>> {
    const path = normalize(url);
    // The run defaults are kept in this browser (there is no server to share them).
    if (path === "/settings") {
      const runDefaults = (data as { runDefaults?: unknown } | undefined)?.runDefaults;
      if (!runDefaults || typeof runDefaults !== "object") {
        return fail(400, "runDefaults is required");
      }
      return runStore(() => {
        localStorage.setItem(DEMO_SETTINGS_KEY, JSON.stringify(runDefaults));
        return { runDefaults } as T;
      });
    }
    // So are the feature switches; nothing is fixed by an installation here.
    if (path === "/settings/features") {
      const features = (data as { features?: unknown } | undefined)?.features;
      if (!features || typeof features !== "object") {
        return fail(400, "features is required");
      }
      return runStore(() => {
        localStorage.setItem(DEMO_FEATURES_KEY, JSON.stringify(features));
        return { features, lockedFeatures: [] } as T;
      });
    }
    if (path === "/activity/settings") {
      const settings = (data as { activityLog?: { retentionDays?: number | null } } | undefined)
        ?.activityLog;
      if (!settings) return fail(400, "activityLog is required");
      return runStore(() => {
        demoActivity.saveSettings(settings.retentionDays ?? null);
        return { activityLog: { retentionDays: settings.retentionDays ?? null } } as T;
      });
    }
    const workflowMatch = path.match(/^\/workflows\/([^/]+)$/);
    if (workflowMatch) {
      return runWorkflows(
        () =>
          demoStore.update(
            decodeURIComponent(workflowMatch[1]),
            data as WorkflowPayload
          ) as T
      );
    }
    return fail(404, `No demo handler for PUT ${path}`);
  },

  delete<T = unknown>(url: string): Promise<DemoResponse<T>> {
    const path = normalize(url);
    if (path === "/activity") {
      return runStore(() => {
        demoActivity.clear();
        return { cleared: true } as T;
      });
    }
    const workflowMatch = path.match(/^\/workflows\/([^/]+)$/);
    if (workflowMatch) {
      const id = decodeURIComponent(workflowMatch[1]);
      return runWorkflows(() => {
        demoStore.remove(id);
        return { message: "Workflow deleted successfully" } as T;
      }).then(async (answer) => {
        // Its project's files go with it.
        await demoProjectFiles.remove(id);
        return answer;
      });
    }
    const customNodeMatch = path.match(/^\/custom-nodes\/([^/]+)$/);
    if (customNodeMatch) {
      const id = decodeURIComponent(customNodeMatch[1]);
      return runWorkflows(() => {
        const workflows = demoCustomNodes.remove(id);
        if (!workflows) throw new DemoStoreError(404, "Custom node not found");
        return { id, updatedWorkflows: workflows.length, workflows } as T;
      });
    }
    return fail(404, `No demo handler for DELETE ${path}`);
  },
};

export default demoApi;
