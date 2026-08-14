# Phase 3 Specification: Codex-Powered Architecture Sync

Status: Ready for implementation  
Scope: Phase 3 only  
Depends on: Phase 1 project tabs and Phase 2 Architecture canvas  
Primary artifact root: `<project>/.muttslop/architecture/`

## 1. Purpose

Phase 3 replaces the Phase 2 fixture generator with a real, local architecture-sync pipeline. A user can open a project's **Architecture** tab, select **Sync**, and have Muttslop use that project's locally authenticated Codex installation to generate or incrementally update one Mermaid diagram representing the codebase.

This phase also establishes reusable local-agent infrastructure. Architecture is its first consumer, but provider discovery, health, process supervision, streaming, cancellation, and settings must not be coupled to Architecture so that future project tabs and product features can use the same infrastructure.

The result of a successful sync is:

- `.muttslop/architecture/architecture.mmd`: one valid Mermaid document for the codebase.
- `.muttslop/architecture/tracker.json`: a versioned snapshot of every eligible file hash and the committed diagram hash.

The sync is manual in this phase. There is no background watcher or automatic agent run.

## 2. Product context and fixed decisions

The following decisions are already made and are not implementation questions:

- Architecture is a project-scoped nested tab beneath an expandable project row in the sidebar.
- Project rows expand and collapse; selecting **Architecture** opens the Architecture workspace.
- Future sibling tabs may include Design, Spec, and Flows. Agent plumbing must therefore be reusable.
- The Architecture workspace and Mermaid canvas from Phase 2 remain the user-facing foundation.
- A project has one Architecture diagram, stored as one Mermaid file.
- First sync explores the entire eligible codebase.
- Later syncs hash the entire eligible codebase, then send only the change set as the agent's starting context. The agent may inspect related eligible files when the impact extends beyond those paths.
- Git-ignored content is excluded from scanning and must not be deliberately inspected by the agent.
- Codex runs locally using the user's existing Codex CLI installation and authentication.
- The application integrates through `@openai/codex-sdk`.
- Provider availability and health are visible and configurable in Settings.
- The model is inherited from the user's Codex configuration unless a future setting explicitly overrides it. Architecture must not hardcode a model name.

### 2.1 Existing implementation baseline

An implementer should begin from the Phase 1 and Phase 2 code already present:

- `app/src/lib/project-tabs.ts` owns the project-tab registry and currently registers Architecture.
- `app/src/App.tsx` owns persisted projects and the active `{ projectId, tabId }` selection. It keys `ArchitectureWorkspace` by project ID.
- `app/src/components/project-sidebar.tsx` renders expandable projects and nested project tabs. Selecting Architecture already closes the narrow/mobile drawer.
- `app/src/lib/architecture-artifacts.ts` defines `ArchitectureArtifact` and the current `ArchitectureArtifactSource` with `read`, `sync`, and `commit` methods. Its active implementation is an in-memory fixture cycling through valid, stale, invalid, and failed results.
- `app/src/components/architecture-workspace.tsx` already models loading, empty, syncing, ready, stale, invalid, and failed display states; validates a candidate before committing it; cancels with `AbortController`; and retains the last valid SVG.
- `app/src/components/architecture-canvas.tsx` dynamically imports Mermaid, uses strict security and the dark theme, parses before rendering, and supplies pan, wheel zoom, zoom controls, reset, and fit.
- Mermaid `11.16.1` and the Tauri store plugin are already dependencies. `npm run build` succeeds, with an accepted warning about large lazy Mermaid chunks.
- The Rust backend currently has no provider, scanner, or architecture commands. Its sample command is only `greet`, and current Tauri capabilities cover core, opener, and store functionality.
- The sidebar Settings button is currently presentation-only and has no workspace navigation.

Phase 3 should replace the fixture behind the established workspace rather than rebuild the canvas. The artifact source may be extended or split to support streamed jobs, but its read/validate/commit separation and last-known-good behavior must remain.

## 3. Goals

Phase 3 must:

1. Discover and health-check the user's local Codex installation without reading or storing credentials.
2. Add a reusable provider layer that can run, stream, and cancel local agent jobs.
3. Bridge the Tauri application to the Node-only Codex SDK through a packaged local worker.
4. Build a deterministic, gitignore-aware scanner and versioned file-hash tracker.
5. Generate a complete initial architecture diagram from an unfamiliar repository without framework-specific assumptions.
6. Incrementally update the diagram after added, modified, and deleted files without redoing full exploration when it is unnecessary.
7. Validate candidate output before replacing the last known-good diagram or tracker.
8. Surface progress, cancellation, provider problems, and recoverable failures in the existing Architecture workspace.
9. Work for Git and non-Git project folders.
10. Prove the worker and Codex integration in a packaged desktop build, not only the development server.

## 4. Non-goals

The following are outside Phase 3:

- Background file watching or automatic sync.
- Periodic architecture generation.
- Multiple architecture diagrams per project.
- Editing Mermaid source in Muttslop.
- Cloud-hosted agents or Muttslop-managed API keys.
- Providers other than Codex.
- Git commits, branches, pull requests, or repository mutation.
- Sending repository contents to a Muttslop server.
- Persisting or resuming Architecture agent conversations.
- Adding Design, Spec, or Flows tabs.
- Guaranteeing that every individual symbol appears in the diagram. The output is an architectural map, not an AST dump.

## 5. User experience

### 5.1 Settings: Providers

The existing Settings button must open a real Settings workspace. Settings is global application navigation and does not become a project tab.

The Providers section contains a Codex row inspired by the supplied provider-health design. It shows:

- Provider name and icon.
- Enabled toggle.
- Status indicator and status label.
- Resolved Codex CLI version.
- Authentication state, such as authenticated or not authenticated. An account identifier may be displayed only when the CLI returns a safe display value; it is not required.
- Executable selection: **Automatic** or **Custom path**.
- Last health-check time.
- Manual refresh action.
- Health-check interval in seconds, defaulting to `300`. A value of `0` disables background checks and relies on manual refresh.

The row expands and collapses to reveal its detailed settings. Provider state uses these user-facing categories:

- Disabled
- Checking
- Available
- Codex not found
- Authentication required
- Unsupported version
- Worker unavailable
- Unhealthy

Settings must never display, read, or persist access tokens, API keys, `auth.json`, browser cookies, or operating-system credential-store contents. When authentication is required, show a copyable `codex login` instruction and a refresh action. In-app login orchestration is not required in this phase.

Provider settings are persisted with the Tauri store plugin in a versioned settings document. Runtime health results may be cached for display but are not a source of truth.

Suggested persisted shape:

```json
{
  "schemaVersion": 1,
  "providers": {
    "codex": {
      "enabled": true,
      "executableMode": "automatic",
      "executablePath": null,
      "healthIntervalSeconds": 300,
      "modelOverride": null
    }
  }
}
```

`modelOverride` is reserved plumbing. The first UI may omit it and keep the value `null`.

### 5.2 Architecture workspace

The Phase 2 canvas remains full-size and retains its pan, zoom, fit, and reset behavior.

The fixture sync source is replaced by the real source. The workspace supports:

- **Sync** when no valid artifact exists.
- **Resync** when a valid artifact exists.
- **Cancel** while a job is active.
- A link to Provider Settings when Codex cannot run.
- A compact progress label while work is active.
- The last valid diagram remains visible during resync.

Progress is presented as high-level product stages, not raw chain-of-thought or unfiltered CLI output:

1. Scanning project
2. Checking for changes
3. Starting Codex
4. Exploring codebase or affected areas
5. Validating diagram
6. Saving architecture

If every eligible hash is unchanged, the sync ends after step 2, reports **Architecture is up to date**, does not start Codex, and does not rewrite either artifact.

Only one Architecture sync may run for a project at a time. For Phase 3, the provider manager may also enforce a single global agent-job queue to prevent several local Codex processes from competing for resources.

### 5.3 Empty, stale, and error behavior

- Missing or empty artifact directory: show the existing waiting-for-sync empty state.
- Valid diagram plus missing, invalid, or mismatched tracker: keep rendering the diagram, label it stale, and make the next operation a full sync.
- Changed files discovered during resync: keep rendering the current diagram and show syncing progress.
- Provider failure, cancellation, invalid agent output, invalid Mermaid, or save failure: retain the previous diagram and tracker, clear the running state, and show an actionable error.
- No prior valid diagram and a failed sync: return to the empty/error state.

## 6. System architecture

`@openai/codex-sdk` is a server-side Node.js library and cannot run inside the Tauri webview. The implementation must use this boundary:

```text
React webview
    -> typed Tauri commands and events
Rust backend
    -> provider registry, path validation, scanner, tracker, process supervisor
Versioned JSONL worker protocol over stdin/stdout
    -> packaged Node worker
@openai/codex-sdk
    -> exact locally resolved Codex CLI executable
User's existing Codex authentication and configuration
```

The frontend must not receive generic shell access and must not spawn processes directly.

### 6.1 Required layers

#### Agent provider contract

Introduce a provider-neutral contract owned by the application layer. Architecture depends on this contract, not on the Codex SDK.

Conceptual interface:

```ts
type AgentProviderId = "codex";

interface AgentProviderHealth {
  providerId: AgentProviderId;
  state:
    | "disabled"
    | "checking"
    | "available"
    | "not_found"
    | "authentication_required"
    | "unsupported_version"
    | "worker_unavailable"
    | "unhealthy";
  executablePath?: string;
  version?: string;
  authenticated?: boolean;
  checkedAt: string;
  message?: string;
}

interface AgentJobRequest {
  jobId: string;
  kind: string;
  workingDirectory: string;
  prompt: string;
  outputSchema: object;
  execution: {
    sandboxMode: "read-only";
    approvalPolicy: "never";
    networkAccessEnabled: false;
  };
}
```

The provider manager owns health checks, queuing, job start, streamed events, cancellation, timeouts, and worker recovery.

#### Rust backend

The Rust backend owns:

- Canonical project-root resolution.
- Enforcement that artifact reads and writes stay beneath the selected project.
- Gitignore-aware walking and streaming hashes.
- Tracker parsing, validation, diffing, and migrations.
- Artifact commit and recovery checks.
- Provider settings and health-check scheduling.
- Codex executable discovery and subprocess health commands.
- Worker lifecycle and JSONL protocol supervision.
- Tauri commands and safe progress events.

Do not expose a general-purpose `run_command` or arbitrary file-write command.

#### Local Node worker

The worker is a long-lived, app-supervised process. It:

- Loads the pinned `@openai/codex-sdk` version.
- Uses the exact CLI path supplied by the Rust provider through `codexPathOverride`.
- Starts a fresh Codex thread per Architecture sync.
- invokes `runStreamed` with an output schema and abort signal.
- Translates SDK events into the application worker protocol.
- Returns final structured output and usage metadata.
- Stops the active turn when cancellation is requested.

Architecture threads are intentionally not resumed. Each sync receives the current artifact and current diff, producing reproducible behavior without stale conversational context.

### 6.2 Worker packaging gate

Development-only reliance on a system Node process is not acceptable for release builds.

Use a platform-specific Tauri sidecar containing:

- A supported Node runtime.
- A bundled worker entrypoint.
- The pinned Codex SDK JavaScript.

The recommended packaging mechanism is a Node Single Executable Application (SEA), built for each shipped target and registered through Tauri's `externalBin` configuration. The Codex CLI itself is not embedded: the worker always receives the user's resolved local CLI path.

Before feature integration proceeds past the provider foundation, create a packaging proof that can:

1. Launch the worker from a packaged Tauri application with no `node` executable on `PATH`.
2. Exchange an initialize request and health response.
3. Load the SDK successfully.
4. Shut down without leaving a child process.

If SEA cannot support the SDK bundle on a shipped platform, replace the worker packaging mechanism before proceeding. Do not fall back silently to requiring a user-installed Node runtime.

### 6.3 Worker protocol

Use newline-delimited JSON on stdin/stdout. Every envelope includes a protocol version and request or job identifier.

Required requests:

- `initialize`: protocol negotiation, worker build, SDK version, CLI path.
- `health`: verifies the worker can load the SDK and accept the resolved path; it must not start a billable model turn.
- `start_job`: begins an agent job.
- `cancel_job`: aborts a matching job.
- `shutdown`: cleanly terminates the worker.

Required events:

- `ready`
- `job_accepted`
- `job_progress`
- `job_item`
- `job_usage`
- `job_completed`
- `job_failed`
- `job_cancelled`
- `worker_error`

Protocol requirements:

- Unknown protocol versions fail closed with an actionable compatibility error.
- Malformed messages terminate the affected job, not the application.
- Apply a maximum message size; start at 2 MiB and tune only with evidence.
- Stdout is protocol-only. Diagnostics go to stderr and application logs.
- Raw model reasoning is never forwarded to the frontend.
- On unexpected worker exit, fail the active job, restart the worker once, then mark it unhealthy if the restart fails.
- App exit and provider disable both terminate the worker and any descendant Codex process.

## 7. Local Codex provider

### 7.1 Executable discovery

Automatic discovery resolves `codex` from the user's environment without invoking a shell. A custom absolute executable path takes precedence when configured.

Discovery must:

- Canonicalize the result.
- Verify it is a file the process can execute.
- Invoke arguments directly, never through a shell-formatted command.
- Use the same resolved path for health checks and `codexPathOverride`.
- Keep the user environment available so Codex can locate its normal configuration and OS-backed credentials.

The SDK otherwise knows how to use its bundled CLI. That default is deliberately not used here because the product decision is to run the user's local Codex installation.

### 7.2 Health check

A Codex health check performs bounded, non-billable checks:

1. Provider is enabled.
2. Worker is runnable and its protocol is compatible.
3. CLI executable resolves.
4. `codex --version` succeeds within a timeout.
5. `codex login status` succeeds and reports an authenticated state.
6. CLI version is within the compatibility range tested for the pinned SDK/worker build.

The supported CLI range must be defined in one backend compatibility constant and covered by tests. Do not invent a range in UI code. Establish and record the initial tested range while building the worker against the pinned SDK.

Health checks never run a prompt. They are triggered at application start, manual refresh, provider-setting changes, before a job when cached health is missing or expired, and at the configured interval.

### 7.3 SDK configuration

For Architecture jobs:

```ts
const codex = new Codex({
  codexPathOverride: resolvedCodexPath
});

const thread = codex.startThread({
  workingDirectory: canonicalProjectRoot,
  sandboxMode: "read-only",
  approvalPolicy: "never",
  networkAccessEnabled: false,
  webSearchMode: "disabled",
  skipGitRepoCheck: !isGitRepository,
  model: configuredModelOverride ?? undefined
});
```

Use `runStreamed(prompt, { outputSchema, signal })`.

Do not pass an API key. Do not replace the process environment with a minimal custom map that drops the user's normal Codex home or credential-store access. If an environment override becomes necessary, merge only non-secret application values into the inherited environment.

Pin the SDK version in the lockfile. The initial implementation should validate the currently inspected `@openai/codex-sdk` `0.147.0` API surface, but upgrading or selecting another version requires rerunning protocol and packaged-worker tests.

## 8. Repository scanner

### 8.1 Inclusion rules

The scanner walks the canonical project root and hashes every eligible regular file. Use the Rust `ignore` crate or an equivalent walker with correct support for:

- Root and nested `.gitignore` files.
- Negated patterns.
- Standard Git exclude sources when available.
- Untracked but non-ignored files.
- Non-Git directories.

Always exclude:

- `.git/`
- `.muttslop/architecture/`
- Symlinks and junctions that escape the canonical project root
- The active worker's temporary files, if any exist beneath the project

Do not exclude a file merely because it is binary or large. Hashing is streamed, so every eligible file can participate in change detection without sending its contents through the frontend or worker protocol.

For non-Git projects, apply built-in safety exclusions for common VCS metadata and Muttslop's generated artifact directory, then include all other regular files.

All stored paths are project-relative, UTF-8 where representable, use `/` separators, never start with `/`, and never contain `..` components. Unsupported path encodings are reported as scan warnings and cannot be silently aliased to another path.

### 8.2 Hashing

Use BLAKE3 for streamed local change detection. Record the algorithm in the tracker so a future algorithm change can trigger a tracker migration or full scan.

Hash file bytes, not timestamps. Metadata may optimize user feedback but must not be authoritative. To avoid committing a mixed snapshot while files are actively changing:

- Read metadata before hashing.
- Stream the hash.
- Read metadata again.
- Retry once if size or modification identity changed.
- If it changes again, abort the sync with a **Project changed during scan; try again** result and preserve existing artifacts.

The scan is cancellable.

### 8.3 Diff classification

Compare the newly computed snapshot with the last valid tracker and classify paths as:

- Added
- Modified
- Deleted
- Unchanged

Identical hashes at different paths may be reported as a probable rename for agent context, but the tracker remains path-based and correctness must not depend on rename inference.

Changes to ignore rules naturally appear as additions or deletions because each resync enumerates the complete eligible file set.

## 9. Tracker contract

`tracker.json` is machine-owned, deterministic JSON. Use sorted path keys so diffs and diagnostics are stable.

Schema version 1:

```json
{
  "schemaVersion": 1,
  "hashAlgorithm": "blake3",
  "syncedAt": "2026-08-13T00:00:00.000Z",
  "generator": {
    "provider": "codex",
    "providerVersion": "0.0.0",
    "sdkVersion": "0.147.0",
    "model": null
  },
  "diagram": {
    "path": ".muttslop/architecture/architecture.mmd",
    "hash": "<blake3>"
  },
  "files": {
    "src/example.ts": {
      "hash": "<blake3>",
      "size": 1234
    }
  }
}
```

Requirements:

- Do not store the absolute project path.
- Do not store file contents.
- The diagram hash must match the committed Mermaid bytes.
- An unknown schema version, unknown hash algorithm, malformed path, duplicate normalized path, or diagram hash mismatch makes the tracker invalid.
- An invalid or missing tracker forces a full sync; it does not delete a valid diagram.
- The tracker advances only after valid agent output and successful artifact persistence.
- A no-change resync does not update `syncedAt` and does not rewrite the tracker.

## 10. Sync orchestration

### 10.1 Initial versus incremental sync

Treat the job as an initial sync when any of these is true:

- `architecture.mmd` is missing, empty, or invalid Mermaid.
- `tracker.json` is missing or invalid.
- The tracker's diagram hash does not match `architecture.mmd`.
- The tracker uses an unsupported schema or hash algorithm.

Initial flow:

1. Resolve and validate the selected project.
2. Health-check the Codex provider.
3. Scan and hash the complete eligible file set.
4. Start a fresh Codex job marked as an initial architecture generation.
5. Codex explores the eligible codebase and returns structured output.
6. Validate structured output and Mermaid syntax.
7. Commit diagram, then tracker.
8. Load the committed diagram into the existing canvas.

Incremental flow:

1. Resolve and validate the selected project and existing artifacts.
2. Health-check the Codex provider.
3. Scan and hash the complete eligible file set.
4. Diff it against the tracker.
5. If unchanged, stop without starting Codex.
6. Start a fresh Codex job with the current diagram and added, modified, deleted, and probable-renamed paths.
7. Codex starts with those paths, then inspects eligible importers, dependencies, routes, schemas, configuration, deploy boundaries, and other related files when required.
8. Validate and commit as in the initial flow.

Deleted paths include their prior hash and size because their contents no longer exist. File contents are not marshalled through React. Codex reads files directly from the read-only project working directory.

### 10.2 Concurrency and cancellation

- A job receives a UUID generated by the backend.
- Project-level locking prevents concurrent scans or commits for the same project.
- Cancellation propagates to the scanner or SDK `AbortSignal`, depending on the active stage.
- Cancellation is successful only after the child turn has stopped or a bounded termination timeout has elapsed.
- Cancelled jobs do not alter artifacts.
- Closing a project or navigating away does not automatically cancel; the job may continue and update the project-scoped state. App shutdown does cancel.

## 11. Architecture agent contract

### 11.1 Output schema

The agent returns structured data, not an artifact write:

```json
{
  "mermaid": "flowchart LR\n...",
  "summary": "Short description of the update",
  "inspectedFiles": ["relative/path"],
  "impactedAreas": ["area"],
  "warnings": ["warning"]
}
```

The JSON Schema must:

- Require all five fields.
- Set `additionalProperties` to `false`.
- Require strings in every array.
- Cap array lengths and individual string lengths.
- Cap Mermaid source to the worker protocol's safe payload budget.

`mermaid` contains exactly one Mermaid document and no Markdown fence. Muttslop, not the agent, writes the files.

### 11.2 Framework-neutral system instruction

The prompt must be stored as a versioned application asset and tested as a contract. It must not use Next.js, Astro, or another framework as the expected shape. It should convey the following instruction:

> You are an architecture cartographer maintaining one accurate Mermaid topology for an unfamiliar codebase. Derive the system's shape from repository evidence rather than assuming a framework. Discover entry points, runtime and deployment boundaries, user and external interfaces, routes or commands, major modules and components, services, security and authentication boundaries, data stores and flows, background work, integrations, configuration, build and operational boundaries. Include meaningful relationships and direction of flow. Abstract repetitive leaf-level details when needed for readability, but retain nodes that help an engineer or coding agent locate behavior and understand cross-boundary dependencies. Never invent components that the repository does not support, expose secret values, modify the repository, or deliberately inspect ignored content. Return one syntactically valid Mermaid document through the required schema.

Initial-sync additions:

- State explicitly that this is the first generation.
- Explore the full eligible codebase before concluding.
- Use repository-native discovery tools that honor ignore files.
- Reconcile all major architectural areas discovered, including non-web or non-application subsystems when present.

Incremental-sync additions:

- Provide the existing diagram and the normalized change set.
- Begin with every added, modified, and deleted path.
- Follow relationships outward when a change affects callers, consumers, registrations, routes, schemas, configuration, deployment, or shared contracts.
- Update every affected node and edge, including indirect effects.
- Preserve accurate unaffected areas and the diagram's stable organization.
- If a change cannot be reconciled, include a warning rather than inventing an answer.

The agent is finished only when:

- Every supplied changed path was inspected or explicitly accounted for as deletion, binary data, generated data, or an actionable warning.
- Related architectural impact was followed far enough to update affected nodes and edges.
- The result is one evidence-based, navigable diagram.
- The Mermaid source satisfies the output contract.

### 11.3 Diagram conventions

The agent may select the Mermaid diagram family that best represents the repository, but it must produce a single document supported by the Phase 2 renderer. Prefer a flowchart when the codebase has mixed runtime, module, route, and data-flow concerns.

The prompt should encourage:

- Stable, deterministic node identifiers derived from paths or architectural roles.
- Subgraphs for clear boundaries.
- Concise labels with paths or locations where they improve orientation.
- Directional edges with relationship labels when the meaning is not obvious.
- Architectural aggregation instead of thousands of leaf nodes.

Do not impose a fixed list of subgraphs. The repository determines the structure.

## 12. Validation and artifact commit

Candidate output must pass all checks before persistence:

1. Worker response matches the JSON Schema.
2. Mermaid source is non-empty, within the size cap, and has no Markdown fence.
3. Mermaid parses through the same Mermaid version and strict configuration used by the canvas.
4. Inspected paths are normalized for display; paths outside the project are discarded and logged.
5. The scan snapshot still represents stable files at the end of generation. At minimum, recheck changed-file metadata; if it changed during the run, mark the result stale and require another resync rather than claiming it is current.

Artifact writes are backend-only:

1. Create `.muttslop/architecture/` if needed.
2. Write and flush a temporary Mermaid file in that directory.
3. Compute its BLAKE3 hash.
4. Build the tracker using the completed scan and diagram hash.
5. Write and flush a temporary tracker.
6. Replace `architecture.mmd`.
7. Replace `tracker.json` last.

Replacing two files cannot be one portable filesystem transaction. Tracker-last ordering plus the stored diagram hash is the recovery mechanism. If a crash occurs between replacements, the next read detects the mismatch, renders a valid diagram if possible, labels it stale, and forces a full sync.

Use same-directory temporary files and platform-safe replace logic. Clean up abandoned temporary files on the next artifact read. On any validation failure, do not begin the commit.

## 13. Frontend integration

Replace the Phase 2 fixture source with a Tauri-backed source while retaining the artifact-source boundary where practical.

The frontend integration must support more than the existing one-shot `sync()` promise. Add typed job state or an event subscription for:

- Job identifier
- Current high-level stage
- Initial or incremental mode
- Change counts
- Safe progress message
- Completion
- Cancellation
- Typed failure code and user-facing recovery action

Project state remains keyed by project ID so switching projects cannot display another project's artifact or progress.

On application or tab load:

- Read the canonical artifact through Tauri.
- Validate/render it through the Phase 2 canvas.
- Read tracker status without running a full scan.
- Do not hash the repository automatically merely because the tab opened.

Manual Resync is the authoritative staleness check in Phase 3.

## 14. Tauri commands and events

Names may follow the repository's conventions, but the backend surface should be equivalent to:

- `get_provider_settings`
- `update_provider_settings`
- `refresh_provider_health`
- `get_provider_health`
- `read_architecture_artifact`
- `start_architecture_sync`
- `cancel_architecture_sync`
- `get_architecture_job`

Events:

- `provider-health-changed`
- `architecture-sync-progress`
- `architecture-sync-finished`

Commands that target a project accept its registered workspace identifier. If a path must cross the boundary during the current storage migration, the backend canonicalizes it and binds all subsequent operations to that canonical root. No artifact path is accepted from the frontend.

## 15. Security and privacy

- All Codex Architecture turns run with read-only sandboxing, approval policy `never`, networking disabled, and web search disabled.
- Muttslop performs repository writes itself only to the two documented artifact paths and temporary siblings.
- No generic shell or filesystem write bridge is exposed to React.
- CLI processes are invoked without a shell.
- Ignored paths and their contents are not placed in prompts, events, logs, or trackers.
- The agent prompt directs repository tools to honor ignore files and forbids deliberate ignored-file inspection.
- Secret values must never appear in the Mermaid artifact. Configuration mechanisms may be represented by name or role.
- Diagnostics are local, structured, and keyed by job ID. Do not log prompts, full source files, credentials, raw structured output, or model reasoning by default.
- Absolute project paths should not appear in tracker files and should be redacted from user-shareable diagnostics.
- Worker input size, output size, execution time, and shutdown time are bounded.
- Symlink and junction handling is based on canonical containment, not string prefixes.

The Codex sandbox provides defense in depth; it does not replace scanner, path, logging, and commit boundaries.

## 16. Failure handling

Every failure maps to a stable internal code and a concise recovery action.

Required cases:

| Failure | Behavior |
| --- | --- |
| Project path missing or inaccessible | Do not scan; ask the user to repair/remove the project entry. |
| Provider disabled | Link to Settings and preserve artifacts. |
| Codex CLI missing | Show resolved-path guidance and link to Settings. |
| Codex unauthenticated | Show `codex login` guidance; do not inspect auth files. |
| SDK/CLI incompatible | Block jobs, show both versions, and direct the user to update the configured CLI or app. |
| Worker launch/protocol failure | Restart once, then mark provider unhealthy. |
| Scan permission error | Name the relative path when safe; preserve artifacts. |
| Project mutates repeatedly during scan | Abort and ask the user to retry. |
| Agent timeout or SDK error | Cancel the turn, preserve artifacts, allow retry. |
| User cancellation | Stop work, preserve artifacts, return to idle. |
| Invalid structured output | Preserve artifacts and report generation failure. |
| Invalid Mermaid | Preserve the last valid canvas and report validation failure. |
| Commit failure | Preserve or recover the prior pair where possible; diagram-hash mismatch forces stale/full sync. |
| App crash mid-commit | Detect mismatch on next load; render valid diagram as stale and require full sync. |

Do not automatically retry a model turn because it may incur additional time or quota. A worker-process restart is not a model-turn retry.

## 17. Implementation plan

Phase 3 is implemented and verified in the following internal slices. These are not new user-facing phases; they reduce risk within the approved Phase 3.

### 3.0 Worker packaging proof

- Create the versioned JSONL worker skeleton.
- Bundle it into the selected Node-runtime sidecar.
- Launch and shut it down from a packaged Tauri build without system Node.
- Document the build command and target-specific output naming.
- Treat failure of this proof as a blocker for the remainder of Phase 3.

### 3.1 Reusable provider foundation and Settings

- Add provider-neutral types and registry.
- Add versioned provider settings persistence and migration.
- Implement Codex discovery, version, login-status, interval, and manual health checks.
- Build the Settings workspace and expandable Codex provider row.
- Implement worker lifecycle supervision with mock jobs.

### 3.2 Scanner, tracker, and artifact I/O

- Implement canonical project-root handling.
- Add gitignore-aware traversal and BLAKE3 streaming hashes.
- Add snapshot diffing and deterministic tracker serialization.
- Add artifact read, consistency state, temp cleanup, and tracker-last commit.
- Expose typed Tauri commands with fixture/mocked provider output.

### 3.3 Codex SDK job runner

- Pin and bundle the SDK.
- Pass the resolved local CLI path through `codexPathOverride`.
- Add structured output, streamed events, cancellation, and timeouts.
- Establish and test the CLI compatibility range.
- Verify a real read-only job in a temporary repository.

### 3.4 Architecture orchestration and prompt

- Add versioned initial and incremental prompts.
- Implement initial/full decision logic and no-change short-circuit.
- Provide current diagram and normalized change set.
- Validate the response and commit only on success.
- Sanitize progress and diagnostics.

### 3.5 Workspace integration

- Replace the fixture artifact source.
- Add real progress, cancel, no-change, stale, and provider-action states.
- Preserve the last good canvas throughout failures and resync.
- Verify project switching and mobile sidebar behavior remain correct.

### 3.6 Release verification

- Complete automated tests below.
- Test authenticated and unauthenticated local Codex states.
- Test a packaged application on every target intended for this release.
- Confirm no Node dependency, orphan processes, credential logging, or write access outside artifacts.

## 18. Expected code organization

Exact filenames may follow established conventions, but ownership should remain clear:

```text
app/
  agent-worker/
    src/
      protocol.ts
      codex-provider.ts
      main.ts
    package/build configuration
  src/
    components/
      settings-workspace.tsx
      codex-provider-settings.tsx
      architecture-workspace.tsx
    lib/
      agent-providers/
        types.ts
        client.ts
      architecture/
        artifacts.ts
        sync-client.ts
  src-tauri/
    src/
      providers/
        mod.rs
        codex.rs
        worker.rs
      architecture/
        mod.rs
        scanner.rs
        tracker.rs
        artifacts.rs
        jobs.rs
      commands/
        providers.rs
        architecture.rs
```

Shared protocol types must have one schema source or explicit contract tests across Rust and TypeScript to prevent silent drift.

Likely Rust dependencies include `ignore`, `blake3`, `thiserror`, and an async cancellation/process mechanism compatible with the existing Tauri runtime. Add dependencies only when their ownership is clear and versions are locked.

## 19. Test plan

### 19.1 Scanner and tracker unit tests

- Root `.gitignore`, nested ignores, negations, and untracked files.
- `.git` and generated Architecture artifact exclusion.
- Git and non-Git roots.
- Windows and POSIX path normalization.
- Added, modified, deleted, unchanged, and probable rename classification.
- Same bytes with changed timestamp remains unchanged.
- Binary and large file streaming hashes.
- Symlink/junction escape is skipped.
- File mutation during hashing retries and then fails safely.
- Cancellation during traversal.
- Deterministic tracker serialization.
- Unknown schema/algorithm and diagram-hash mismatch.
- Crash-recovery state where diagram was replaced but tracker was not.

### 19.2 Provider and worker tests

- Automatic and custom executable discovery.
- Disabled, missing, unauthenticated, healthy, incompatible, and timed-out health states.
- Interval `0` disables scheduled checks.
- Worker version negotiation and malformed/oversized message handling.
- SDK event translation with a mocked SDK.
- Cancellation propagates to the active run.
- Unexpected exit fails the job and restarts once.
- App shutdown leaves no worker or Codex child.
- No health check starts a model turn.
- The exact health-checked CLI path is passed to `codexPathOverride`.

### 19.3 Orchestration tests

- Empty project artifact state chooses initial sync.
- Missing or corrupt tracker chooses initial sync.
- Valid unchanged snapshot does not invoke the provider or rewrite files.
- Added, modified, and deleted paths reach the incremental prompt.
- Agent-reported impacted areas are accepted without trusting them for file writes.
- Invalid JSON, invalid schema, fenced Mermaid, oversized output, and Mermaid parse failure preserve prior artifacts.
- Commit success stores matching diagram and tracker hashes.
- Cancellation at scan, model, validation, and pre-commit stages preserves artifacts.
- Project changes during generation produce a stale result instead of a false up-to-date claim.

### 19.4 UI tests

- Settings navigation, expand/collapse, toggle, interval, path selection, refresh, and health states.
- Provider problems link from Architecture to Settings.
- All progress stages and cancel behavior.
- Last valid canvas remains during resync and recoverable errors.
- No-change completion.
- State isolation between two projects.
- Reload reads the committed artifact.
- Desktop and narrow/mobile layouts have no horizontal overflow.

### 19.5 End-to-end and manual verification

Use temporary fixtures covering at least:

- A frontend application.
- A service or CLI project with no web routes.
- A multi-package repository.
- A non-Git folder.

For each, verify initial generation is framework-neutral and useful for orientation. Modify a route/command, shared contract, authentication boundary, data layer, and build/deploy configuration in separate runs; confirm incremental updates follow indirect impact without erasing unrelated areas.

The release candidate must also pass:

- Real local Codex, authenticated.
- Real local Codex, unauthenticated.
- Custom executable path.
- Packaged Tauri app with `node` removed from `PATH`.
- App exit during an active job.
- Artifact directory without write permission.

## 20. Acceptance criteria

Phase 3 is complete only when all of the following are true:

1. Settings displays an expandable Codex provider with enablement, automatic/custom path, health interval, manual refresh, version, auth state, and last checked time.
2. No credential or secret is read, stored, logged, or required by Muttslop.
3. A packaged app launches the worker without requiring system Node.
4. The SDK uses the same local Codex executable that Settings health-checks.
5. Architecture sync runs read-only, with approvals, network, and web search disabled.
6. The first sync hashes all eligible files and generates one valid, useful Mermaid codebase map without assuming a framework.
7. `tracker.json` contains deterministic BLAKE3 entries for all eligible files and a matching diagram hash.
8. Gitignored files, `.git`, and generated Architecture artifacts do not enter the tracker or agent change context.
9. A no-change resync starts no Codex turn and rewrites no artifact.
10. Added, modified, and deleted files seed an incremental job, and the agent can inspect related eligible files to update indirect architectural effects.
11. A successful incremental sync updates the diagram and tracker together under the recovery contract.
12. Cancellation, worker failure, provider failure, invalid output, invalid Mermaid, and write failure never replace the last valid artifact pair.
13. A diagram/tracker mismatch is detected on reload, rendered safely when possible, marked stale, and repaired by a full sync.
14. Progress and errors are understandable without exposing raw reasoning or source contents.
15. Sync state remains isolated by project and the Phase 1 sidebar and Phase 2 canvas behaviors do not regress.
16. Automated scanner, tracker, worker, provider, orchestration, and UI tests pass.
17. A packaged end-to-end run with real local Codex passes on every platform shipped in the release.

## 21. Implementation references

- Codex SDK guide: <https://learn.chatgpt.com/docs/codex-sdk.md>
- Codex authentication guide: <https://learn.chatgpt.com/docs/auth>
- Codex TypeScript SDK source: <https://github.com/openai/codex/tree/main/sdk/typescript>
- Tauri sidecar documentation: <https://v2.tauri.app/develop/sidecar/>
- Node Single Executable Applications: <https://nodejs.org/api/single-executable-applications.html>
- Rust `ignore` crate: <https://docs.rs/ignore/>
- BLAKE3: <https://github.com/BLAKE3-team/BLAKE3>

These references guide implementation, but the contracts and acceptance criteria in this specification are the product requirements.
