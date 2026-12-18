# Per-Window Project Chooser & Dev Folder Auto-Discovery (`PATCH-1`)

- **Type:** patch
- **Lifecycle:** committed
- **Status Flag:** GREEN
- **Build State:** built
- **Stage:** MVP
- **Queued for AI Review:** No

## Layer 1 — Plain English Goal
Auto-discover sibling Dev/Obsidian project folders, isolate per-window workspace state, and show a 1-click Project Chooser whenever Antigravity launches the pane with empty {} arguments.

## Symptom / Bug Report
- **Observed Behavior:** Opening Dr. Roadmap from the + menu in a new Antigravity window (RPG_TEST_CONCEPT-test01) still showed the previous Dr. Roadmap project instead of the new window's project.
- **Culprit Node:** `T6.1`
- **Root Cause:** Antigravity shares one global MCP server process across windows and invokes + menu entrypoints with empty {} arguments (no window folder path), causing fallback to the last global workspacePath.

## Dependencies
- **Upstream Prerequisites:** `T6.1`
- **Downstream Dependents:** `CP6`

## Layer 2 — Technical Specification
- **Architecture:** Auto-discover sibling Dev/Obsidian folders + per-window pinned workspacePath + 1-click Window Project Chooser on {} launches
- **Interfaces:** CandidateWorkspace, discoverCandidateWorkspaces, launchedWithoutWorkspaceArg
- **Target Files:** `dr-roadmap-mcp/server/workspaceState.ts`, `dr-roadmap-mcp/server/tools.ts`, `dr-roadmap-mcp/bridge/mcpAppBridge.ts`, `dr-roadmap-mcp/core/ui/RoadmapApp.tsx`, `dr-roadmap-mcp/core/ui/WelcomeOverlay.tsx`
- **Sanity Check:** npm test
