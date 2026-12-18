/**
 * Bootstrap demo for Checkpoint 1 (CP1):
 * Seeds `.dr-roadmap/` in the Dr. Roadmap workspace with Step 1's actual build DAG,
 * reloads it from disk in a fresh RoadmapStore instance (simulating crash/new-chat recovery),
 * and prints the live MVP status and generated files.
 */

import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { getMvpAnalysis, RoadmapStore, topologicalSort } from "../core/index.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const workspaceRoot = path.resolve(__dirname, "..", "..", "..");
const store = new RoadmapStore(workspaceRoot);

await store.loadOrCreate(
  "Dr. Roadmap — Step 1 (DAG MCP App)",
  "Build an interactive multi-branch converging DAG roadmap inside Antigravity with crash-safe disk persistence."
);

// Cluster 1
await store.upsertCommittedNode({
  id: "T1.1",
  title: "Initialize TypeScript Project",
  status: "green",
  stage: "mvp",
  plainSummary: "Set up package.json and strict TypeScript config using permissive open-source tools.",
  position: { x: 80, y: 80 },
  technicalSpec: {
    architecture: "NodeNext ESM TypeScript build",
    interfaces: "npm scripts: build, typecheck, test",
    files: ["dr-roadmap-mcp/package.json", "dr-roadmap-mcp/tsconfig.json"],
    sanityCheck: "npm run typecheck",
  },
});

await store.upsertCommittedNode({
  id: "T1.2",
  title: "Core Schema & DAG Validation",
  status: "green",
  stage: "mvp",
  plainSummary: "Prevent circular arrows, track MVP blockers, and enforce Yellow-flag confirmation rules.",
  position: { x: 80, y: 210 },
  upstreamIds: ["T1.1"],
  technicalSpec: {
    architecture: "Zero-dependency portable TypeScript modules",
    interfaces: "RoadmapGraph, validateDag, getMvpAnalysis, buildHandoffPacket",
    files: ["dr-roadmap-mcp/core/schema.ts", "dr-roadmap-mcp/core/dag.ts"],
    sanityCheck: "npm test",
  },
});

await store.upsertCommittedNode({
  id: "T1.3",
  title: "Crash-Safe Storage & Archiving",
  status: "green",
  stage: "mvp",
  plainSummary: "Save every node and position atomically to .dr-roadmap/ and archive completed milestones.",
  position: { x: 80, y: 340 },
  upstreamIds: ["T1.2"],
  technicalSpec: {
    architecture: "Atomic sibling temp-file write + Windows rename retry",
    interfaces: "RoadmapStore",
    files: ["dr-roadmap-mcp/core/store.ts"],
    sanityCheck: "npm test",
  },
});

await store.upsertCommittedNode({
  id: "CP1",
  title: "Checkpoint 1: Core Engine Verified",
  nodeType: "checkpoint",
  status: "yellow",
  stage: "mvp",
  plainSummary: "Verify DAG cycle prevention, crash-safe file persistence, Ghost nodes, and archiving.",
  blockerReason: "Awaiting user approval of Checkpoint 1 test results before advancing to Cluster 2.",
  position: { x: 380, y: 210 },
  upstreamIds: ["T1.3"],
  checkpointMeta: {
    clusterNodeIds: ["T1.1", "T1.2", "T1.3"],
    acceptanceCriteria: "Automated unit tests pass and sample .dr-roadmap/ graph reloads cleanly from disk.",
    userVerified: false,
    collapsed: false,
  },
});

// Cluster 2
await store.upsertCommittedNode({
  id: "T2.1",
  title: "MCP Server & Tools",
  status: "green",
  stage: "mvp",
  plainSummary: "Expose local tools so Antigravity can read, update, and display the roadmap in Side Pane and Full-Page views.",
  position: { x: 680, y: 120 },
  upstreamIds: ["CP1"],
});

await store.upsertCommittedNode({
  id: "T2.2",
  title: "Antigravity UI Bridge",
  status: "green",
  stage: "mvp",
  plainSummary: "Connect UI buttons (like Discuss with AI) to Antigravity chat with a Full-Page queue fallback.",
  position: { x: 680, y: 240 },
  upstreamIds: ["T2.1"],
});

await store.upsertCommittedNode({
  id: "T2.3",
  title: "Local Plugin & Rules Skill Bundle",
  status: "green",
  stage: "mvp",
  plainSummary: "Register the local dr-roadmap plugin and bundle Rules of Engagement so every new chat knows the workflow.",
  position: { x: 680, y: 360 },
  upstreamIds: ["T2.2"],
});

await store.upsertCommittedNode({
  id: "CP2",
  title: "Checkpoint 2: Live Antigravity Connection",
  nodeType: "checkpoint",
  status: "yellow",
  stage: "mvp",
  plainSummary: "Verify the plugin opens inside Antigravity Side Pane & Full-Page tabs and saves changes to disk.",
  blockerReason: "Scheduled after Checkpoint 1 is approved.",
  position: { x: 960, y: 240 },
  upstreamIds: ["T2.3"],
  checkpointMeta: {
    clusterNodeIds: ["T2.1", "T2.2", "T2.3"],
    acceptanceCriteria: "Side pane & full-page views render and round-trip an edit to .dr-roadmap/graph.json.",
    userVerified: false,
    collapsed: false,
  },
});

// Cluster 3
await store.upsertCommittedNode({
  id: "T3.1",
  title: "Obsidian-Style Directional Graph Canvas",
  status: "green",
  stage: "mvp",
  plainSummary: "Interactive dark graph with directional arrows, Red/Yellow/Green flags, Ghost nodes, and Auto-Arrange.",
  position: { x: 1240, y: 150 },
  upstreamIds: ["CP2"],
});

await store.upsertCommittedNode({
  id: "T3.2",
  title: "Briefing Card & Concept Intake UI",
  status: "green",
  stage: "mvp",
  plainSummary: "Node window showing Stakes & Blockers -> Options -> Collapsed Edit Layers, plus Ghost concept submission and Clear button.",
  position: { x: 1240, y: 310 },
  upstreamIds: ["T3.1"],
});

await store.upsertCommittedNode({
  id: "CP3",
  title: "Checkpoint 3: Full Step 1 Demo",
  nodeType: "checkpoint",
  status: "yellow",
  stage: "mvp",
  plainSummary: "End-to-end interactive test inside Antigravity including session/crash persistence check.",
  blockerReason: "Scheduled after Checkpoint 2 is approved.",
  position: { x: 1520, y: 230 },
  upstreamIds: ["T3.2"],
  checkpointMeta: {
    clusterNodeIds: ["T3.1", "T3.2"],
    acceptanceCriteria: "User tests flags, Ghost nodes, Yellow confirmation, milestone collapsing, and new-chat recovery.",
    userVerified: false,
    collapsed: false,
  },
});

// Reload from a brand-new RoadmapStore instance to prove crash/new-chat recovery!
const freshSessionStore = new RoadmapStore(workspaceRoot);
const reloaded = await freshSessionStore.load();
const ordered = topologicalSort(reloaded);
const mvp = getMvpAnalysis(reloaded);

console.log("=== Reloaded Graph from Disk (.dr-roadmap/graph.json) ===");
console.log(`Project: ${reloaded.projectName}`);
console.log(`Nodes persisted: ${reloaded.nodes.length} | Edges persisted: ${reloaded.edges.length}`);
console.log(`Topological build order: ${ordered.map((n) => n.id).join(" -> ")}`);
console.log(`MVP required nodes (${mvp.requiredNodeIds.length}): ${mvp.requiredNodeIds.join(", ")}`);
console.log(`Yellow checkpoints awaiting review: ${mvp.yellowAttentionIds.join(", ")}`);
