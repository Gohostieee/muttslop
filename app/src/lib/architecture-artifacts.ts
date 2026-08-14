import { invoke } from "@tauri-apps/api/core"
import { listen, type UnlistenFn } from "@tauri-apps/api/event"

import type { Workspace } from "@/lib/workspace-storage"

export type ArchitectureStage =
  | "scanning"
  | "checking_changes"
  | "starting_codex"
  | "exploring"
  | "validating"
  | "saving"
  | "complete"

export type ArchitectureArtifact = {
  id: string
  source: string
  generatedAt: string
  label: string
  stale: boolean
  jobId?: string
  unchanged?: boolean
}

export type ArchitectureActivity = {
  id: string
  kind: string
  status: "running" | "completed" | "failed"
  message: string
  occurredAt: string
}

export type ArchitectureJob = {
  jobId: string
  projectId: string
  status: "running" | "awaiting_validation" | "completed" | "failed" | "cancelled"
  stage: ArchitectureStage
  mode?: "initial" | "incremental"
  changes?: { added: number; modified: number; deleted: number }
  message: string
  activity: ArchitectureActivity[]
  artifact?: ArchitectureArtifact
  errorCode?: string
}

export class ArchitectureSyncError extends Error {
  constructor(message: string, readonly code = "sync_failed") {
    super(message)
    this.name = "ArchitectureSyncError"
  }
}

export interface ArchitectureArtifactSource {
  read(project: Workspace, signal?: AbortSignal): Promise<ArchitectureArtifact | null>
  sync(
    project: Workspace,
    signal?: AbortSignal,
    onProgress?: (job: ArchitectureJob) => void,
    forceFullSync?: boolean,
  ): Promise<ArchitectureArtifact>
  commit(projectId: string, artifact: ArchitectureArtifact): Promise<void>
}

function target(project: Workspace) {
  return { projectId: project.id, path: project.path }
}

function abortError() {
  const error = new Error("Architecture sync cancelled")
  error.name = "AbortError"
  return error
}

class TauriArchitectureArtifactSource implements ArchitectureArtifactSource {
  async read(project: Workspace, signal?: AbortSignal) {
    if (signal?.aborted) throw abortError()
    return invoke<ArchitectureArtifact | null>("read_architecture_artifact", {
      target: target(project),
    })
  }

  async sync(project: Workspace, signal?: AbortSignal, onProgress?: (job: ArchitectureJob) => void, forceFullSync = false) {
    if (!("__TAURI_INTERNALS__" in window)) {
      throw new ArchitectureSyncError("Architecture sync is available in the Muttslop desktop app.", "desktop_required")
    }
    let unlisten: UnlistenFn | undefined
    let jobId: string | undefined
    try {
      unlisten = await listen<ArchitectureJob>("architecture-sync-progress", ({ payload }) => {
        if (!jobId || payload.jobId === jobId) onProgress?.(payload)
      })
      const started = await invoke<ArchitectureJob>("start_architecture_sync", {
        target: target(project),
        forceFullSync,
      })
      jobId = started.jobId
      onProgress?.(started)
      const cancel = () => void invoke("cancel_architecture_sync", { jobId }).catch(() => undefined)
      signal?.addEventListener("abort", cancel, { once: true })
      if (signal?.aborted) cancel()
      try {
        for (;;) {
          const job = await invoke<ArchitectureJob>("get_architecture_job", { jobId })
          onProgress?.(job)
          if (job.status === "awaiting_validation" || job.status === "completed") {
            if (!job.artifact) throw new ArchitectureSyncError("Architecture job completed without an artifact.")
            return job.artifact
          }
          if (job.status === "cancelled") throw abortError()
          if (job.status === "failed") throw new ArchitectureSyncError(job.message, job.errorCode)
          await new Promise((resolve) => window.setTimeout(resolve, 250))
        }
      } finally {
        signal?.removeEventListener("abort", cancel)
      }
    } catch (error) {
      if (error instanceof ArchitectureSyncError || (error instanceof Error && error.name === "AbortError")) throw error
      throw new ArchitectureSyncError(typeof error === "string" ? error : error instanceof Error ? error.message : "Architecture sync failed.")
    } finally {
      unlisten?.()
    }
  }

  async commit(_projectId: string, artifact: ArchitectureArtifact) {
    if (artifact.unchanged || !artifact.jobId) return
    await invoke("commit_architecture_candidate", { jobId: artifact.jobId })
  }
}

export const architectureArtifactSource: ArchitectureArtifactSource = new TauriArchitectureArtifactSource()
