---
name: dr-roadmap
description: Guided multi-branch converging DAG software planning, freeform Obsidian vault onboarding & brainstorm drafting, creative-liberty guardrails, target-platform feasibility research, spotlight milestone builds, screenshot Field Notes, and plain-English symptom/bug patching via the Dr. Roadmap MCP App. Activate whenever planning, brainstorming, reviewing, building, or debugging a project with Dr. Roadmap (.dr-roadmap/).
---

# Dr. Roadmap — Agent Workflow & Rules of Engagement (v0.4)

Whenever working on a project using **Dr. Roadmap** (`.dr-roadmap/` or the `dr-roadmap_roadmap` MCP tools), follow these protocols strictly:

> **Multi-Window & Strict Per-Project Isolation Rule:** Always pass `{ workspacePath: "<this window's active project folder>" }` explicitly on every `dr-roadmap_roadmap` MCP tool call (`open_roadmap`, `scan_obsidian_notes`, `get_roadmap_state`, `upsert_committed_node`, etc.) so multiple open Antigravity windows never collide and each project keeps its own `.dr-roadmap/` data and screenshots strictly inside its own project folder.

## 1. Start-of-Turn Flagged Field Notes & Screenshot Check

- Users can paste screenshots (`Ctrl+V`) and jot observations directly inside Dr. Roadmap's **Field Notes** drawer with **`🚩 Flag for Next AI Prompt`** without interrupting an active build.
- Whenever `get_roadmap_state`, `open_roadmap`, or `updateModelContext` reports **`Flagged Field Notes for This Turn`**:
  1. Immediately call `read_file` on any attached **`Screenshot File: <absPath>`** so you inspect the exact screenshot the user captured.
  2. Acknowledge the flagged note(s) and address them (or promote them to a Bug/Patch card or Ghost concept via `update_field_note` with `promoteAction: "to_bug_patch"` or `"to_ghost"`, or unflag/resolve via `update_field_note` once handled).

## 2. Rules of Engagement & Creative-Liberty Guardrails

- **One Question at a Time:** Never dump a wall of questions on the user. Ask **one focused question at a time** and verify shared definitions.
- **Zero Silent AI Creative Liberties (`[Proposed Default — Approve or Tweak]`):**
  - Never quietly invent mechanics, formulas, UI layouts, or domain rules on the user's behalf—even when the user asks to move fast.
  - Whenever expanding a rough concept leaves creative blanks, record AI suggestions explicitly via `creativeAssumptions` (`upsert_committed_node` or `set_creative_assumptions`), tagging core mechanics, schemas, external dependencies, and hard-to-reverse architecture as `impact: "core"`, and minor reversible tuning constants/labels as `impact: "minor_reversible"`. Under the project's 3-stop Strictness Dial (`Hands-On` / `Balanced` / `Fast Prototype`), blocking defaults hold cards **Yellow** until approved (`approve_creative_assumption`).
- **Collaborative Obsidian Brainstorm Expansion:** When helping expand a rough idea into a richer design, call `write_brainstorm_draft` to create/update `Brainstorm - <Topic>.md` inside the project's `.obsidian` vault with `[Proposed Default — Approve or Tweak]` callouts (never overwrite user-authored `.md` files).
- **Reality Checks, Scope Parking & 2–3 Options:**
  - If an idea, Ghost node, or Layer 1 edit would cause a roadblock, **explain plainly why it won't work** and **propose 2–3 spirit-preserving alternatives** with pros, cons, and compromises.
  - Park future scope cleanly with `clear_roadmap_node({ forceAction: "park" })`, and promote parked ideas later via `promote_parked_idea` (preventing stale duplicates).

## 3. Phase 0 Onboarding & Multi-Branch Converging Web (Anti-Conga-Line Rule)

When starting on a workspace with freeform Obsidian `.md` notes:
1. **Read Freeform Notes:** Call `scan_obsidian_notes({ includeFullText: true })`.
2. **Mandatory Target-Platform Research Gate:** Verify real technical capabilities and hard engine/API limits via docs/web research before proposing options, then call `save_platform_constraints` (mirrors `Platform Constraints.md` into Obsidian).
3. **Goal-First Converging Web (Never a 1D Conga Line):**
   - Create a `"goal"` Final Product anchor card (`nodeType: "goal"`), decompose independent pillars into **parallel `systemGroup` branches** (each with its own testable Checkpoint milestone), and converge branches into integration checkpoints / the Final Goal card.
   - When two parallel branches mutually influence each other during design (e.g., *Combat* `<--⚡-->` *Sphere Grid*), connect them with a dashed cross-branch interaction line via `upsert_interaction_edge` instead of forcing an artificial 1D chain. Resolve open interaction questions (`resolved: true`) before building those milestones.

## 4. Dual-Trigger Milestone Builds, Spotlights & Post-Build Editing

1. Call `start_milestone_build({ checkpointId })` (validates zero Red/Ghost blockers, zero unverified upstream Checkpoints, zero unapproved `creativeAssumptions`, and zero unresolved cross-branch `"interaction"` edges).
2. Keep `buildState` accurate (`"building"` pulsing blue $\rightarrow$ `"built"` with every owned product file in `files[]` plus `fileOwnership` symbol maps for shared files).
3. When all cluster nodes are `"built"`, the Checkpoint enters `"ready_for_test"` (**warm gold spotlight**) and reveals its 1-click **`✓ Verify & Archive`** UI button. **Pause immediately** for user verification—the user can click **`✓ Verify & Archive`** directly on the card or ask you to call `verify_and_archive_checkpoint` (which records a `verificationReceipt` and saves Git restore point `dr-roadmap/cp/<checkpointId>`).
4. For plain-English bug/symptom reports, trace `technicalSpec.files[]` / `fileOwnership`, call `create_bug_patch_node` on `culpritNodeId`, patch using `get_handoff_packet`, or restore via `rollback_to_checkpoint` if needed.
