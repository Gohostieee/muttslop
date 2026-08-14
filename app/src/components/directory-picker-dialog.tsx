import { useCallback, useEffect, useRef, useState } from "react"
import { invoke } from "@tauri-apps/api/core"
import { openPath } from "@tauri-apps/plugin-opener"
import { ArrowLeft, ChevronDown, ChevronUp, Folder } from "lucide-react"

import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog"
import { cn } from "@/lib/utils"

type DirectoryEntry = {
  name: string
  path: string
}

type DirectoryListing = {
  path: string
  displayPath: string
  parentPath: string | null
  directories: DirectoryEntry[]
}

export type DirectorySelection = {
  name: string
  path: string
}

type DirectoryPickerDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  onSelect: (directory: DirectorySelection) => void
}

const SAMPLE_DIRECTORIES = [
  "ai_completion",
  "ansel",
  "AppData",
  "auto-apply",
  "bevy",
  "birthday",
  "bugchud",
  "bugchudstdio",
  "capecodit",
]

function isTauri() {
  return "__TAURI_INTERNALS__" in window
}

function sampleListing(path = "~/"): DirectoryListing {
  return {
    path,
    displayPath: path,
    parentPath: path === "~/" ? "C:\\Users" : "~/",
    directories:
      path === "~/"
        ? SAMPLE_DIRECTORIES.map((name) => ({ name, path: `~/${name}` }))
        : [],
  }
}

export function DirectoryPickerDialog({
  open,
  onOpenChange,
  onSelect,
}: DirectoryPickerDialogProps) {
  const [listing, setListing] = useState<DirectoryListing>(() => sampleListing())
  const [selectedIndex, setSelectedIndex] = useState(0)
  const [pathValue, setPathValue] = useState("~/")
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const listRef = useRef<HTMLDivElement>(null)

  const loadDirectory = useCallback(async (path?: string) => {
    setLoading(true)
    setError(null)
    try {
      const next = isTauri()
        ? await invoke<DirectoryListing>("list_directories", { path: path ?? null })
        : sampleListing(path)
      setListing(next)
      setPathValue(next.displayPath)
      setSelectedIndex(next.directories.length > 0 ? 0 : -1)
    } catch (cause) {
      console.error("Failed to open directory", cause)
      setError("This directory could not be opened.")
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (open) void loadDirectory()
  }, [open, loadDirectory])

  useEffect(() => {
    if (selectedIndex < 0) return
    listRef.current
      ?.querySelector<HTMLElement>(`[data-directory-index="${selectedIndex}"]`)
      ?.scrollIntoView({ block: "nearest" })
  }, [selectedIndex])

  const selectedDirectory = listing.directories[selectedIndex]

  function addSelection() {
    const directory = {
      name:
        listing.displayPath.split(/[\\/]/).filter(Boolean).slice(-1)[0] ??
        "Home",
      path: listing.path,
    }
    onSelect(directory)
    onOpenChange(false)
  }

  function handleKeyDown(event: React.KeyboardEvent) {
    const target = event.target as HTMLElement
    const isPathInput = target.dataset.pathInput === "true"

    if (event.key === "Enter" && event.ctrlKey) {
      event.preventDefault()
      addSelection()
      return
    }
    if (isPathInput && event.key === "Enter") {
      event.preventDefault()
      void loadDirectory(pathValue)
      return
    }
    if (isPathInput && !["ArrowUp", "ArrowDown", "Escape"].includes(event.key)) return

    if (event.key === "ArrowDown") {
      event.preventDefault()
      const nextIndex = Math.min(
        selectedIndex + 1,
        listing.directories.length - 1,
      )
      setSelectedIndex(nextIndex)
      requestAnimationFrame(() => {
        listRef.current
          ?.querySelector<HTMLElement>(`[data-directory-index="${nextIndex}"]`)
          ?.focus()
      })
    } else if (event.key === "ArrowUp") {
      event.preventDefault()
      const nextIndex = Math.max(selectedIndex - 1, 0)
      setSelectedIndex(nextIndex)
      requestAnimationFrame(() => {
        listRef.current
          ?.querySelector<HTMLElement>(`[data-directory-index="${nextIndex}"]`)
          ?.focus()
      })
    } else if (event.key === "Enter" && selectedDirectory) {
      event.preventDefault()
      void loadDirectory(selectedDirectory.path)
    } else if (event.key === "Backspace" && listing.parentPath) {
      event.preventDefault()
      void loadDirectory(listing.parentPath)
    }
  }

  async function openInExplorer() {
    if (!isTauri()) return
    try {
      await openPath(listing.path)
    } catch (cause) {
      console.error("Failed to open directory in Explorer", cause)
      setError("Explorer could not be opened.")
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton={false}
        overlayClassName="bg-black/70 supports-backdrop-filter:backdrop-blur-[3px]"
        aria-describedby="directory-picker-description"
        className="top-[calc(50%-14px)] h-[min(520px,calc(100%-24px))] w-[calc(100%-24px)] max-w-[720px] grid-rows-[48px_minmax(0,1fr)_auto] gap-0 overflow-hidden rounded-[18px] border border-white/[0.09] bg-[#090909] p-0 text-[#ededed] shadow-[0_28px_90px_rgba(0,0,0,0.72)] ring-1 ring-black/70 sm:max-w-[720px]"
        onKeyDown={handleKeyDown}
      >
        <DialogTitle className="sr-only">Choose a directory</DialogTitle>
        <DialogDescription id="directory-picker-description" className="sr-only">
          Navigate local directories and add one as a project.
        </DialogDescription>

        <div className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2 px-4 pt-1">
          <Button
            variant="ghost"
            size="icon-sm"
            className="shrink-0 text-[#b9b9b9] hover:bg-white/[0.06] hover:text-white"
            aria-label="Go to parent directory"
            disabled={!listing.parentPath || loading}
            onClick={() => listing.parentPath && void loadDirectory(listing.parentPath)}
          >
            <ArrowLeft />
          </Button>
          <input
            data-path-input="true"
            aria-label="Directory path"
            value={pathValue}
            onChange={(event) => setPathValue(event.currentTarget.value)}
            spellCheck={false}
            className="min-w-0 flex-1 border-0 bg-transparent p-0 font-mono text-[13px] text-[#e7e7e7] caret-white outline-none selection:bg-white/20"
          />
          <Button
            variant="outline"
            size="sm"
            className="h-6 gap-1.5 rounded-lg border-white/[0.11] bg-[#111] px-2 text-xs font-medium text-[#e8e8e8] shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] hover:bg-[#181818] hover:text-white"
            onClick={addSelection}
          >
            Add
            <span className="hidden text-[10px] font-normal text-[#777] min-[480px]:inline">
              Ctrl Enter
            </span>
          </Button>
        </div>

        <div className="min-h-0 px-2 pb-1">
          <p className="px-2 pb-1.5 pt-3 text-[12px] font-medium text-[#777]">
            Directories
          </p>
          <div
            ref={listRef}
            role="listbox"
            aria-label="Directories"
            className="h-[calc(100%-34px)] overflow-y-auto px-0.5 [scrollbar-color:#333_transparent] [scrollbar-width:thin]"
          >
            {error ? (
              <p className="px-2 py-3 text-xs text-[#a1a1a1]">{error}</p>
            ) : loading ? (
              <p className="px-2 py-3 text-xs text-[#777]">Loading directories…</p>
            ) : listing.directories.length === 0 ? (
              <p className="px-2 py-3 text-xs text-[#777]">No directories here</p>
            ) : (
              listing.directories.map((directory, index) => (
                <button
                  key={directory.path}
                  type="button"
                  role="option"
                  aria-selected={selectedIndex === index}
                  data-directory-index={index}
                  className={cn(
                    "flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-[13px] text-[#e5e5e5] outline-none transition-colors hover:bg-white/[0.045]",
                    selectedIndex === index && "bg-[#151515] hover:bg-[#151515]",
                  )}
                  onFocus={() => setSelectedIndex(index)}
                  onClick={() => void loadDirectory(directory.path)}
                >
                  <Folder className="size-[17px] shrink-0 stroke-[1.5] text-[#8b8b8b]" />
                  <span className="truncate">{directory.name}</span>
                </button>
              ))
            )}
          </div>
        </div>

        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 border-t border-white/[0.035] bg-gradient-to-b from-[#0b0b0b] to-[#090909] px-4 py-2 text-xs text-[#747474]">
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            <span className="flex size-5 items-center justify-center rounded bg-[#1b1b1b] text-[#ababab]">
              <ChevronUp className="size-3.5" />
            </span>
            <span className="flex size-5 items-center justify-center rounded bg-[#1b1b1b] text-[#ababab]">
              <ChevronDown className="size-3.5" />
            </span>
            <span>Navigate</span>
            <Shortcut>Enter</Shortcut>
            <span>Select</span>
            <Shortcut>Backspace</Shortcut>
            <span>Back</span>
            <Shortcut>Esc</Shortcut>
            <span>Close</span>
          </div>
          <button
            type="button"
            className="ml-auto shrink-0 whitespace-nowrap px-1 py-1 text-[#858585] outline-none hover:text-[#cfcfcf]"
            onClick={() => void openInExplorer()}
          >
            Open in Explorer
          </button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

function Shortcut({ children }: { children: React.ReactNode }) {
  return (
    <kbd className="ml-1 rounded bg-[#202020] px-1 py-0.5 font-sans text-[10px] font-semibold leading-none text-[#c5c5c5] shadow-[inset_0_0_0_1px_rgba(255,255,255,0.035)]">
      {children}
    </kbd>
  )
}
