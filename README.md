# Dr. Roadmap (`v0.4` Prototype)

**An interactive, multi-branch converging DAG planner, human-in-the-loop governance layer, and crash-safe milestone builder for AI coding agents.**

Built as a self-contained **MCP App** (`@modelcontextprotocol/sdk` + `@modelcontextprotocol/ext-apps`) and plugin for **Google Antigravity**, backed by deterministic lifecycle hooks (`hooks.json`), a portable zero-vendor-lock-in TypeScript core, and non-destructive **Obsidian** vault mirroring.

> **Status:** `v0.4.0` personal prototype (26/26 automated unit, CLI hook, portability & MCP integration tests passing). Shared for portfolio review and local evaluation — see [LICENSE](./LICENSE).

---

## Why I Built This

AI coding agents are great at generating code from scratch, but once a project grows beyond a single prompt, four things consistently go wrong:

1. **Silent Creative & Architectural Liberties:** Give an agent a rough concept and ask it to move fast, and it will quietly invent domain rules, formulas, or architectural shortcuts you never signed off on.
2. **Domain-Owner Blindness:** Raw code diffs don't tell a non-expert (or product owner) *what stakes, trade-offs, or blockers* just got locked into the design.
3. **1D "Happy-Path" Tunnel Vision:** Most AI task lists force linear checklists. Real systems branch out in parallel pillars that influence each other and converge onto testable integration milestones—more like a converging dependency tech tree than a flat to-do list.
4. **Context Rot & Session Fragility:** Long chat threads lose track of settled decisions; starting a fresh chat or recovering from a crash shouldn't mean re-explaining the entire project state.

**Dr. Roadmap** sits alongside the agent as a persistent, disk-backed visual graph (`.dr-roadmap/graph.json`) where the human owns direction, trade-off sign-off, and milestone verification, while the AI handles technical feasibility checks, dependency impact analysis, and scoped code execution.

---

## Key Capabilities

### 1. Color-Coded Governance Gates (Enforced in Code, Not Just Prompts)
- **`🟢 Green` (Resolved):** Vetted and clear to build once upstream prerequisites are satisfied.
- **`🟡 Yellow` (Workable / Needs Attention):** Tentative decision or open creative default. **The store engine structurally forbids the AI from silently flipping a Yellow node to Green**—the agent can only attach a `suggestedResolution`, which requires explicit user confirmation.
- **`🔴 Red` (Hard Stop):** Missing critical input or unresolved roadblock; blocks `start_milestone_build` across downstream milestones.
- **`👻 Ghost` (Unreviewed Concept Staging):** New ideas land in a top staging lane as unlinked dashed Ghost cards. Ghost nodes cannot be wired into committed dependencies or built until reviewed for downstream roadblocks (or cleared/parked in 1 click).

### 2. Two-Layer Briefing Cards (`Layer 1` Plain English $\leftrightarrow$ `Layer 2` Technical Spec)
- **Layer 1 (Stakes & Trade-Offs):** Plain-English goal, why a card is flagged, upstream/downstream dependency chips, and 2–3 structured options (`pros`, `cons`, `compromises`).
- **Layer 2 (Agent Execution Spec):** Module architecture, interfaces, owned `files[]`, and symbol-level `fileOwnership` maps (disambiguating shared files across features).
- **Safe Mid-Project Edits:** Editing Layer 1 on an already-built feature stages a `pendingEdit` review gate and automatically ripples **`↻ needs_retest`** flags to affected downstream checkpoints.

### 3. Multi-Branch Converging Dependency Web & Dashed Interaction Lines (`<--⚡-->`)
- **Parallel `systemGroup` Branches $\rightarrow$ `🏆 Final Goal`:** Independent subsystems fan out in parallel lanes with their own self-contained Checkpoint milestones before converging onto integration checkpoints and a `goal` anchor card.
- **Cross-Branch Tension Lines (`edgeKind: "interaction"`):** When two parallel branches mutually affect each other during design, they connect via clickable dashed `⚡` lines (`upsert_interaction_edge`) without causing false topological cycle errors or distorting Dagre layout ranks. Open interaction questions block milestone execution until resolved.
- **Anti-Conga-Line Detector:** `checkGraphLinearityWarning` detects when a graph (`>= 4` nodes) degenerates into a single-file 1D chain and prompts proper multi-branch decomposition.

### 4. Two-Tier Creative Guardrails (`CORE` vs. `MINOR`) & 3-Stop Strictness Dial
- Whenever a rough concept leaves creative or domain blanks, AI-suggested defaults are recorded in `creativeAssumptions[]` (`[Proposed Default — Approve or Tweak]`) rather than silently coded—classified as **`core`** (mechanics, schemas, irreversible architecture) or **`minor_reversible`** (tuning constants, sample labels, styling).
- A human-only (`visibility: ["app"]`) **`⚙ Policy`** Strictness Dial lets you choose between **`Hands-On`** (all defaults block), **`Balanced` *(default)*** (`core` defaults block at Yellow while `minor_reversible` defaults log visibly on cards without freezing builds), and **`Fast Prototype`** (log all defaults visibly without blocking rapid experiments).

### 5. Code-Enforced Lifecycle Hooks (`🔒 Gate: Strict` / `🔓 Quick Edit`) & Phase Switch
- **Always-On Rules + Lifecycle Hooks (`rules/AGENTS.md` + `hooks.json`):** Rather than relying on prompt memory alone, `PreInvocation` injects live `Phase` / `Gate` / `Building` state at turn start, `PreToolUse` physically denies direct `.dr-roadmap/graph.json` tampering and blocks product code edits unless a card is actively `"building"` (or the human unlocks **`🔓 Quick Edit`** via a UI-only toolbar toggle), and `Stop` prompts roadmap state sync whenever product files changed during a turn.
- **Protected Approvals (`force_ask`):** While `🔒 Gate: Strict` is ON, AI-invoked approval calls (`verify_and_archive_checkpoint`, `confirm_yellow_resolution`, `approve_creative_assumption`, `apply_reviewed_layer1_edit`) trigger Antigravity's native user confirmation prompt so an AI cannot silently self-approve, while human clicks inside the Dr. Roadmap UI execute immediately in 1 click.
- **Explicit `🧭 Planning` vs. `⚡ Build / Maintenance` Phase Mode:** Auto-transitions to `⚡ Build / Maint.` when a milestone starts and back to `🧭 Planning` once the final active Checkpoint is archived, preventing skipped visual graphing at phase boundaries without nagging during side repo chores.

### 6. Spotlight Build Tracking, 1-Click Verification Receipts & Git Restore Points
- **Live Canvas Spotlights & 1-Click `✓ Verify & Archive`:** Active builds pulse cyan (`building`), while completed clusters awaiting human verification glow warm gold (`ready_for_test` / `needs_retest`) and surface a 1-click **`✓ Verify & Archive`** button directly on the Checkpoint card.
- **Context-Hygienic Handoff Packets, Receipts & Rollback:** `verify_and_archive_checkpoint` records a structured `verificationReceipt` (`automated_test` or `manual_playtest`), collapses verified clusters into a single milestone summary card, archives working notes to `.dr-roadmap/archive/`, and tags a background Git restore point (`dr-roadmap/cp/<checkpointId>`) supporting byte-exact product file rollback (`rollback_to_checkpoint`) while keeping the roadmap intact.
- **Plain-English Symptom / Bug Finder:** Users describe observed symptoms (not file names); `create_bug_patch_node` traces `technicalSpec.files[]` / `fileOwnership`, auto-expands any collapsed milestone, attaches a visible `🔧 Patch` card, and flags downstream checkpoints for re-testing.

### 7. Non-Interrupting `Ctrl + V` Screenshot Field Notes & Obsidian Vault Mirror
- **Per-Project Isolated Field Notes:** Paste `Win + Shift + S` screenshots with `Ctrl + V` directly into the Field Notes drawer. Images decode strictly to `<ProjectRoot>/.dr-roadmap/field-notes/*.png` (never bloating `graph.json` or MCP payloads with base64) and block accidental writes inside Dr. Roadmap's own tool directories.
- **`🚩 Flag for Next AI Prompt`:** Uses MCP Apps `app.updateModelContext` + disk flags so jotting a bug note or screenshot mid-build never interrupts an active chat turn—the agent automatically reads flagged notes and screenshot files on your next prompt, with 1-click promotion to a `🔧 Bug/Patch` or `👻 Ghost` card.
- **Non-Destructive Obsidian Mirror:** Syncs wiki-linked `Roadmap Index.md`, `Platform Constraints.md`, `Field Notes.md` (`Attachments/`), `Brainstorm - <Topic>.md` drafts, and `Nodes/<id>.md` inside the target project's `.obsidian` vault. Every generated file is guarded by `<!-- dr-roadmap-managed-mirror -->`; user-authored Markdown files are **never** modified or overwritten.

---

## Architecture

The codebase is intentionally split so the core graph, governance rules, and React UI have **zero hard dependency on any single IDE**:

```mermaid
flowchart LR
  subgraph Portable["Portable Core (Zero MCP / IDE Lock-In)"]
    Schema["core/schema.ts\nData Contracts"]
    DAG["core/dag.ts\nCycle Check, MVP Reachability,\nGuardrails & Handoff Packets"]
    Store["core/store.ts\nAtomic Disk Store (.dr-roadmap/),\nObsidian Mirror & Git Snapshots"]
    UI["core/ui/*\nReact 19 + React Flow + Dagre\nCanvas, Briefing Card & Field Notes"]
  end

  subgraph Adapter["Host Bridge & MCP App Server"]
    Bridge["bridge/hostBridge.ts\n& mcpAppBridge.ts"]
    Server["server/tools.ts & workspaceState.ts\n25+ MCP Tools + ui:// Resource"]
  end

  UI <--> Bridge
  Bridge <--> Server
  Server <--> Store
  Store --> DAG
  DAG --> Schema
```

- **`dr-roadmap-mcp/core/`** — Pure TypeScript DAG engine, governance guards, atomic Windows-safe file persistence, non-destructive Obsidian mirror, background Git checkpoint snapshots, and React Flow UI components.
- **`dr-roadmap-mcp/bridge/`** — `RoadmapHostBridge` interface + `@modelcontextprotocol/ext-apps` adapter (designed so a future standalone browser HTTP/WebSocket bridge can swap in without rewriting `core/`).
- **`dr-roadmap-mcp/server/`** — Stdio MCP server (`@modelcontextprotocol/sdk`) serving 25+ roadmap/governance tools and the single-file bundled `ui://dr-roadmap/app.html` UI (`aux_pane` sidecar + `global` full-page tab).
- **`.dr-roadmap/`** — Self-hosted dogfooding graph: Dr. Roadmap was used to plan, checkpoint, and build Steps 1–3 of itself (`CP1` through `CP8_Final`).

---

## Quickstart

### Prerequisites
- **Node.js** `>= 20` (tested on Node `v24.x`) and **npm**
- **Git** (used for automatic milestone restore-point snapshots)
- **Google Antigravity** (to run the interactive MCP App sidecar / full-page plugin)

### Build & Run the Automated Test Suite
```powershell
cd dr-roadmap-mcp
npm install
npm test
```
`npm test` typechecks both the React UI and Node server, bundles the single-file `dist-ui/index.html` MCP App (`vite-plugin-singlefile`), compiles the server, and runs all **26 automated tests across 10 suites** (DAG cycle prevention, `core/` zero-lock-in portability enforcement, CLI lifecycle hook gates, 3-stop Strictness Dial, collapsed arrow folding, Obsidian mirror safety, isolated screenshot Field Notes, mid-flight requirement-edit ripples, Git checkpoint rollback, and full stdio MCP round-trips).

### Install as a Local Google Antigravity Plugin
```powershell
cd dr-roadmap-mcp
npm run build
npm run install:plugin
```
This installs `dr-roadmap` (`plugin.json`, `mcp_config.json`, generated `bin/mcp_entry.mjs`, and `skills/dr-roadmap/SKILL.md`) into `~/.gemini/config/plugins/dr-roadmap`.

---

## Current Status & Parked Scope (`v0.4` Prototype)

This started as a personal tool to keep complex multi-system builds organized, and intentionally parks three heavier features while field-testing `v0.4`:

- **Out-of-Band File-Hash Drift Reconciliation (Parked):** Inside Antigravity, `PreToolUse` and `Stop` hooks now gate unapproved edits and prompt roadmap syncs; automatic `SHA-256` file-hash reconciliation for external manual code edits (or edits made while `🔓 Quick Edit` was unlocked) is intentionally parked while weighing solo-builder flexibility vs. strict audit invalidation.
- **Multi-Agent Swarm Concurrency Leases (Parked Until Needed):** `atomicWriteFile` protects single-agent crash safety; optimistic `graphRevision` counters and shared-file leases for simultaneous parallel subagents are parked with a trigger flag until multi-agent swarm workflows are needed.
- **Standalone Browser Host (`Option B` — Parked, Portability Enforced in CI):** `core/` and `core/ui/` are continuously verified by an automated portability test to have zero `@modelcontextprotocol/*` or Antigravity imports, keeping a standalone `localhost` browser adapter a drop-in bridge swap whenever non-Antigravity hosting is needed.

---

## License

Copyright © 2026 Colin (C-Noxen). **All Rights Reserved — Evaluation & Portfolio Review Only.**  
You are welcome to clone, build, and run this repository locally for personal evaluation and technical review. Commercial use, enterprise deployment, and redistribution require prior written permission. See [LICENSE](./LICENSE) for full terms.
