import { useCallback, useEffect, useRef, useState } from "react"
import { Activity, AlertCircle, Brain, CheckCircle2, Clock3, Network, RefreshCw, TriangleAlert, X } from "lucide-react"

import { ArchitectureCanvas } from "@/components/architecture-canvas"
import { AgentActivity } from "@/components/ui/agent-activity"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { SidebarTrigger } from "@/components/ui/sidebar"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Spinner } from "@/components/ui/spinner"
import {
  getProviderSettings,
  listCodexModels,
  updateProviderSettings,
  type CodexModel,
  type CodexProviderSettings,
} from "@/lib/agent-providers"
import {
  ArchitectureSyncError,
  architectureArtifactSource,
  type ArchitectureArtifact,
  type ArchitectureJob,
} from "@/lib/architecture-artifacts"
import type { Workspace } from "@/lib/workspace-storage"

type ArchitectureStatus = "loading" | "empty" | "syncing" | "ready" | "stale" | "invalid" | "failed"

const STATUS_LABELS: Record<ArchitectureStatus, string> = {
  loading: "Loading", empty: "Not synced", syncing: "Syncing", ready: "Up to date",
  stale: "Stale", invalid: "Invalid diagram", failed: "Sync failed",
}

const REASONING_LABELS: Record<string, string> = {
  minimal: "Minimal",
  low: "Low",
  medium: "Medium",
  high: "High",
  xhigh: "Extra High",
  max: "Max",
  ultra: "Ultra",
}

function StatusBadge({ status }: { status: ArchitectureStatus }) {
  const destructive = status === "invalid" || status === "failed"
  return (
    <Badge variant={destructive ? "destructive" : "outline"}>
      {status === "loading" || status === "syncing" ? <Spinner className="size-3" /> : status === "ready" ? <CheckCircle2 className="text-emerald-500" /> : status === "stale" ? <Clock3 className="text-amber-500" /> : destructive ? <AlertCircle /> : null}
      {STATUS_LABELS[status]}
    </Badge>
  )
}

function CanvasBackdrop({ children }: { children: React.ReactNode }) {
  return (
    <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden bg-muted/15">
      <div className="pointer-events-none absolute inset-0 opacity-40" aria-hidden="true" style={{ backgroundImage: "radial-gradient(circle, color-mix(in oklab, var(--muted-foreground) 24%, transparent) 1px, transparent 1px)", backgroundSize: "22px 22px" }} />
      {children}
    </div>
  )
}

export function ArchitectureWorkspace({ project, onOpenSettings }: { project: Workspace; onOpenSettings: () => void }) {
  const operationRef = useRef(0)
  const syncControllerRef = useRef<AbortController | null>(null)
  const [committedArtifact, setCommittedArtifact] = useState<ArchitectureArtifact | null>(null)
  const [candidateArtifact, setCandidateArtifact] = useState<ArchitectureArtifact | null>(null)
  const [status, setStatus] = useState<ArchitectureStatus>("loading")
  const [message, setMessage] = useState<string | null>(null)
  const [progress, setProgress] = useState<ArchitectureJob | null>(null)
  const [providerAction, setProviderAction] = useState(false)
  const [confirmFullSync, setConfirmFullSync] = useState(false)
  const [models, setModels] = useState<CodexModel[]>([])
  const [providerSettings, setProviderSettings] = useState<CodexProviderSettings | null>(null)
  const [pickerBusy, setPickerBusy] = useState(true)
  const [pickerError, setPickerError] = useState<string | null>(null)
  const [activityOpen, setActivityOpen] = useState(true)

  useEffect(() => {
    let active = true
    void Promise.all([getProviderSettings(), listCodexModels()])
      .then(([document, catalog]) => {
        if (!active) return
        setProviderSettings(document.providers.codex)
        setModels(catalog)
      })
      .catch((cause: unknown) => {
        if (active) setPickerError(typeof cause === "string" ? cause : cause instanceof Error ? cause.message : "Codex models could not be loaded.")
      })
      .finally(() => { if (active) setPickerBusy(false) })
    return () => { active = false }
  }, [])

  useEffect(() => {
    const operation = ++operationRef.current
    const controller = new AbortController()
    setCommittedArtifact(null); setCandidateArtifact(null); setStatus("loading"); setMessage(null); setConfirmFullSync(false)
    void architectureArtifactSource.read(project, controller.signal)
      .then((artifact) => {
        if (operationRef.current !== operation) return
        setCommittedArtifact(artifact)
        setStatus(artifact ? (artifact.stale ? "stale" : "ready") : "empty")
      })
      .catch((error: unknown) => {
        if (error instanceof Error && error.name === "AbortError") return
        if (operationRef.current !== operation) return
        setStatus("failed")
        setMessage(error instanceof Error ? error.message : "The saved architecture could not be loaded.")
      })
    return () => { controller.abort(); syncControllerRef.current?.abort() }
  }, [project])

  async function syncArchitecture(forceFullSync = false) {
    const operation = ++operationRef.current
    syncControllerRef.current?.abort()
    const controller = new AbortController()
    syncControllerRef.current = controller
    setStatus("syncing"); setMessage(null); setProviderAction(false); setProgress(null); setActivityOpen(true)
    try {
      const artifact = await architectureArtifactSource.sync(project, controller.signal, setProgress, forceFullSync)
      if (operationRef.current !== operation) return
      if (artifact.unchanged) {
        setCommittedArtifact(artifact); setStatus(artifact.stale ? "stale" : "ready")
        setMessage(null); setProgress(null); setConfirmFullSync(true)
      } else setCandidateArtifact(artifact)
    } catch (error: unknown) {
      if (operationRef.current !== operation) return
      setProgress(null)
      if (error instanceof Error && error.name === "AbortError") {
        setStatus(committedArtifact ? (committedArtifact.stale ? "stale" : "ready") : "empty")
        setMessage("Architecture sync cancelled.")
        return
      }
      setStatus("failed")
      setMessage(error instanceof Error ? error.message : "The architecture sync did not finish.")
      setProviderAction(error instanceof ArchitectureSyncError && ["authentication_required", "worker_unavailable", "desktop_required", "sync_failed"].includes(error.code))
    }
  }

  async function savePicker(next: CodexProviderSettings) {
    const previous = providerSettings
    setProviderSettings(next)
    setPickerBusy(true)
    setPickerError(null)
    try {
      const document = await updateProviderSettings(next)
      setProviderSettings(document.providers.codex)
    } catch (cause) {
      setProviderSettings(previous)
      setPickerError(typeof cause === "string" ? cause : cause instanceof Error ? cause.message : "The Codex selection could not be saved.")
    } finally {
      setPickerBusy(false)
    }
  }

  const handleRendered = useCallback((artifactId: string) => {
    const artifact = candidateArtifact?.id === artifactId ? candidateArtifact : committedArtifact?.id === artifactId ? committedArtifact : null
    if (!artifact) return
    if (candidateArtifact?.id === artifactId) {
      setProgress((current) => current ? { ...current, stage: "saving", message: "Saving architecture" } : current)
      void architectureArtifactSource.commit(project.id, artifact)
        .then(() => { setCommittedArtifact(artifact); setCandidateArtifact(null); setProgress(null); setStatus(artifact.stale ? "stale" : "ready") })
        .catch((error: unknown) => { setCandidateArtifact(null); setProgress(null); setStatus("failed"); setMessage(error instanceof Error ? error.message : "The architecture could not be saved.") })
      return
    }
    setStatus(artifact.stale ? "stale" : "ready")
  }, [candidateArtifact, committedArtifact, project.id])

  const handleRenderError = useCallback((artifactId: string) => {
    if (candidateArtifact?.id !== artifactId && committedArtifact?.id !== artifactId) return
    if (candidateArtifact?.id === artifactId) setCandidateArtifact(null)
    setStatus("invalid")
    setMessage("Mermaid could not parse the generated diagram. The last valid map has been kept.")
  }, [candidateArtifact, committedArtifact])

  const displayArtifact = candidateArtifact ?? committedArtifact
  const hasCommittedDiagram = committedArtifact !== null
  const isSyncing = status === "syncing"
  const selectedModel = models.find((model) => model.model === providerSettings?.modelOverride)
    ?? models.find((model) => model.isDefault)
    ?? models[0]
  const supportedEfforts = selectedModel?.supportedReasoningEfforts ?? []
  const selectedEffort = supportedEfforts.some((effort) => effort.reasoningEffort === providerSettings?.reasoningEffort)
    ? providerSettings?.reasoningEffort ?? undefined
    : selectedModel?.defaultReasoningEffort

  function selectModel(modelId: string) {
    if (!providerSettings) return
    const model = models.find((item) => item.model === modelId)
    if (!model) return
    const currentEffort = providerSettings.reasoningEffort
    const reasoningEffort = model.supportedReasoningEfforts.some((effort) => effort.reasoningEffort === currentEffort)
      ? currentEffort
      : model.defaultReasoningEffort
    void savePicker({ ...providerSettings, modelOverride: model.model, reasoningEffort })
  }

  function selectReasoning(reasoningEffort: string) {
    if (!providerSettings || !selectedModel) return
    void savePicker({ ...providerSettings, modelOverride: selectedModel.model, reasoningEffort })
  }

  return (
    <section className="flex min-h-0 flex-1 flex-col">
      <header className="flex h-12 shrink-0 items-center gap-2 border-b px-3">
        <SidebarTrigger className="md:hidden" aria-label="Open sidebar" />
        <div className="flex min-w-0 items-center gap-2 text-sm"><span className="truncate font-medium">{project.name}</span><span className="text-muted-foreground" aria-hidden="true">/</span><span className="truncate text-muted-foreground">Architecture</span></div>
        <div className="ml-auto flex items-center gap-2">
          <div className="hidden sm:block" aria-live="polite"><StatusBadge status={status} /></div>
          {pickerError ? <AlertCircle className="size-4 text-destructive" aria-label={pickerError} /> : null}
          <Select value={selectedModel?.model ?? ""} onValueChange={selectModel} disabled={isSyncing || pickerBusy || !selectedModel}>
            <SelectTrigger size="sm" className="max-w-40" aria-label="Codex model">
              {pickerBusy && !selectedModel ? <Spinner className="size-3.5" /> : null}
              <SelectValue placeholder="Model">{selectedModel?.displayName}</SelectValue>
            </SelectTrigger>
            <SelectContent align="end" position="popper" className="min-w-64">
              {models.map((model) => (
                <SelectItem key={model.id} value={model.model} className="py-2">
                  <span className="flex min-w-0 flex-col items-start">
                    <span className="font-medium">{model.displayName}</span>
                    <span className="max-w-52 truncate text-xs text-muted-foreground">{model.description}</span>
                  </span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={selectedEffort ?? ""} onValueChange={selectReasoning} disabled={isSyncing || pickerBusy || !selectedEffort}>
            <SelectTrigger size="sm" aria-label="Reasoning effort">
              <Brain className="size-3.5 text-muted-foreground" />
              <SelectValue>{selectedEffort ? REASONING_LABELS[selectedEffort] ?? selectedEffort : "Reasoning"}</SelectValue>
            </SelectTrigger>
            <SelectContent align="end" position="popper">
              {supportedEfforts.map((effort) => (
                <SelectItem key={effort.reasoningEffort} value={effort.reasoningEffort} title={effort.description}>
                  {REASONING_LABELS[effort.reasoningEffort] ?? effort.reasoningEffort}
                  {effort.reasoningEffort === selectedModel.defaultReasoningEffort ? <span className="text-xs text-muted-foreground">Default</span> : null}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {isSyncing ? <Button size="sm" variant="outline" onClick={() => syncControllerRef.current?.abort()}><X />Cancel</Button> : <Button size="sm" onClick={() => void syncArchitecture()} disabled={status === "loading" || pickerBusy}><RefreshCw />{committedArtifact ? "Resync" : "Sync"}</Button>}
        </div>
      </header>
      <CanvasBackdrop>
        {displayArtifact ? <div className="absolute inset-0"><ArchitectureCanvas artifactId={displayArtifact.id} source={displayArtifact.source} onRendered={handleRendered} onRenderError={handleRenderError} /></div> : status === "loading" || status === "syncing" ? (
          <div className="relative flex flex-col items-center gap-3 text-sm text-muted-foreground"><Spinner className="size-5" /><span>{status === "loading" ? "Checking for a map…" : progress?.message ?? "Starting architecture sync…"}</span></div>
        ) : (
          <div className="relative max-w-sm px-6 text-center">
            <div className="mx-auto mb-4 flex size-11 items-center justify-center rounded-xl border bg-card shadow-sm">{status === "failed" || status === "invalid" ? <TriangleAlert className="size-5 text-destructive" /> : <Network className="size-5 text-muted-foreground" />}</div>
            <h1 className="text-base font-medium tracking-tight">{status === "failed" ? "The map got lost on the trail" : status === "invalid" ? "That blueprint was mostly paw prints" : "The blueprints are still buried"}</h1>
            <p className="mt-1.5 text-sm leading-6 text-muted-foreground">{message ?? "This project’s architecture map will appear here after its first sync."}</p>
            {providerAction ? <Button className="mt-4" variant="outline" size="sm" onClick={onOpenSettings}>Open Provider Settings</Button> : null}
          </div>
        )}
        {hasCommittedDiagram && isSyncing ? <div className="absolute left-1/2 top-4 flex max-w-[calc(100%-2rem)] -translate-x-1/2 items-center gap-2 rounded-lg border bg-background/95 px-3 py-2 text-xs shadow-lg backdrop-blur" aria-live="polite"><Spinner className="size-3.5" /><span>{progress?.message ?? "Starting architecture sync…"}</span>{progress?.changes ? <span className="text-muted-foreground">{progress.changes.added} added · {progress.changes.modified} modified · {progress.changes.deleted} deleted</span> : null}</div> : null}
        {isSyncing && progress?.stage === "exploring" && activityOpen ? (
          <AgentActivity
            className="absolute inset-x-3 bottom-3 top-3 z-20 mx-auto w-auto max-w-[900px] sm:inset-x-6 sm:bottom-5 sm:top-5"
            title="Codex"
            subtitle={`Analysis mode · ${progress.message}`}
            items={progress.activity}
            live
            onDismiss={() => setActivityOpen(false)}
          />
        ) : null}
        {isSyncing && progress?.stage === "exploring" && !activityOpen ? (
          <Button className="absolute bottom-4 right-4 z-10 rounded-full shadow-lg" variant="secondary" size="sm" onClick={() => setActivityOpen(true)}>
            <Activity /> Show Codex activity
          </Button>
        ) : null}
        {hasCommittedDiagram && message ? <div className="absolute bottom-16 left-1/2 flex max-w-[calc(100%-2rem)] -translate-x-1/2 items-start gap-2 rounded-lg border bg-background/95 px-3 py-2 text-xs text-muted-foreground shadow-lg backdrop-blur sm:bottom-4" role="status"><AlertCircle className="mt-0.5 size-3.5 shrink-0" /><span>{message}</span>{providerAction ? <Button variant="link" size="xs" onClick={onOpenSettings}>Provider Settings</Button> : null}</div> : null}
      </CanvasBackdrop>
      <AlertDialog open={confirmFullSync} onOpenChange={setConfirmFullSync}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>This project is already fully tracked</AlertDialogTitle>
            <AlertDialogDescription>
              Every eligible file is already tracked and nothing has changed. Are you sure you want to run a full sync anyway?
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => void syncArchitecture(true)}>Run anyway</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  )
}
