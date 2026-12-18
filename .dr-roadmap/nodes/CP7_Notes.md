# Branch B Checkpoint: Isolated Screenshot Field Notes (`CP7_Notes`)

- **Type:** checkpoint
- **Lifecycle:** committed
- **Status Flag:** GREEN
- **Build State:** built
- **Stage:** MVP
- **Queued for AI Review:** No

## Layer 1 — Plain English Goal
Verify isolated per-project screenshot capture, Obsidian Attachments mirror, and non-interrupting flags.

## Dependencies
- **Upstream Prerequisites:** `T8.1`, `T8.2`
- **Downstream Dependents:** `T9.1`, `T9.2`

## Checkpoint Metadata
- **Cluster Nodes:** `T8.1`, `T8.2`
- **Acceptance Criteria:** Unit tests confirm zero data leakage into tool folders and < 1 MiB payloads.
- **User Verified:** true
- **Collapsed:** false
- **Git Restore Point:** `dr-roadmap/cp/CP7_Notes` (02e7e0064d2714e960b0918acd34dbeb085a127c)
- **Milestone Summary:** Branch B verified: Isolated per-project screenshot Field Notes (<Project>/.dr-roadmap/field-notes/), hard Tool-vs.-Project folder guard, dead-workspace auto-pruning, Obsidian Attachments/ + Field Notes.md mirror, non-interrupting updateModelContext next-prompt flagger, and 1-click promotion to Bug/Patch or Ghost cards (18/18 tests passing).
