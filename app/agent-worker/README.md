# Muttslop agent worker

The worker is bundled with `@openai/codex-sdk` 0.147.0 as a Node Single
Executable Application. Run `npm run build:worker` on each release target before
`tauri build`. The resulting target-suffixed binary is discovered through
Tauri's `externalBin` configuration and does not require `node` on the user's
`PATH`. Stdout is reserved for versioned JSONL; diagnostics use stderr.
