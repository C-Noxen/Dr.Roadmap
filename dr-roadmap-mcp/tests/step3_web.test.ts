import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { checkGraphLinearityWarning, getMvpAnalysis } from "../core/dag.js";
import { MIRROR_MARKER } from "../core/obsidianMirror.js";
import { RoadmapStore } from "../core/store.js";
import { buildFoldedGraphView } from "../core/ui/layout.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

describe("Step 3 Branch A (CP7_Web) — Converging Web, Creative Guardrails & Brainstorm Drafts", () => {
  it("flags 1D single-file conga-line graphs with linearityWarning and clears it on parallel branches converging onto a goal", async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "dr-roadmap-cp7-lin-"));
    try {
      const store = new RoadmapStore(tmpDir);
      await store.upsertCommittedNode({
        id: "n1",
        title: "Step 1",
        status: "green",
        stage: "mvp",
        plainSummary: "First step",
      });
      await store.upsertCommittedNode({
        id: "n2",
        title: "Step 2",
        status: "green",
        stage: "mvp",
        plainSummary: "Second step",
        upstreamIds: ["n1"],
      });
      await store.upsertCommittedNode({
        id: "n3",
        title: "Step 3",
        status: "green",
        stage: "mvp",
        plainSummary: "Third step",
        upstreamIds: ["n2"],
      });
      const { graph: chainGraph } = await store.upsertCommittedNode({
        id: "n4",
        title: "Step 4",
        status: "green",
        stage: "mvp",
        plainSummary: "Fourth step",
        upstreamIds: ["n3"],
      });

      const warning = checkGraphLinearityWarning(chainGraph);
      assert.ok(warning && warning.includes("Single-file linear chain detected"));

      // Add a second parallel branch converging onto a Final Goal card
      await store.upsertCommittedNode({
        id: "b1",
        title: "Parallel Branch Pillar",
        systemGroup: "Sphere Grid",
        status: "green",
        stage: "later",
        plainSummary: "Independent progression branch",
      });
      const { graph: webGraph } = await store.upsertCommittedNode({
        id: "goal_game",
        title: "Playable JRPG Arena Slice",
        nodeType: "goal",
        status: "green",
        stage: "mvp",
        plainSummary: "All branches converge here.",
        upstreamIds: ["n4", "b1"],
      });

      assert.equal(checkGraphLinearityWarning(webGraph), null);
      const mvp = getMvpAnalysis(webGraph);
      assert.ok(
        mvp.requiredNodeIds.includes("b1"),
        "Goal node pulls parallel branch prerequisites into MVP subgraph"
      );
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it("enforces creative-liberty guardrails and cross-branch interaction gates before milestone builds", async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "dr-roadmap-cp7-guard-"));
    try {
      const store = new RoadmapStore(tmpDir);

      // Attempting to commit a node as GREEN with an unapproved creative assumption auto-guards to YELLOW
      const { node: combatNode } = await store.upsertCommittedNode({
        id: "t_combat",
        title: "Turn-Based Combat",
        systemGroup: "Combat",
        status: "green",
        stage: "mvp",
        plainSummary: "ATB or strict turn order combat loop.",
        creativeAssumptions: [
          {
            id: "ca_turn_order",
            summary: "Turn order formula",
            proposedDefault: "Strict speed-stat initiative queue (FFX CTB style)",
            approved: false,
          },
        ],
      });
      assert.equal(combatNode.status, "yellow");
      assert.match(
        combatNode.blockerReason ?? "",
        /\[Proposed Default — Approve or Tweak\]/
      );

      await store.upsertCommittedNode({
        id: "t_grid",
        title: "Sphere Grid Progression",
        systemGroup: "Progression",
        status: "green",
        stage: "mvp",
        plainSummary: "Board-based stat & skill unlocks.",
      });

      // Wire a dashed cross-branch interaction line (does NOT trigger a cycle even when both feed cp_arena)
      const { edge: ixEdge } = await store.upsertInteractionEdge({
        source: "t_combat",
        target: "t_grid",
        interactionQuestion: "Do unlocked grid skills cost MP or cooldown turns in combat?",
      });
      assert.equal(ixEdge.edgeKind, "interaction");
      assert.equal(ixEdge.resolved, false);

      const { graph: beforeApprovalGraph } = await store.upsertCommittedNode({
        id: "cp_arena",
        title: "CP1: Combat + Grid Slice",
        nodeType: "checkpoint",
        status: "green",
        stage: "mvp",
        plainSummary: "Verify combat uses grid unlocks.",
        upstreamIds: ["t_combat", "t_grid"],
        checkpointMeta: {
          clusterNodeIds: ["t_combat", "t_grid"],
          acceptanceCriteria: "Skills unlocked on grid work in battle",
          userVerified: false,
          collapsed: false,
        },
      });

      // Verify layout preserves both prerequisite and dashed interaction edges cleanly
      const folded = buildFoldedGraphView(beforeApprovalGraph);
      assert.equal(
        folded.visibleEdges.filter((e) => e.edgeKind === "interaction").length,
        1
      );
      assert.ok(
        folded.positions["t_combat"].x < folded.positions["cp_arena"].x
      );

      // 1. startMilestoneBuild MUST block while creativeAssumption is unapproved
      await assert.rejects(
        () => store.startMilestoneBuild("cp_arena"),
        /creative assumption\(s\) await user sign-off/
      );

      // User tweaks and approves the creative assumption -> combatNode flips cleanly to GREEN
      const { node: approvedCombat } = await store.approveCreativeAssumption({
        nodeId: "t_combat",
        assumptionId: "ca_turn_order",
        approved: true,
        updatedChoice: "FFX CTB turn queue with visible timeline preview",
      });
      assert.equal(approvedCombat.status, "green");
      assert.equal(approvedCombat.blockerReason, null);

      // 2. startMilestoneBuild MUST still block while cross-branch interaction question is unresolved
      await assert.rejects(
        () => store.startMilestoneBuild("cp_arena"),
        /cross-branch interaction question\(s\) remain unresolved/
      );

      // Resolve cross-branch interaction question -> milestone build succeeds and includes approvedCreativeRules!
      await store.upsertInteractionEdge({
        source: "t_combat",
        target: "t_grid",
        interactionQuestion: "Do unlocked grid skills cost MP or cooldown turns in combat?",
        resolved: true,
        resolutionSummary: "Grid skills use per-skill cooldown turns (zero MP bar needed for MVP).",
      });

      const { plan } = await store.startMilestoneBuild("cp_arena");
      const combatPacket = plan.packets.find((p) => p.nodeId === "t_combat");
      assert.ok(combatPacket);
      assert.deepEqual(combatPacket.approvedCreativeRules, [
        {
          summary: "Turn order formula",
          approvedChoice: "FFX CTB turn queue with visible timeline preview",
        },
      ]);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it("writes non-destructive Obsidian Brainstorm drafts via MCP without overwriting user-authored files", async () => {
    const tmpWorkspace = await fs.mkdtemp(
      path.join(os.tmpdir(), "dr-roadmap-cp7-mcp-")
    );
    const tmpDataDir = await fs.mkdtemp(
      path.join(os.tmpdir(), "dr-roadmap-cp7-data-")
    );

    const serverEntry = path.resolve(__dirname, "..", "server", "index.js");
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [
        serverEntry,
        "--data-dir",
        tmpDataDir,
        "--default-workspace",
        tmpWorkspace,
      ],
    });

    const client = new Client(
      { name: "cp7-web-verifier", version: "0.3.0" },
      { capabilities: {} }
    );

    try {
      const vaultDir = path.join(tmpWorkspace, "DesignVault");
      await fs.mkdir(path.join(vaultDir, ".obsidian"), { recursive: true });

      // Pre-create a user-authored `Brainstorm - Magic.md` WITHOUT MIRROR_MARKER to prove we never overwrite it
      const userMagicPath = path.join(vaultDir, "Brainstorm - Magic.md");
      await fs.writeFile(userMagicPath, "# My Sacred Magic Notes\nDo not overwrite!\n", "utf8");

      await client.connect(transport);

      const draftRes = await client.callTool({
        name: "write_brainstorm_draft",
        arguments: {
          workspacePath: tmpWorkspace,
          topic: "Magic",
          systemGroup: "Combat",
          overview: "Expanding elemental spell combos.",
          sections: [
            {
              heading: "Core User Idea",
              content: "Fire and oil interact on tiles.",
            },
            {
              heading: "Combo Damage Multiplier",
              content: "1.5x bonus damage when igniting oil tiles.",
              isProposedDefault: true,
            },
          ],
          proposedDefaults: [
            {
              summary: "Friendly fire on tile hazards",
              proposedDefault: "Affects both enemies and party members",
            },
          ],
        },
      });

      const draftText = (draftRes.content as Array<{ text?: string }>)[0]?.text ?? "";
      assert.match(draftText, /Brainstorm - Magic \(AI Draft\)/);

      // User's sacred file must be 100% untouched
      assert.equal(
        await fs.readFile(userMagicPath, "utf8"),
        "# My Sacred Magic Notes\nDo not overwrite!\n"
      );

      // Managed AI Draft exists with MIRROR_MARKER and [Proposed Default — Approve or Tweak]
      const aiDraftRaw = await fs.readFile(
        path.join(vaultDir, "Brainstorm - Magic (AI Draft).md"),
        "utf8"
      );
      assert.ok(aiDraftRaw.startsWith(MIRROR_MARKER));
      assert.match(aiDraftRaw, /\[Proposed Default — Approve or Tweak\]/);

      // Roadmap Index.md links both original user note and AI brainstorm draft separately
      const indexRaw = await fs.readFile(
        path.join(vaultDir, "Roadmap Index.md"),
        "utf8"
      );
      assert.match(indexRaw, /## Your Original Obsidian Brainstorm Notes/);
      assert.match(indexRaw, /\[\[Brainstorm - Magic\]\]/);
      assert.match(indexRaw, /## AI-Assisted Brainstorm Drafts/);
      assert.match(indexRaw, /\[\[Brainstorm - Magic \(AI Draft\)\]\]/);
    } finally {
      await client.close();
      await fs.rm(tmpWorkspace, { recursive: true, force: true });
      await fs.rm(tmpDataDir, { recursive: true, force: true });
    }
  });
});
