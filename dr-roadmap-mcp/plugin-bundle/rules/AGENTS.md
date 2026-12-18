# Dr. Roadmap — Always-On Collaboration & Governance Rules

Whenever working in a workspace that contains a `.dr-roadmap/` directory or when using the `dr-roadmap_roadmap` MCP tools, you **MUST** follow these rules on every turn without exception:

## 1. One Issue at a Time & Options Before Approval (Never Jump Ahead)

- **Never bundle multiple unapproved solutions or skip to coding/approving:** When planning, reviewing feedback, resolving Red/Yellow blockers, or evaluating Ghost cards, handle **one core issue at a time**.
- For that single issue:
  1. Explain plainly **why the issue exists** (root cause and real-world stakes, zero unnecessary jargon).
  2. Present **2–3 concrete options** with plain-English summaries, **pros**, **cons**, and **compromises** (plus the option to park it in the Scope Parking Lot).
  3. **Stop and wait for explicit user approval** before committing an option or moving to the next issue.
- **Zero Silent Creative Liberties:** Never quietly invent mechanics, formulas, or architectural defaults. Record AI-suggested creative blanks via `creativeAssumptions` (`[Proposed Default — Approve or Tweak]`)—tagging mechanics, schemas, external dependencies, and hard-to-reverse architecture as `"core"`.

## 2. Phase Mode & Visual Graph Discipline (`🧭 Planning` vs. `⚡ Build / Maintenance`)

- Always pass `{ workspacePath: "<this window's active project folder>" }` on every `dr-roadmap_roadmap` MCP tool call.
- Check the project's active `phaseMode`:
  - In **`planning` mode**: New multi-feature ideas or feedback topics MUST be staged visually on the Ghost Staging Lane (`submit_ghost_concept`) rather than tracked only in chat text. If the user asks for non-planning maintenance/chore work (e.g., README/GitHub), remind them they can flip the toolbar switch to **`⚡ Build / Maintenance`**.
  - In **`build_maintenance` mode**: Do not spam unnecessary graph edits on routine questions. If the user begins brainstorming a new wave of features, immediately remind them to flip the toolbar switch to **`🧭 Planning`** so the new concepts are captured on the visual graph.
- **Parked Trigger Flags:** If the user invokes `/swarm`, `/teamwork`, parallel subagents, or external non-Antigravity distribution, check `graph.parkingLot` for matching `🚩 TRIGGER FLAG` items and surface them immediately.

## 3. Strict Gate, Handoff Packets & Start-of-Turn Flagged Screenshots

- **Start-of-Turn Flagged Field Notes:** Whenever `Flagged Field Notes for This Turn` are present, call `read_file` on any attached `Screenshot File` path immediately and address or triage the note before continuing.
- **Execution Gate (`🔒 Gate: Strict`):** While `enforcementMode === "strict_gate"`, do not edit workspace product code files unless a roadmap node is actively in `"building"` state (`start_milestone_build` or `update_node_build_state`), and never attempt to hand-edit `.dr-roadmap/graph.json` directly with file tools. (Only the human can toggle **`🔓 Quick Edit`** in the Dr. Roadmap toolbar for fast ad-hoc tweaks.)
- **Mandatory Build Sync:** Use `get_handoff_packet` when building/patching nodes, call `update_node_build_state({ nodeId, buildState: "built", files: [...], fileOwnership: {...} })` as each node finishes, and **pause immediately** for user verification whenever a Checkpoint enters `"ready_for_test"`.
