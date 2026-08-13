import { load, type Store } from "@tauri-apps/plugin-store"

export type Workspace = {
  id: string
  name: string
  path: string
}

type WorkspaceDocument = {
  version: 1
  projects: Workspace[]
}

const STORE_FILE = "workspaces.json"
const STORE_KEY = "workspace-document"
const LEGACY_STORAGE_KEY = "muttslop:projects:v1"

let storePromise: Promise<Store> | undefined

function isTauri() {
  return "__TAURI_INTERNALS__" in window
}

function isWorkspace(value: unknown): value is Workspace {
  if (!value || typeof value !== "object") return false
  const workspace = value as Record<string, unknown>
  return (
    typeof workspace.id === "string" &&
    typeof workspace.name === "string" &&
    typeof workspace.path === "string"
  )
}

function isWorkspaceDocument(value: unknown): value is WorkspaceDocument {
  if (!value || typeof value !== "object") return false
  const document = value as Record<string, unknown>
  return (
    document.version === 1 &&
    Array.isArray(document.projects) &&
    document.projects.every(isWorkspace)
  )
}

function readLegacyWorkspaces() {
  try {
    const value = window.localStorage.getItem(LEGACY_STORAGE_KEY)
    if (!value) return undefined
    const projects: unknown = JSON.parse(value)
    return Array.isArray(projects) && projects.every(isWorkspace)
      ? projects
      : undefined
  } catch {
    return undefined
  }
}

function getStore() {
  storePromise ??= load(STORE_FILE, { autoSave: 100 })
  return storePromise
}

export async function loadWorkspaces(): Promise<Workspace[]> {
  const legacyProjects = readLegacyWorkspaces()

  if (!isTauri()) return legacyProjects ?? []

  const store = await getStore()
  const document = await store.get<WorkspaceDocument>(STORE_KEY)
  if (isWorkspaceDocument(document)) return document.projects

  if (legacyProjects) {
    await saveWorkspaces(legacyProjects)
    window.localStorage.removeItem(LEGACY_STORAGE_KEY)
    return legacyProjects
  }

  return []
}

export async function saveWorkspaces(projects: Workspace[]) {
  if (!isTauri()) {
    window.localStorage.setItem(LEGACY_STORAGE_KEY, JSON.stringify(projects))
    return
  }

  const document: WorkspaceDocument = { version: 1, projects }
  const store = await getStore()
  await store.set(STORE_KEY, document)
  await store.save()
}
