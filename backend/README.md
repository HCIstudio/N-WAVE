# N-WAVE Backend

Express + TypeScript API for N-WAVE. It stores workflows in MongoDB, installs nf-core
components, runs Nextflow (a host binary or the `nextflow/nextflow` image, see the
[execution model](../README.md#how-workflow-execution-works)) and serves run logs and results.
Input files live on the workflow's nodes in the browser and travel with each run request.

## Development

Needs Node 22.12+, pnpm and MongoDB 7 ([CONTRIBUTING.md](../CONTRIBUTING.md) has the setup).

```bash
pnpm install
pnpm dev      # http://localhost:5001, hot reload (tsx watch)
pnpm build    # compile TypeScript
pnpm start    # run the compiled server
pnpm lint     # Biome
pnpm test     # Vitest (pnpm test:coverage for coverage)
```

Tests live next to the code as `*.test.ts`. Route tests use `supertest` against `createApp()`
(`src/app.ts`) with the Mongoose model mocked, so they need no database, Docker or Nextflow.
Environment variables are listed in the [root README](../README.md#configuration).

## API

All routes are under `/api`. Request bodies are validated with [zod](https://zod.dev) schemas
in `src/validation/schemas.ts`; invalid requests get `400` with `{ message, error, details }`.

| Route | Purpose |
| --- | --- |
| `GET/POST /workflows`, `GET/PUT/DELETE /workflows/:id`, `POST /workflows/:id/duplicate` | Saved and built-in workflows. |
| `GET/DELETE /workflows/:id/project-files`, `GET/PUT/DELETE /workflows/:id/project-files/<path>` | The other files of an imported project (`lib/`, `bin/`, …). |
| `POST /execute/execute` | Start a run; streams its output (first line `N-WAVE run: <id>`). Takes `resume` and a `runProfile`. |
| `POST /execute/cancel` | Cancel a run (`{ executionId }`). |
| `GET /execute/docker-status`, `/execute/nextflow-status`, `/execute/limits` | What this server can run, and its resource limits. |
| `GET /execute/runs?workflowId=` | Run history, newest first. |
| `GET /execute/runs/:id/log`, `/files`, `/results/<path>` | A run's log, result file list and result files. |
| `GET /execute/runs/:id/deletion`, `DELETE /execute/runs/:id` | What deleting a run would remove, and deleting it. |
| `GET /execute/runs/:id/tasks`, `/tasks/:hash/files`, `/tasks/:hash/output/<path>` | A run's tasks (from Nextflow's log) and the files each produced (`:hash` as Nextflow prints it, `ab/123456`). |
| `GET /execute/runs/:id/trace`, `/reports`, `/reports/:kind` | A run's trace, and Nextflow's execution report and timeline. |
| `GET /execute/runs/:id/monitor`, `/accesses`; `GET /execute/io-monitor` | What the I/O monitor recorded of a run, the file accesses by task, and whether the monitor can run here. |
| `GET/DELETE /execute/cache?workflowId=`, `GET/DELETE /execute/caches` | Size of a workflow's run cache, or of all, and clearing it. |
| `GET /nfcore/catalog`, `/nfcore/installed`; `POST /nfcore/install`, `/nfcore/uninstall` | The nf-core catalog and installed components. |
| `GET /nfcore/modules/source?id=`, `/nfcore/modules/files?id=` | A component's `main.nf`, or all its files (installed copy, else GitHub at the catalog commit). |
| `GET/POST /custom-nodes`, `DELETE /custom-nodes/:id` | Custom nodes and node packs. |
| `GET /pipelines`, `/pipelines/schema` | The nf-core pipelines with their releases, and a pipeline's parameter schema. |
| `GET /pipelines/workflow-file?name=&version=&path=` | A pipeline's `main.nf`, or a file under `workflows/` or `subworkflows/`, for the steps inside a Pipeline node (cached per release). |
| `GET/POST/DELETE /activity`, `GET /activity/summary`, `PUT /activity/settings` | Verbose mode's activity log: record events (only while it's on), read them by time (`from`, `to`) or marked test (`test`), clear it, and how long to keep them. |
| `GET/PUT /settings`, `PUT /settings/features` | Global Settings: the run defaults, and the feature switches with the ones the installation fixes (`NWAVE_FEATURES`, `NWAVE_FEATURES_FILE`; changing those gets `409`). |
| `GET /analysis`, `POST /analysis` | Analyse: which tools run here, and a workflow's script (`{ nextflowScript, files? }`) checked with nextflow lint and analysed with BioFlow-Insight, each in its own container without network; each tool's part says whether it ran (`{ status: "done", result }` or `{ status, reason }`). |
| `GET /analysis/bioflow`, `POST /analysis/bioflow` | BioFlow-Insight only (`bioflow/`); `503` when it isn't available. |

## Structure

- `src/controllers/`: request handlers
- `src/execution/`: setting up and starting runs (run folder, Nextflow command, resources,
  run profiles, the runner)
- `src/runs/`: run history, task events and run caches
- `src/monitor/`, `monitor/`: the I/O monitor: running it next to a run, reading what it recorded,
  and its image
- `src/activity/`, `src/settings/`: verbose mode's activity log; Global Settings
- `src/analysis/`, `bioflow/`: the workflow analysis: nextflow lint and BioFlow-Insight (its
  image and the JSON it returns, see `bioflow/README.md`)
- `src/nfcore/`, `src/pipelines/`: installing nf-core components; pipeline schemas and versions
- `src/workflows/`: built-in demos, import and materializing
- `src/validation/`, `src/models/`, `src/routes/`, `src/config/`, `src/utils/`
- `src/app.ts`: the Express app (used by the server and the tests); `src/server.ts`: entry point

## License

Apache License 2.0. See [`LICENSE`](../LICENSE) and [`NOTICE`](../NOTICE).
