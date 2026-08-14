import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { createInterface } from "node:readline"
import { test } from "node:test"
import { dirname, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const worker = resolve(dirname(fileURLToPath(import.meta.url)), "../dist/worker.cjs")

function session(messages) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(process.execPath, [worker], { stdio: ["pipe", "pipe", "pipe"] })
    const output = []
    const errors = []
    child.stderr.on("data", (chunk) => errors.push(chunk))
    createInterface({ input: child.stdout }).on("line", (line) => output.push(JSON.parse(line)))
    child.on("error", reject)
    child.on("exit", (code) => code === 0 ? resolvePromise(output) : reject(new Error(`worker exited ${code}: ${Buffer.concat(errors).toString()}`)))
    for (const message of messages) child.stdin.write(`${JSON.stringify(message)}\n`)
  })
}

test("negotiates health and shuts down", async () => {
  const output = await session([
    { protocolVersion: 1, requestId: "init", type: "initialize", codexPath: process.execPath },
    { protocolVersion: 1, requestId: "health", type: "health" },
    { protocolVersion: 1, requestId: "stop", type: "shutdown" },
  ])
  assert.deepEqual(output.map(({ type }) => type), ["ready", "ready", "ready"])
  assert.equal(output[0].sdkVersion, "0.147.0")
})

test("fails closed for an unknown protocol", async () => {
  const output = await session([
    { protocolVersion: 99, requestId: "bad", type: "health" },
    { protocolVersion: 1, requestId: "stop", type: "shutdown" },
  ])
  assert.equal(output[0].type, "worker_error")
  assert.match(output[0].message, /Unsupported worker protocol/)
})
