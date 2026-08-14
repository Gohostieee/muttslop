import { createInterface } from "node:readline"
import { spawn } from "node:child_process"

import { CodexJobRunner } from "./codex-provider.js"
import {
  encodeMessage,
  MAX_MESSAGE_BYTES,
  PROTOCOL_VERSION,
  SDK_VERSION,
  WORKER_BUILD,
  type WorkerEvent,
  type WorkerRequest,
} from "./protocol.js"

let runner: CodexJobRunner | null = null
let shuttingDown = false
let codexPath: string | null = null

function emit(event: WorkerEvent) {
  process.stdout.write(encodeMessage(event))
}

function error(requestId: string, message: string) {
  emit({ protocolVersion: PROTOCOL_VERSION, requestId, type: "worker_error", message })
}

async function handle(request: WorkerRequest) {
  if (request.protocolVersion !== PROTOCOL_VERSION) {
    error(request.requestId, `Unsupported worker protocol ${String(request.protocolVersion)}; expected ${PROTOCOL_VERSION}.`)
    return
  }

  switch (request.type) {
    case "initialize":
      codexPath = request.codexPath
      runner = new CodexJobRunner(request.codexPath)
      emit({
        protocolVersion: PROTOCOL_VERSION,
        requestId: request.requestId,
        type: "ready",
        workerBuild: WORKER_BUILD,
        sdkVersion: SDK_VERSION,
      })
      break
    case "health":
      if (!runner) return error(request.requestId, "Worker has not been initialized.")
      emit({ protocolVersion: PROTOCOL_VERSION, requestId: request.requestId, type: "ready", workerBuild: WORKER_BUILD, sdkVersion: SDK_VERSION })
      break
    case "list_models":
      if (!codexPath) return error(request.requestId, "Worker has not been initialized.")
      try {
        const models = await listModels(codexPath)
        emit({ protocolVersion: PROTOCOL_VERSION, requestId: request.requestId, type: "models_listed", models })
      } catch (cause) {
        error(request.requestId, cause instanceof Error ? cause.message : "Codex models could not be loaded.")
      }
      break
    case "start_job":
      if (!runner) return error(request.requestId, "Worker has not been initialized.")
      void runner.run(request.requestId, request.job, emit)
      break
    case "cancel_job":
      if (!runner?.cancel(request.jobId)) {
        error(request.requestId, "No matching active job.")
      }
      break
    case "shutdown":
      shuttingDown = true
      emit({ protocolVersion: PROTOCOL_VERSION, requestId: request.requestId, type: "ready", shuttingDown: true })
      process.exitCode = 0
      process.stdin.destroy()
      break
  }
}

type AppServerMessage = { id?: number; result?: { data?: unknown[]; nextCursor?: string | null }; error?: { message?: string } }

function listModels(executable: string): Promise<unknown[]> {
  return new Promise((resolve, reject) => {
    const child = spawn(executable, ["app-server", "--listen", "stdio://"], { stdio: ["pipe", "pipe", "pipe"] })
    child.stderr.resume()
    const lines = createInterface({ input: child.stdout, crlfDelay: Infinity })
    const models: unknown[] = []
    let settled = false
    let requestId = 1
    const timer = setTimeout(() => finish(new Error("Codex model discovery timed out.")), 15_000)

    function finish(cause?: Error) {
      if (settled) return
      settled = true
      clearTimeout(timer)
      lines.close()
      child.kill()
      if (cause) reject(cause)
      else resolve(models)
    }

    function requestPage(cursor?: string) {
      requestId += 1
      child.stdin.write(`${JSON.stringify({ method: "model/list", id: requestId, params: { limit: 100, includeHidden: false, ...(cursor ? { cursor } : {}) } })}\n`)
    }

    child.once("error", (cause) => finish(cause))
    child.once("exit", (code) => {
      if (!settled) finish(new Error(`Codex model discovery exited unexpectedly${code === null ? "." : ` (${code}).`}`))
    })
    lines.on("line", (line) => {
      let message: AppServerMessage
      try { message = JSON.parse(line) as AppServerMessage } catch { return }
      if (message.id === 1) {
        if (message.error) return finish(new Error(message.error.message ?? "Codex app server initialization failed."))
        child.stdin.write(`${JSON.stringify({ method: "initialized", params: {} })}\n`)
        requestPage()
        return
      }
      if (message.id !== requestId) return
      if (message.error) return finish(new Error(message.error.message ?? "Codex model discovery failed."))
      models.push(...(message.result?.data ?? []))
      const cursor = message.result?.nextCursor
      if (cursor) requestPage(cursor)
      else finish()
    })
    child.stdin.write(`${JSON.stringify({ method: "initialize", id: 1, params: { clientInfo: { name: "muttslop", title: "Muttslop", version: "0.1.0" } } })}\n`)
  })
}

const input = createInterface({ input: process.stdin, crlfDelay: Infinity })
input.on("line", (line) => {
  if (shuttingDown) return
  if (Buffer.byteLength(line, "utf8") > MAX_MESSAGE_BYTES) {
    error("unknown", "Worker request exceeds 2 MiB limit.")
    return
  }
  try {
    void handle(JSON.parse(line) as WorkerRequest).catch((cause: unknown) => {
      error("unknown", cause instanceof Error ? cause.message : "Malformed worker request.")
    })
  } catch {
    error("unknown", "Malformed worker JSON.")
  }
})

process.on("uncaughtException", (cause) => {
  console.error("worker uncaught exception", cause)
  error("unknown", "The agent worker stopped unexpectedly.")
})
