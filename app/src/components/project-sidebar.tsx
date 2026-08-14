import { useEffect, useState, type FormEvent } from "react"
import {
  ChevronDown,
  ChevronRight,
  Folder,
  FolderPlus,
  MoreHorizontal,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Search,
  Settings,
  Network,
} from "lucide-react"

import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { PROJECT_TABS, type ProjectTabSelection } from "@/lib/project-tabs"
import type { Workspace } from "@/lib/workspace-storage"
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupAction,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuAction,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
  SidebarRail,
  SidebarSeparator,
  useSidebar,
} from "@/components/ui/sidebar"

type ProjectSidebarProps = {
  projects: Workspace[]
  projectsLoaded: boolean
  storageError: boolean
  activeSelection: ProjectTabSelection | null
  onAddProject: (project: Workspace) => void
  onRemoveProject: (projectId: string) => void
  onSelectTab: (selection: ProjectTabSelection) => void
  settingsOpen: boolean
  onOpenSettings: () => void
}

export function ProjectSidebar({
  projects,
  projectsLoaded,
  storageError,
  activeSelection,
  onAddProject,
  onRemoveProject,
  onSelectTab,
  settingsOpen,
  onOpenSettings,
}: ProjectSidebarProps) {
  const { isMobile, setOpen, setOpenMobile, state, toggleSidebar } = useSidebar()
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set())
  const [searchOpen, setSearchOpen] = useState(false)
  const [createOpen, setCreateOpen] = useState(false)
  const [name, setName] = useState("")
  const [path, setPath] = useState("")

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() === "k" && (event.metaKey || event.ctrlKey)) {
        event.preventDefault()
        setSearchOpen((open) => !open)
      }
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [])

  function revealProject(projectId: string) {
    setExpandedIds((current) => new Set(current).add(projectId))
    setSearchOpen(false)
  }

  function toggleExpanded(projectId: string) {
    setExpandedIds((current) => {
      const next = new Set(current)
      if (next.has(projectId)) next.delete(projectId)
      else next.add(projectId)
      return next
    })
  }

  function addProject(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const projectName = name.trim()
    if (!projectName) return

    const project: Workspace = {
      id: crypto.randomUUID(),
      name: projectName,
      path: path.trim() || `~/code/${projectName}`,
    }
    onAddProject(project)
    setExpandedIds((current) => new Set(current).add(project.id))
    setName("")
    setPath("")
    setCreateOpen(false)
  }

  function removeProject(projectId: string) {
    setExpandedIds((current) => {
      const next = new Set(current)
      next.delete(projectId)
      return next
    })
    onRemoveProject(projectId)
  }

  function selectTab(selection: ProjectTabSelection) {
    onSelectTab(selection)
    if (isMobile) setOpenMobile(false)
  }

  function openSettings() {
    onOpenSettings()
    if (isMobile) setOpenMobile(false)
  }

  return (
    <>
      <Sidebar collapsible="icon" className="border-sidebar-border/70">
        <SidebarHeader className="gap-3 px-3 pb-1 pt-3">
          <div className="flex h-9 items-center gap-2 px-1">
            {state === "collapsed" && !isMobile ? (
              <Button
                variant="ghost"
                size="icon-sm"
                className="text-muted-foreground"
                onClick={() => setOpen(true)}
                aria-label="Expand sidebar"
                title="Expand sidebar"
              >
                <PanelLeftOpen />
              </Button>
            ) : (
              <>
                <div className="flex size-6 shrink-0 items-center justify-center rounded-md bg-foreground text-[11px] font-bold tracking-tighter text-background">
                  MS
                </div>
                <span className="truncate text-[15px] font-semibold tracking-tight">
                  muttslop
                </span>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  className="ml-auto text-muted-foreground"
                  onClick={toggleSidebar}
                  aria-label="Collapse sidebar"
                  title="Collapse sidebar"
                >
                  <PanelLeftClose />
                </Button>
              </>
            )}
          </div>
          <SidebarMenu>
            <SidebarMenuItem>
              <SidebarMenuButton
                className="h-9 text-muted-foreground"
                tooltip="Search projects"
                onClick={() => setSearchOpen(true)}
              >
                <Search />
                <span>Search</span>
                <kbd className="ml-auto rounded border border-border/70 bg-muted/50 px-1.5 py-0.5 font-sans text-[10px] text-muted-foreground group-data-[collapsible=icon]:hidden">
                  Ctrl K
                </kbd>
              </SidebarMenuButton>
            </SidebarMenuItem>
          </SidebarMenu>
        </SidebarHeader>

        <SidebarContent>
          <SidebarGroup className="px-3 pt-2">
            <SidebarGroupLabel className="px-1 text-[11px] uppercase tracking-[0.12em]">
              Projects
            </SidebarGroupLabel>
            <SidebarGroupAction
              className="right-4 top-3.5"
              aria-label="Add project"
              title="Add project"
              onClick={() => setCreateOpen(true)}
            >
              <FolderPlus />
            </SidebarGroupAction>
            <SidebarGroupContent>
              <SidebarMenu>
                {storageError ? (
                  <li className="px-2 py-2 text-xs leading-5 text-destructive group-data-[collapsible=icon]:hidden">
                    Workspaces could not be saved. Restart muttslop and try again.
                  </li>
                ) : null}
                {projectsLoaded && projects.length === 0 ? (
                  <li className="px-2 py-3 text-xs leading-5 text-muted-foreground group-data-[collapsible=icon]:hidden">
                    No projects on this machine yet.
                  </li>
                ) : null}
                {projects.map((project) => {
                  const expanded = expandedIds.has(project.id)
                  return (
                    <SidebarMenuItem key={project.id}>
                      <SidebarMenuButton
                        isActive={activeSelection?.projectId === project.id}
                        tooltip={project.name}
                        className="h-9 gap-2.5 data-active:bg-sidebar-accent/70"
                        onClick={() => {
                          toggleExpanded(project.id)
                        }}
                        aria-expanded={expanded}
                      >
                        <span className="flex size-4 shrink-0 items-center justify-center text-muted-foreground">
                          {expanded ? <ChevronDown /> : <ChevronRight />}
                        </span>
                        <Folder className="text-muted-foreground" />
                        <span className="font-medium">{project.name}</span>
                        {activeSelection?.projectId === project.id ? (
                          <span className="absolute left-0 size-1.5 rounded-full bg-primary" />
                        ) : null}
                      </SidebarMenuButton>
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <SidebarMenuAction
                            showOnHover
                            aria-label={`Project options for ${project.name}`}
                          >
                            <MoreHorizontal />
                          </SidebarMenuAction>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent side="right" align="start" className="w-44">
                          <DropdownMenuItem onClick={() => revealProject(project.id)}>
                            Expand project
                          </DropdownMenuItem>
                          <DropdownMenuItem onClick={() => navigator.clipboard.writeText(project.path)}>
                            Copy path
                          </DropdownMenuItem>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem
                            variant="destructive"
                            onClick={() => removeProject(project.id)}
                          >
                            Remove from list
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                      {expanded ? (
                        <>
                          <SidebarMenuSub>
                            {PROJECT_TABS.map((tab) => (
                              <SidebarMenuSubItem key={tab.id}>
                                <SidebarMenuSubButton
                                  asChild
                                  isActive={
                                    activeSelection?.projectId === project.id &&
                                    activeSelection.tabId === tab.id
                                  }
                                >
                                  <button
                                    type="button"
                                    onClick={() =>
                                      selectTab({ projectId: project.id, tabId: tab.id })
                                    }
                                  >
                                    <Network />
                                    <span>{tab.label}</span>
                                  </button>
                                </SidebarMenuSubButton>
                              </SidebarMenuSubItem>
                            ))}
                          </SidebarMenuSub>
                          <div className="ml-10 truncate pb-1 pt-1 pr-2 text-[11px] text-muted-foreground group-data-[collapsible=icon]:hidden">
                            {project.path}
                          </div>
                        </>
                      ) : null}
                    </SidebarMenuItem>
                  )
                })}
                <SidebarMenuItem className="mt-1">
                  <SidebarMenuButton
                    tooltip="Add project"
                    className="text-muted-foreground"
                    onClick={() => setCreateOpen(true)}
                  >
                    <Plus />
                    <span>Add project</span>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        </SidebarContent>

        <SidebarFooter className="px-3 pb-3">
          <SidebarSeparator className="mx-0 mb-1" />
          <SidebarMenu>
            <SidebarMenuItem>
              <SidebarMenuButton tooltip="Settings" className="text-muted-foreground" isActive={settingsOpen} onClick={openSettings}>
                <Settings />
                <span>Settings</span>
              </SidebarMenuButton>
            </SidebarMenuItem>
          </SidebarMenu>
        </SidebarFooter>
        <SidebarRail />
      </Sidebar>

      <CommandDialog
        open={searchOpen}
        onOpenChange={setSearchOpen}
        title="Search projects"
        description="Find a project workspace"
      >
        <Command>
          <CommandInput placeholder="Search projects..." autoFocus />
          <CommandList>
            <CommandEmpty>No projects found.</CommandEmpty>
            <CommandGroup heading="Projects">
              {projects.map((project) => (
                <CommandItem
                  key={project.id}
                  value={`${project.name} ${project.path}`}
                  onSelect={() => revealProject(project.id)}
                >
                  <Folder className="text-muted-foreground" />
                  <div className="min-w-0">
                    <p className="truncate">{project.name}</p>
                    <p className="truncate text-xs text-muted-foreground">{project.path}</p>
                  </div>
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </CommandDialog>

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="sm:max-w-md">
          <form onSubmit={addProject}>
            <DialogHeader>
              <DialogTitle>Add a project</DialogTitle>
              <DialogDescription>
                Designate a local workspace for muttslop to work in.
              </DialogDescription>
            </DialogHeader>
            <div className="grid gap-4 py-5">
              <div className="grid gap-2">
                <Label htmlFor="project-name">Project name</Label>
                <Input
                  id="project-name"
                  value={name}
                  onChange={(event) => setName(event.currentTarget.value)}
                  placeholder="my-project"
                  autoFocus
                />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="project-path">Workspace path</Label>
                <Input
                  id="project-path"
                  value={path}
                  onChange={(event) => setPath(event.currentTarget.value)}
                  placeholder="C:\\Users\\you\\code\\my-project"
                />
              </div>
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setCreateOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={!name.trim()}>
                Add project
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  )
}
