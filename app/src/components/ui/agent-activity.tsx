import { useEffect, useRef, useState } from "react"
import {
  ArrowDown,
  Brain,
  Check,
  ChevronDown,
  CircleAlert,
  FilePenLine,
  Globe,
  ListChecks,
  Terminal,
  Wrench,
  X,
} from "lucide-react"

import { Button } from "@/components/ui/button"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { Spinner } from "@/components/ui/spinner"
import { cn } from "@/lib/utils"

export type AgentActivityItem = {
  id: string
  kind: string
  status: "running" | "completed" | "failed"
  message: string
  occurredAt?: string
}

type AgentActivityProps = {
  title?: string
  subtitle?: string
  items: AgentActivityItem[]
  emptyMessage?: string
  live?: boolean
  onDismiss?: () => void
  className?: string
}

const itemMeta: Record<string, { label: string; icon: typeof Terminal }> = {
  reasoning: { label: "Reasoning", icon: Brain },
  command_execution: { label: "Ran command", icon: Terminal },
  todo_list: { label: "Updated plan", icon: ListChecks },
  agent_message: { label: "Codex", icon: Brain },
  mcp_tool_call: { label: "Used tool", icon: Wrench },
  web_search: { label: "Searched web", icon: Globe },
  file_change: { label: "File change", icon: FilePenLine },
}

function ActivityRow({ item }: { item: AgentActivityItem }) {
  const meta = itemMeta[item.kind] ?? { label: "Activity", icon: Wrench }
  const Icon = meta.icon

  return (
    <li className="flex min-w-0 items-start gap-3 py-2.5 text-[13px] leading-5">
      <span className="mt-0.5 flex size-5 shrink-0 items-center justify-center text-white/35">
        {item.status === "running" ? (
          <Spinner className="size-3.5 text-white/65" />
        ) : item.status === "failed" ? (
          <CircleAlert className="size-3.5 text-red-400" />
        ) : (
          <Icon className="size-3.5" />
        )}
      </span>
      <p className="min-w-0 text-white/35">
        <span className={cn("font-medium text-white/72", item.status === "running" && "text-white/90")}>
          {meta.label}
        </span>{" "}
        <span className={cn(item.status === "running" && "text-white/55")}>{item.message}</span>
      </p>
      {item.status === "completed" ? <Check className="ml-auto mt-0.5 size-3.5 shrink-0 text-white/24" /> : null}
    </li>
  )
}

export function AgentActivity({
  title = "Codex",
  subtitle,
  items,
  emptyMessage = "Waiting for activity…",
  live = false,
  onDismiss,
  className,
}: AgentActivityProps) {
  const viewportRef = useRef<HTMLDivElement>(null)
  const [showHistory, setShowHistory] = useState(false)
  const [atEnd, setAtEnd] = useState(true)
  const history = items.slice(0, -3)
  const recent = items.slice(-3)

  useEffect(() => {
    const viewport = viewportRef.current
    if (!viewport || !atEnd) return
    viewport.scrollTo({ top: viewport.scrollHeight, behavior: "smooth" })
  }, [items, atEnd])

  function updateScrollState() {
    const viewport = viewportRef.current
    if (!viewport) return
    setAtEnd(viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight < 32)
  }

  function scrollToEnd() {
    viewportRef.current?.scrollTo({ top: viewportRef.current.scrollHeight, behavior: "smooth" })
  }

  return (
    <section
      className={cn(
        "relative flex min-h-0 flex-col overflow-hidden rounded-[22px] border border-white/8 bg-[#0b0b0c] text-white shadow-2xl shadow-black/40",
        className,
      )}
      aria-label={`${title} activity`}
      aria-live="polite"
    >
      <header className="flex h-12 shrink-0 items-center gap-3 border-b border-white/6 px-4">
        <span className="relative flex size-6 items-center justify-center rounded-md bg-white/8">
          <Brain className="size-3.5 text-white/75" />
          {live ? <span className="absolute -right-0.5 -top-0.5 size-1.5 rounded-full bg-emerald-400 ring-2 ring-[#0b0b0c]" /> : null}
        </span>
        <div className="min-w-0 text-xs">
          <p className="font-medium text-white/85">{title}</p>
          {subtitle ? <p className="truncate text-[11px] text-white/35">{subtitle}</p> : null}
        </div>
        {live ? <span className="ml-auto flex items-center gap-1.5 text-[11px] font-medium text-white/40"><Spinner className="size-3" /> Working</span> : null}
        {onDismiss ? (
          <Button className={cn(!live && "ml-auto", "text-white/40 hover:bg-white/8 hover:text-white")} variant="ghost" size="icon-sm" onClick={onDismiss} aria-label="Hide activity">
            <X />
          </Button>
        ) : null}
      </header>

      <div ref={viewportRef} onScroll={updateScrollState} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-7 scrollbar-thin sm:px-9">
        <div className="mx-auto w-full max-w-[760px]">
          {items.length ? (
            <ol>
              {history.length ? (
                <Collapsible open={showHistory} onOpenChange={setShowHistory}>
                  <CollapsibleTrigger className="group/history flex w-full items-center gap-3 py-2.5 text-left text-[13px] text-white/45 transition-colors hover:text-white/70">
                    <ChevronDown className="size-4 transition-transform group-data-[state=closed]/history:-rotate-90" />
                    <span className="font-medium">{history.length} previous {history.length === 1 ? "activity" : "activities"}</span>
                  </CollapsibleTrigger>
                  <CollapsibleContent>
                    {history.map((item) => <ActivityRow key={item.id} item={item} />)}
                  </CollapsibleContent>
                </Collapsible>
              ) : null}
              {recent.map((item) => <ActivityRow key={item.id} item={item} />)}
            </ol>
          ) : (
            <div className="flex min-h-48 items-center justify-center gap-2 text-sm text-white/38">
              {live ? <Spinner className="size-4" /> : null}
              <span>{emptyMessage}</span>
            </div>
          )}
        </div>
      </div>

      {!atEnd ? (
        <Button className="absolute bottom-4 left-1/2 -translate-x-1/2 rounded-full border-white/10 bg-[#171718] px-3 text-xs text-white/55 shadow-xl hover:bg-[#202022] hover:text-white" variant="outline" size="sm" onClick={scrollToEnd}>
          <ArrowDown /> Scroll to end
        </Button>
      ) : null}
      <p className="shrink-0 border-t border-white/6 px-5 py-2 text-center text-[10px] leading-4 text-white/25">
        Safe progress summaries only. Commands, source, tool output, and private reasoning stay local.
      </p>
    </section>
  )
}
