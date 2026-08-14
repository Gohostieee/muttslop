import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type WheelEvent,
} from "react"
import { Maximize2, Minus, Plus, RotateCcw } from "lucide-react"

import { Button } from "@/components/ui/button"

type DiagramSize = {
  width: number
  height: number
}

type Viewport = {
  x: number
  y: number
  scale: number
}

type ArchitectureCanvasProps = {
  artifactId: string
  source: string
  onRendered: (artifactId: string) => void
  onRenderError: (artifactId: string, error: Error) => void
}

const MIN_SCALE = 0.2
const MAX_SCALE = 3
const CANVAS_PADDING = 72

let mermaidPromise: Promise<typeof import("mermaid").default> | undefined

function loadMermaid() {
  mermaidPromise ??= import("mermaid").then(({ default: mermaid }) => {
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: "strict",
      theme: "dark",
      fontFamily: "Geist Variable, sans-serif",
      themeVariables: {
        background: "#09090b",
        primaryColor: "#18181b",
        primaryTextColor: "#fafafa",
        primaryBorderColor: "#52525b",
        lineColor: "#71717a",
        secondaryColor: "#27272a",
        tertiaryColor: "#111113",
        clusterBkg: "#111113",
        clusterBorder: "#3f3f46",
      },
    })
    return mermaid
  })
  return mermaidPromise
}

function clampScale(scale: number) {
  return Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale))
}

function MermaidDiagram({
  artifactId,
  source,
  onRendered,
  onRenderError,
  onSizeChange,
}: ArchitectureCanvasProps & {
  onSizeChange: (size: DiagramSize) => void
}) {
  const hostRef = useRef<HTMLDivElement>(null)
  const instanceId = useId().replace(/:/g, "")

  useEffect(() => {
    let active = true
    const renderId = `architecture-${instanceId}-${artifactId}`

    function removeMermaidScratchpad() {
      document.getElementById(`d${renderId}`)?.remove()
    }

    void loadMermaid()
      .then((mermaid) => mermaid.render(renderId, source))
      .then(({ svg, bindFunctions }) => {
        if (!active || !hostRef.current) return

        hostRef.current.innerHTML = svg
        bindFunctions?.(hostRef.current)

        const svgElement = hostRef.current.querySelector("svg")
        const viewBox = svgElement?.viewBox.baseVal
        const width = viewBox?.width || svgElement?.getBBox().width || 1
        const height = viewBox?.height || svgElement?.getBBox().height || 1

        if (svgElement) {
          svgElement.style.display = "block"
          svgElement.style.maxWidth = "none"
          svgElement.style.width = `${width}px`
          svgElement.style.height = `${height}px`
        }

        onSizeChange({ width, height })
        onRendered(artifactId)
      })
      .catch((error: unknown) => {
        removeMermaidScratchpad()
        if (!active) return
        onRenderError(
          artifactId,
          error instanceof Error ? error : new Error("Mermaid could not render the diagram"),
        )
      })

    return () => {
      active = false
      removeMermaidScratchpad()
    }
  }, [artifactId, instanceId, onRenderError, onRendered, onSizeChange, source])

  return <div ref={hostRef} aria-label="Architecture diagram" />
}

export function ArchitectureCanvas({
  artifactId,
  source,
  onRendered,
  onRenderError,
}: ArchitectureCanvasProps) {
  const canvasRef = useRef<HTMLDivElement>(null)
  const dragRef = useRef<{
    pointerId: number
    startX: number
    startY: number
    originX: number
    originY: number
  } | null>(null)
  const [diagramSize, setDiagramSize] = useState<DiagramSize | null>(null)
  const [viewport, setViewport] = useState<Viewport>({ x: 0, y: 0, scale: 1 })
  const [isPanning, setIsPanning] = useState(false)

  const centerAtScale = useCallback(
    (scale: number) => {
      const canvas = canvasRef.current
      if (!canvas || !diagramSize) return

      setViewport({
        x: (canvas.clientWidth - diagramSize.width * scale) / 2,
        y: (canvas.clientHeight - diagramSize.height * scale) / 2,
        scale,
      })
    },
    [diagramSize],
  )

  const fitView = useCallback(() => {
    const canvas = canvasRef.current
    if (!canvas || !diagramSize) return

    const availableWidth = Math.max(1, canvas.clientWidth - CANVAS_PADDING * 2)
    const availableHeight = Math.max(1, canvas.clientHeight - CANVAS_PADDING * 2)
    const scale = clampScale(
      Math.min(availableWidth / diagramSize.width, availableHeight / diagramSize.height, 1),
    )
    centerAtScale(scale)
  }, [centerAtScale, diagramSize])

  useEffect(() => {
    if (!diagramSize) return
    fitView()

    const canvas = canvasRef.current
    if (!canvas) return

    let frame = 0
    const observer = new ResizeObserver(() => {
      window.cancelAnimationFrame(frame)
      frame = window.requestAnimationFrame(fitView)
    })
    observer.observe(canvas)

    return () => {
      window.cancelAnimationFrame(frame)
      observer.disconnect()
    }
  }, [diagramSize, fitView])

  function zoomAtPoint(nextScale: number, pointX: number, pointY: number) {
    setViewport((current) => {
      const scale = clampScale(nextScale)
      const ratio = scale / current.scale
      return {
        x: pointX - (pointX - current.x) * ratio,
        y: pointY - (pointY - current.y) * ratio,
        scale,
      }
    })
  }

  function zoomFromCenter(factor: number) {
    const canvas = canvasRef.current
    if (!canvas) return
    zoomAtPoint(
      viewport.scale * factor,
      canvas.clientWidth / 2,
      canvas.clientHeight / 2,
    )
  }

  function handleWheel(event: WheelEvent<HTMLDivElement>) {
    event.preventDefault()
    const canvas = canvasRef.current
    if (!canvas) return
    const bounds = canvas.getBoundingClientRect()
    zoomAtPoint(
      viewport.scale * Math.exp(-event.deltaY * 0.0015),
      event.clientX - bounds.left,
      event.clientY - bounds.top,
    )
  }

  function startPan(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return
    event.currentTarget.setPointerCapture(event.pointerId)
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      originX: viewport.x,
      originY: viewport.y,
    }
    setIsPanning(true)
  }

  function continuePan(event: ReactPointerEvent<HTMLDivElement>) {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    setViewport((current) => ({
      ...current,
      x: drag.originX + event.clientX - drag.startX,
      y: drag.originY + event.clientY - drag.startY,
    }))
  }

  function stopPan(event: ReactPointerEvent<HTMLDivElement>) {
    if (dragRef.current?.pointerId !== event.pointerId) return
    dragRef.current = null
    setIsPanning(false)
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
  }

  return (
    <div
      ref={canvasRef}
      className={`relative size-full touch-none overflow-hidden ${isPanning ? "cursor-grabbing" : "cursor-grab"}`}
      onPointerDown={startPan}
      onPointerMove={continuePan}
      onPointerUp={stopPan}
      onPointerCancel={stopPan}
      onWheel={handleWheel}
    >
      <div
        className="absolute left-0 top-0 origin-top-left select-none"
        style={{
          transform: `translate3d(${viewport.x}px, ${viewport.y}px, 0) scale(${viewport.scale})`,
        }}
      >
        <MermaidDiagram
          artifactId={artifactId}
          source={source}
          onRendered={onRendered}
          onRenderError={onRenderError}
          onSizeChange={setDiagramSize}
        />
      </div>

      <div
        className="absolute bottom-4 right-4 flex items-center rounded-lg border bg-background/90 p-1 shadow-lg backdrop-blur"
        onPointerDown={(event) => event.stopPropagation()}
      >
        <Button
          variant="ghost"
          size="icon-sm"
          onClick={() => zoomFromCenter(0.8)}
          aria-label="Zoom out"
          title="Zoom out"
        >
          <Minus />
        </Button>
        <span className="w-12 text-center text-xs tabular-nums text-muted-foreground">
          {Math.round(viewport.scale * 100)}%
        </span>
        <Button
          variant="ghost"
          size="icon-sm"
          onClick={() => zoomFromCenter(1.25)}
          aria-label="Zoom in"
          title="Zoom in"
        >
          <Plus />
        </Button>
        <div className="mx-1 h-4 w-px bg-border" />
        <Button
          variant="ghost"
          size="icon-sm"
          onClick={() => centerAtScale(1)}
          aria-label="Reset zoom"
          title="Reset to 100%"
        >
          <RotateCcw />
        </Button>
        <Button
          variant="ghost"
          size="icon-sm"
          onClick={fitView}
          aria-label="Fit diagram"
          title="Fit diagram"
        >
          <Maximize2 />
        </Button>
      </div>
    </div>
  )
}
