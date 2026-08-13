# muttslop

> Stop prompting. Start shipping work that can be understood, inspected, and repeated.

**muttslop** is an opinionated workflow for getting software built with coding agents. It replaces the usual prompt-and-pray loop with a process that makes agent work predictable, digestible, easy to track, and easy to debug.

Instead of jumping from a request straight into code, muttslop first establishes what the problem is, closes important gaps in context, breaks the work into meaningful phases, and creates a concrete implementation plan for one phase at a time. Every phase produces artifacts that explain what the agent understood, what it changed, and how the result was judged.

This repository is currently an early desktop-app prototype and a description of the workflow it will implement.

## Why muttslop?

Prompt-driven coding works well until the task becomes ambiguous, long-running, or large enough to span several systems. Then context disappears into chat history, assumptions go unrecorded, plans drift away from the implementation, and failures become difficult to diagnose.

muttslop treats agent work as a visible process rather than a stream of messages. The goal is to make it easy to answer:

- What are we trying to accomplish?
- What did the agent learn about the existing system?
- Which assumptions and decisions were made?
- What remains unclear?
- How was the work divided, and why?
- What is being implemented right now?
- What changed, and did it satisfy the success criteria?
- If something failed, where did the workflow go wrong?

## The workflow

```mermaid
flowchart TD
    A[Problem] --> B[Analysis]
    B --> C{Enough context?}
    C -- No --> D[Explore]
    D --> C
    C -- Yes --> E[Planning]
    E --> F[Phase breakdown]
    F --> G{Missing details?}
    G -- Yes --> H[Explore]
    H --> F
    G -- No --> I[Implementation plan<br/>for the next phase]
    I --> J[Implement]
    J --> K{Acceptance criteria met?}
    K -- No --> L[Debug and revise]
    L --> I
    K -- Yes, more phases --> I
    K -- Yes, all phases done --> M[Complete]
```

The loops are intentional. muttslop should pause for exploration whenever unresolved decisions would make implementation unreliable. It should also plan, implement, and evaluate one phase before committing to the details of the next.

## Stages

### 1. Problem

The user presents a problem, product, feature, or change. This is the initial intent, not yet an implementation prompt.

**Output:** a concise problem statement and the desired outcome.

### 2. Analysis

The agent inspects the current state and compares it with the desired state. It identifies constraints, dependencies, affected systems, risks, and concrete success markers.

**Output:** a grounded description of what exists, what needs to change, and what “done” means.

### 3. Question

Before planning, the workflow checks whether enough context exists to proceed responsibly. Questions may be product-level—such as the intended user experience—or technical, such as the backend, data model, security requirements, or supported platforms.

Questions should be specific and consequential. The workflow should not block on preferences that can be inferred safely or changed cheaply.

**Output:** either a readiness decision or a focused list of unresolved questions.

### 4. Explore

When context is missing, the agent investigates the repository, available documentation, constraints, and possible approaches. It asks the user only for decisions that cannot be established from the available evidence.

Exploration feeds its findings back into the readiness check. It is complete when the remaining uncertainty is small enough to plan without guessing at important requirements.

**Output:** findings, resolved questions, recorded decisions, and any explicit assumptions.

### 5. Planning

Planning defines the broad shape of the solution. For a full application, that might include the client, authentication, persistence, and backend services. For a small feature, it might be a single function and one schema change.

This stage describes the architecture of the work without prematurely specifying every line-level edit.

**Output:** the proposed approach, major components, dependencies, risks, and validation strategy.

### 6. Breakdown

The work is divided into independently understandable phases. Each phase represents a useful increment with a bounded goal and clear completion criteria. Small changes may need only one phase; larger projects may require many.

For example, a collaborative notes application might be broken down into:

1. Define the data model and API, then allow a client to create a note.
2. Build an interactive canvas where a user can place a note.
3. Extend the canvas and interaction model to the full experience.

If breaking down the work exposes unresolved UX or technical decisions, the workflow returns to exploration before continuing.

**Output:** an ordered phase list, with a goal, scope, dependencies, and acceptance criteria for each phase.

### 7. Implementation plan

A detailed plan is created only for the next phase. It names the files and systems involved, the specific behavior to add or change, the order of operations, and the checks that will prove the phase works.

Planning one phase at a time keeps later plans from being built on assumptions invalidated by earlier implementation work.

**Output:** an executable, step-by-step plan for the active phase.

### 8. Implement and evaluate

The agent executes the active plan, records meaningful deviations, and evaluates the result against the phase's acceptance criteria. Failures return to diagnosis and revision with the relevant context preserved. A passing phase becomes the foundation for planning the next one.

**Output:** the code changes, verification evidence, decisions made during implementation, and an updated project state.

## What muttslop should make visible

Each project should have a durable record of:

- the original problem and current definition of done;
- analysis findings and repository evidence;
- open questions, answers, assumptions, and decisions;
- the high-level solution and ordered phase breakdown;
- the active phase and its implementation plan;
- progress, changes, verification results, and failures;
- enough history to understand why the current state exists.

The exact storage format is still evolving, but these artifacts should be readable by both people and agents without reconstructing the project from an entire chat transcript.

## Design principles

- **Context before code.** Inspect and understand the problem before proposing edits.
- **Questions should unblock decisions.** Ask only when the answer materially changes the work.
- **Progress should be inspectable.** The active phase, its status, and its evidence should always be obvious.
- **Plans should stay close to execution.** Detail the next phase, not a speculative future built on untested assumptions.
- **Success must be testable.** Every phase needs explicit acceptance criteria and verification evidence.
- **Failures are workflow data.** Preserve enough context to locate whether a failure came from analysis, assumptions, planning, implementation, or validation.
- **Humans remain in control.** Agents can explore and execute, but important product decisions and meaningful scope changes stay visible.

## Current status

muttslop is at the prototype stage. The repository currently contains a Tauri 2 desktop shell with a React and TypeScript frontend. The workflow described above is the product direction, not a claim that all of these capabilities are implemented today.

The immediate product work is to turn the workflow into an interface where a user can:

- create and refine a problem statement;
- review analysis and answer blocking questions;
- inspect the proposed phases and their acceptance criteria;
- approve and follow the active implementation plan;
- see changes, verification evidence, failures, and decisions in one place;
- resume work without losing the reasoning behind the current state.

## Tech stack

- [Tauri 2](https://tauri.app/) for the desktop application
- [React 19](https://react.dev/) and TypeScript for the interface
- [Vite](https://vite.dev/) for frontend tooling
- [Tailwind CSS 4](https://tailwindcss.com/) and [shadcn/ui](https://ui.shadcn.com/) for the design system
- Rust for native Tauri commands

## Development

### Prerequisites

- Node.js and npm
- Rust and Cargo
- The [platform prerequisites required by Tauri](https://v2.tauri.app/start/prerequisites/)

### Run the desktop app

```bash
cd app
npm install
npm run tauri dev
```

### Run the frontend only

```bash
cd app
npm install
npm run dev
```

### Build

```bash
cd app
npm run build
npm run tauri build
```

## Contributing

muttslop is still defining its core model. Contributions are most useful when they improve the workflow's clarity, observability, or ability to recover from failure. When proposing a feature, include the problem it solves, where it belongs in the workflow, and how its success can be evaluated.

## License

No license has been selected yet.
