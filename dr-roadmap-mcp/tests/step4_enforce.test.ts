import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { RoadmapStore } from "../core/store.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const pkgRoot = path.resolve(__dirname, "..", "..");

interface HookEvaluatorModule {
  evaluateHookPayload: (payload: Record<string, unknown>) => {
    decision?: string;
    reason?: string;
    injectSteps?: Array<{ systemMessage?: { systemMessage: string } }>;
  };
}

describe("Step 4 Branch A (CP9_Enforce) — Hard Execution Gate, Hooks & Phase Mode", () => {
  it("enforces PreToolUse Strict Gate, Quick Edit unlock, .dr-roadmap tamper guard, PreInvocation snapshot, and Stop sync check", async () => {
    const hookModuleUrl = pathToFileURL(
      path.join(pkgRoot, "plugin-bundle", "bin", "hook_runner.mjs")
    ).href;
    const { evaluateHookPayload } = (await import(
      hookModuleUrl
    )) as HookEvaluatorModule;

    // 1. Non-roadmap directory passes straight through with zero interference
    const plainTmp = await fs.mkdtemp(path.join(os.tmpdir(), "dr-rm-nonproj-"));
    try {
      const nonProjRes = evaluateHookPayload({
        hookEventName: "PreToolUse",
        cwd: plainTmp,
        toolCall: {
          name: "write_file",
          args: { Path: path.join(plainTmp, "index.js") },
        },
      });
      assert.deepEqual(nonProjRes, {});
    } finally {
      await fs.rm(plainTmp, { recursive: true, force: true });
    }

    // 2. Active .dr-roadmap workspace
    const projDir = await fs.mkdtemp(path.join(os.tmpdir(), "dr-rm-enforce-"));
    const convId = `test-conv-${Date.now()}`;
    try {
      const vaultDir = path.join(projDir, "DesignNotes");
      await fs.mkdir(path.join(vaultDir, ".obsidian"), { recursive: true });
      await fs.writeFile(path.join(projDir, "game.py"), "v = 1\n", "utf8");

      const store = new RoadmapStore(projDir);
      await store.loadOrCreate("Enforce Test", "Verify Strict Gate");

      // New empty roadmap starts in 'planning' phase and 'strict_gate' enforcement
      const preInv = evaluateHookPayload({
        hookEventName: "PreInvocation",
        invocationNum: 0,
        conversationId: convId,
        cwd: projDir,
      });
      const injectedMsg =
        preInv.injectSteps?.[0]?.systemMessage?.systemMessage ?? "";
      assert.match(injectedMsg, /Phase: PLANNING/);
      assert.match(injectedMsg, /Gate: STRICT/);

      // Invocation > 0 stays quiet (no duplicate system messages mid-turn)
      assert.deepEqual(
        evaluateHookPayload({
          hookEventName: "PreInvocation",
          invocationNum: 1,
          conversationId: convId,
          cwd: projDir,
        }),
        {}
      );

      // Direct tampering with .dr-roadmap/graph.json is ALWAYS denied (via write_file AND run_command)
      const tamperWrite = evaluateHookPayload({
        hookEventName: "PreToolUse",
        cwd: projDir,
        toolCall: {
          name: "write_file",
          args: { Path: path.join(projDir, ".dr-roadmap", "graph.json") },
        },
      });
      assert.equal(tamperWrite.decision, "deny");

      const tamperCmd = evaluateHookPayload({
        hookEventName: "PreToolUse",
        cwd: projDir,
        toolCall: {
          name: "run_command",
          args: {
            CommandLine: 'Set-Content -Path ".dr-roadmap\\graph.json" -Value "{}"',
          },
        },
      });
      assert.equal(tamperCmd.decision, "deny");

      // Obsidian design vault .md notes are allowed during planning
      const vaultNoteAllow = evaluateHookPayload({
        hookEventName: "PreToolUse",
        cwd: projDir,
        toolCall: {
          name: "write_file",
          args: { Path: path.join(vaultDir, "Decisions.md") },
        },
      });
      assert.equal(vaultNoteAllow.decision, "allow");

      // Product code edits are DENIED in strict_gate when zero nodes are 'building'
      const blockedEdit = evaluateHookPayload({
        hookEventName: "PreToolUse",
        conversationId: convId,
        cwd: projDir,
        toolCall: {
          name: "edit_file",
          args: { Path: path.join(projDir, "game.py") },
        },
      });
      assert.equal(blockedEdit.decision, "deny");
      assert.match(blockedEdit.reason ?? "", /Strict Gate is ON/);

      // Unlocking 'quick_edit' allows ad-hoc code edits even with zero 'building' nodes
      await store.setEnforcementMode("quick_edit");
      const quickAllow = evaluateHookPayload({
        hookEventName: "PreToolUse",
        conversationId: convId,
        cwd: projDir,
        toolCall: {
          name: "edit_file",
          args: { Path: path.join(projDir, "game.py") },
        },
      });
      assert.equal(quickAllow.decision, "allow");

      // Lock Strict Gate back on -> add task + checkpoint and call startMilestoneBuild!
      await store.setEnforcementMode("strict_gate");
      await store.upsertCommittedNode({
        id: "t1",
        title: "Core Loop",
        status: "green",
        stage: "mvp",
        plainSummary: "Build game.py",
      });
      await store.upsertCommittedNode({
        id: "cp1",
        title: "CP1",
        nodeType: "checkpoint",
        status: "yellow",
        stage: "mvp",
        plainSummary: "Verify game.py",
        upstreamIds: ["t1"],
        checkpointMeta: {
          clusterNodeIds: ["t1"],
          acceptanceCriteria: "Runs cleanly",
          userVerified: false,
          collapsed: false,
        },
      });

      const { graph: buildingGraph } = await store.startMilestoneBuild("cp1");
      assert.equal(
        buildingGraph.phaseMode,
        "build_maintenance",
        "startMilestoneBuild auto-switches phaseMode to build_maintenance"
      );

      // Wait 80ms so edit timestamp is strictly newer than graph.updatedAt
      await new Promise((r) => setTimeout(r, 80));

      // Now that t1 is 'building', Strict Gate allows editing game.py!
      const buildingAllow = evaluateHookPayload({
        hookEventName: "PreToolUse",
        conversationId: convId,
        cwd: projDir,
        toolCall: {
          name: "edit_file",
          args: { Path: path.join(projDir, "game.py") },
        },
      });
      assert.equal(buildingAllow.decision, "allow");

      // If a background command is still running (fullyIdle: false), Stop hook does NOT nag
      const stopWhileBusy = evaluateHookPayload({
        hookEventName: "Stop",
        conversationId: convId,
        cwd: projDir,
        continuationActive: false,
        fullyIdle: false,
        terminationReason: "NO_TOOL_CALL",
      });
      assert.equal(stopWhileBusy.decision, "allow");

      // When fullyIdle: true and agent tries to finish without updating roadmap state, Stop hook prompts sync!
      const stopNeedsSync = evaluateHookPayload({
        hookEventName: "Stop",
        conversationId: convId,
        cwd: projDir,
        continuationActive: false,
        fullyIdle: true,
        terminationReason: "NO_TOOL_CALL",
      });
      assert.equal(stopNeedsSync.decision, "continue");
      assert.match(stopNeedsSync.reason ?? "", /Turn-End Sync Check/);

      // Once t1 is marked 'built' and cp1 is verified & archived, phaseMode auto-returns to 'planning'!
      await store.updateNodeBuildState({
        nodeId: "t1",
        buildState: "built",
        files: ["game.py"],
      });
      const { graph: archivedGraph } = await store.verifyAndArchiveCheckpoint(
        "cp1",
        "CP1 verified.",
        { skipGitSnapshot: true }
      );
      assert.equal(
        archivedGraph.phaseMode,
        "planning",
        "Archiving final checkpoint auto-returns phaseMode to planning"
      );
    } finally {
      await fs.rm(projDir, { recursive: true, force: true });
    }
  });

  it("exposes app_set_enforcement_mode strictly as app-only and round-trips set_phase_mode over MCP", async () => {
    const tmpWorkspace = await fs.mkdtemp(
      path.join(os.tmpdir(), "dr-rm-cp9-mcp-")
    );
    const tmpDataDir = await fs.mkdtemp(
      path.join(os.tmpdir(), "dr-rm-cp9-data-")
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
      { name: "cp9-enforce-verifier", version: "0.4.0" },
      { capabilities: {} }
    );

    try {
      // Verify plugin-bundle/rules/AGENTS.md and plugin-bundle/hooks.json ship cleanly
      const rulesMd = await fs.readFile(
        path.join(pkgRoot, "plugin-bundle", "rules", "AGENTS.md"),
        "utf8"
      );
      assert.match(rulesMd, /One Issue at a Time/);
      const hooksJson = JSON.parse(
        await fs.readFile(
          path.join(pkgRoot, "plugin-bundle", "hooks.json"),
          "utf8"
        )
      ) as Record<string, unknown>;
      assert.ok(hooksJson["dr-roadmap-governance"]);

      await client.connect(transport);
      const { tools } = await client.listTools();

      const enforceTool = tools.find(
        (t) => t.name === "app_set_enforcement_mode"
      );
      assert.ok(enforceTool);
      const enforceVis = (
        enforceTool._meta as { ui?: { visibility?: string[] } } | undefined
      )?.ui?.visibility;
      assert.deepEqual(
        enforceVis,
        ["app"],
        "app_set_enforcement_mode MUST be invisible to the AI model"
      );

      const phaseRes = await client.callTool({
        name: "set_phase_mode",
        arguments: {
          workspacePath: tmpWorkspace,
          phaseMode: "build_maintenance",
        },
      });
      const scPhase = phaseRes.structuredContent as {
        graph: { phaseMode: string; enforcementMode: string };
      };
      assert.equal(scPhase.graph.phaseMode, "build_maintenance");
      assert.equal(scPhase.graph.enforcementMode, "strict_gate");
    } finally {
      await client.close();
      await fs.rm(tmpWorkspace, { recursive: true, force: true });
      await fs.rm(tmpDataDir, { recursive: true, force: true });
    }
  });
});
