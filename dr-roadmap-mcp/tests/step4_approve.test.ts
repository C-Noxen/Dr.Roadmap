import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { canTriggerCheckpointBuild } from "../core/dag.js";
import { RoadmapStore } from "../core/store.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const pkgRoot = path.resolve(__dirname, "..", "..");

interface HookEvaluatorModule {
  evaluateHookPayload: (payload: Record<string, unknown>) => {
    decision?: string;
    reason?: string;
  };
}

describe("Step 4 Branch B (CP9_Approve) — UI Verify Receipts, Approval Gate & 3-Stop Strictness Dial", () => {
  it("enforces 3-stop Strictness Dial (hands_on / balanced / fast_prototype) on core vs. minor_reversible creative defaults", async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "dr-rm-cp9-dial-"));
    try {
      const store = new RoadmapStore(tmpDir);

      // 1. Default policy is 'balanced': minor_reversible stays GREEN & non-blocking!
      const { node: minorNode, graph: g1 } = await store.upsertCommittedNode({
        id: "t_enemy_stats",
        title: "Starter Enemy Tuning",
        status: "green",
        stage: "mvp",
        plainSummary: "Tune starter goblin HP.",
        creativeAssumptions: [
          {
            id: "ca_hp",
            summary: "Starter Goblin HP",
            proposedDefault: "100 HP",
            impact: "minor_reversible",
            approved: false,
          },
        ],
      });
      assert.equal(g1.approvalPolicy, "balanced");
      assert.equal(
        minorNode.status,
        "green",
        "minor_reversible default must not force Yellow in balanced mode"
      );

      await store.upsertCommittedNode({
        id: "cp_tuning",
        title: "CP1: Tuning",
        nodeType: "checkpoint",
        status: "yellow",
        stage: "mvp",
        plainSummary: "Verify enemy tuning",
        upstreamIds: ["t_enemy_stats"],
        checkpointMeta: {
          clusterNodeIds: ["t_enemy_stats"],
          acceptanceCriteria: "Playable encounter",
          userVerified: false,
          collapsed: false,
        },
      });

      const gBeforeHandsOn = await store.load();
      const cpBefore = gBeforeHandsOn.nodes.find((n) => n.id === "cp_tuning")!;
      assert.equal(canTriggerCheckpointBuild(gBeforeHandsOn, cpBefore), true);

      // 2. Dialing to 'hands_on' makes minor_reversible blocking (flips node to YELLOW and blocks build!)
      const handsOnGraph = await store.setApprovalPolicy("hands_on");
      const minorInHandsOn = handsOnGraph.nodes.find(
        (n) => n.id === "t_enemy_stats"
      )!;
      assert.equal(minorInHandsOn.status, "yellow");
      assert.equal(
        canTriggerCheckpointBuild(
          handsOnGraph,
          handsOnGraph.nodes.find((n) => n.id === "cp_tuning")!
        ),
        false
      );
      await assert.rejects(
        () => store.startMilestoneBuild("cp_tuning"),
        /creative assumption\(s\) await user sign-off/
      );

      // 3. Dialing back to 'balanced' restores GREEN on minor-only node, while 'core' still blocks!
      const balancedAgain = await store.setApprovalPolicy("balanced");
      assert.equal(
        balancedAgain.nodes.find((n) => n.id === "t_enemy_stats")!.status,
        "green"
      );

      await store.setCreativeAssumptions("t_enemy_stats", [
        {
          id: "ca_hp",
          summary: "Starter Goblin HP",
          proposedDefault: "100 HP",
          impact: "minor_reversible",
          approved: false,
        },
        {
          id: "ca_drain",
          summary: "Spell casting stat-drain mechanic",
          proposedDefault: "Casting junctioned magic reduces stat by 1% per cast",
          impact: "core",
          approved: false,
        },
      ]);
      await assert.rejects(
        () => store.startMilestoneBuild("cp_tuning"),
        /creative assumption\(s\) await user sign-off/
      );

      // 4. Dialing to 'fast_prototype' unblocks even unapproved 'core' assumptions & passes both into HandoffPacket!
      await store.setApprovalPolicy("fast_prototype");
      const { plan } = await store.startMilestoneBuild("cp_tuning");
      assert.equal(plan.packets[0].approvedCreativeRules.length, 2);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it("triggers PreToolUse force_ask on AI approval tools in Strict mode, keeps app_set_approval_policy app-only, and records 1-click verificationReceipts", async () => {
    const hookModuleUrl = pathToFileURL(
      path.join(pkgRoot, "plugin-bundle", "bin", "hook_runner.mjs")
    ).href;
    const { evaluateHookPayload } = (await import(
      hookModuleUrl
    )) as HookEvaluatorModule;

    const tmpWorkspace = await fs.mkdtemp(
      path.join(os.tmpdir(), "dr-rm-cp9-app-ws-")
    );
    const tmpDataDir = await fs.mkdtemp(
      path.join(os.tmpdir(), "dr-rm-cp9-app-data-")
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
      { name: "cp9-approve-verifier", version: "0.4.0" },
      { capabilities: {} }
    );

    try {
      await fs.writeFile(
        path.join(tmpWorkspace, "engine.ts"),
        "export const ok = true;\n",
        "utf8"
      );

      await client.connect(transport);

      const { tools } = await client.listTools();
      const policyTool = tools.find((t) => t.name === "app_set_approval_policy");
      assert.ok(policyTool);
      const vis = (
        policyTool._meta as { ui?: { visibility?: string[] } } | undefined
      )?.ui?.visibility;
      assert.deepEqual(
        vis,
        ["app"],
        "app_set_approval_policy MUST be app-only so AI cannot lower strictness itself"
      );

      // Seed a task + checkpoint with a sanityCheck
      await client.callTool({
        name: "upsert_committed_node",
        arguments: {
          id: "t_eng",
          title: "Battle Engine",
          status: "green",
          stage: "mvp",
          plainSummary: "Core battle engine.",
          technicalSpec: {
            architecture: "TS module",
            interfaces: "ok",
            files: ["engine.ts"],
            sanityCheck: "npm test",
          },
        },
      });
      await client.callTool({
        name: "upsert_committed_node",
        arguments: {
          id: "cp_eng",
          title: "CP1: Engine",
          nodeType: "checkpoint",
          status: "yellow",
          stage: "mvp",
          plainSummary: "Verify engine.",
          upstreamIds: ["t_eng"],
          checkpointMeta: {
            clusterNodeIds: ["t_eng"],
            acceptanceCriteria: "Tests pass",
          },
        },
      });
      await client.callTool({
        name: "update_node_build_state",
        arguments: {
          nodeId: "t_eng",
          buildState: "built",
          files: ["engine.ts"],
        },
      });

      // Verify PreToolUse hook returns force_ask when AI model invokes verify_and_archive_checkpoint in strict_gate mode!
      const askDecision = evaluateHookPayload({
        hookEventName: "PreToolUse",
        cwd: tmpWorkspace,
        toolCall: {
          name: "call_mcp_tool",
          args: {
            ServerName: "dr-roadmap_roadmap",
            ToolName: "verify_and_archive_checkpoint",
            Arguments: { workspacePath: tmpWorkspace, checkpointId: "cp_eng" },
          },
        },
      });
      assert.equal(askDecision.decision, "force_ask");

      // 1-click UI Verify & Archive (omitting milestoneSummary!) auto-composes summary & records verificationReceipt!
      const verifyRes = await client.callTool({
        name: "verify_and_archive_checkpoint",
        arguments: {
          checkpointId: "cp_eng",
        },
      });
      const sc = verifyRes.structuredContent as {
        graph: {
          nodes: Array<{
            id: string;
            checkpointMeta?: {
              userVerified: boolean;
              milestoneSummary?: string;
              verificationReceipt?: { method: string; commandOrNote: string };
            };
          }>;
        };
      };
      const cp = sc.graph.nodes.find((n) => n.id === "cp_eng")!;
      assert.equal(cp.checkpointMeta?.userVerified, true);
      assert.match(cp.checkpointMeta?.milestoneSummary ?? "", /Battle Engine/);
      assert.equal(
        cp.checkpointMeta?.verificationReceipt?.method,
        "automated_test"
      );
      assert.equal(
        cp.checkpointMeta?.verificationReceipt?.commandOrNote,
        "npm test"
      );
    } finally {
      await client.close();
      await fs.rm(tmpWorkspace, { recursive: true, force: true });
      await fs.rm(tmpDataDir, { recursive: true, force: true });
    }
  });
});
