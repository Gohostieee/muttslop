import { FolderOpen } from "lucide-react"

import { ProjectSidebar } from "@/components/project-sidebar"
import {
  SidebarInset,
  SidebarProvider,
  SidebarTrigger,
} from "@/components/ui/sidebar"
import "./App.css"

function App() {
  return (
    <SidebarProvider
      defaultOpen
      defaultWidth={280}
    >
      <ProjectSidebar />
      <SidebarInset className="min-h-svh overflow-hidden">
        <header className="flex h-12 shrink-0 items-center border-b px-3 md:hidden">
          <SidebarTrigger aria-label="Open sidebar" />
        </header>
        <div className="flex flex-1 items-center justify-center p-8">
          <div className="max-w-sm text-center">
            <div className="mx-auto mb-4 flex size-11 items-center justify-center rounded-xl border bg-card shadow-sm">
              <FolderOpen className="size-5 text-muted-foreground" />
            </div>
            <h1 className="text-base font-medium tracking-tight">
              Choose a project to get started
            </h1>
            <p className="mt-1.5 text-sm leading-6 text-muted-foreground">
              Select a workspace from the sidebar, or add the project you want
              muttslop to work on.
            </p>
          </div>
        </div>
      </SidebarInset>
    </SidebarProvider>
  )
}

export default App
