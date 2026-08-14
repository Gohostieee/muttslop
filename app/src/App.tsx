import { useEffect, useState } from "react"
import { FolderOpen } from "lucide-react"

import { ArchitectureWorkspace } from "@/components/architecture-workspace"
import { ProjectSidebar } from "@/components/project-sidebar"
import { SettingsWorkspace } from "@/components/settings-workspace"
import {
  SidebarInset,
  SidebarProvider,
  SidebarTrigger,
} from "@/components/ui/sidebar"
import type { ProjectTabSelection } from "@/lib/project-tabs"
import {
  loadWorkspaces,
  saveWorkspaces,
  type Workspace,
} from "@/lib/workspace-storage"
import "./App.css"

function App() {
  const [projects, setProjects] = useState<Workspace[]>([])
  const [projectsLoaded, setProjectsLoaded] = useState(false)
  const [storageError, setStorageError] = useState(false)
  const [activeSelection, setActiveSelection] =
    useState<ProjectTabSelection | null>(null)
  const [settingsOpen, setSettingsOpen] = useState(false)

  useEffect(() => {
    let active = true
    void loadWorkspaces()
      .then((storedProjects) => {
        if (!active) return
        setProjects(storedProjects)
        setProjectsLoaded(true)
      })
      .catch((error: unknown) => {
        console.error("Failed to load workspaces", error)
        if (!active) return
        setStorageError(true)
        setProjectsLoaded(true)
      })

    return () => {
      active = false
    }
  }, [])

  useEffect(() => {
    if (!projectsLoaded) return
    void saveWorkspaces(projects)
      .then(() => setStorageError(false))
      .catch((error: unknown) => {
        console.error("Failed to save workspaces", error)
        setStorageError(true)
      })
  }, [projects, projectsLoaded])

  const activeProject = activeSelection
    ? projects.find((project) => project.id === activeSelection.projectId)
    : undefined

  function addProject(project: Workspace) {
    setProjects((current) => [...current, project])
  }

  function removeProject(projectId: string) {
    setProjects((current) => current.filter((project) => project.id !== projectId))
    setActiveSelection((current) =>
      current?.projectId === projectId ? null : current,
    )
  }

  return (
    <SidebarProvider
      defaultOpen
      defaultWidth={280}
    >
      <ProjectSidebar
        projects={projects}
        projectsLoaded={projectsLoaded}
        storageError={storageError}
        activeSelection={activeSelection}
        onAddProject={addProject}
        onRemoveProject={removeProject}
        onSelectTab={(selection) => {
          setSettingsOpen(false)
          setActiveSelection(selection)
        }}
        settingsOpen={settingsOpen}
        onOpenSettings={() => setSettingsOpen(true)}
      />
      <SidebarInset className="min-h-svh overflow-hidden">
        {settingsOpen ? (
          <SettingsWorkspace />
        ) : activeProject && activeSelection?.tabId === "architecture" ? (
          <ArchitectureWorkspace key={activeProject.id} project={activeProject} onOpenSettings={() => setSettingsOpen(true)} />
        ) : (
          <>
            <header className="flex h-12 shrink-0 items-center border-b px-3 md:hidden">
              <SidebarTrigger aria-label="Open sidebar" />
            </header>
            <div className="flex flex-1 items-center justify-center p-8">
              <div className="max-w-sm text-center">
                <div className="mx-auto mb-4 flex size-11 items-center justify-center rounded-xl border bg-card shadow-sm">
                  <FolderOpen className="size-5 text-muted-foreground" />
                </div>
                <h1 className="text-base font-medium tracking-tight">
                  Choose a project tab to get started
                </h1>
                <p className="mt-1.5 text-sm leading-6 text-muted-foreground">
                  Expand a project in the sidebar, then choose the workspace you
                  want to open.
                </p>
              </div>
            </div>
          </>
        )}
      </SidebarInset>
    </SidebarProvider>
  )
}

export default App
