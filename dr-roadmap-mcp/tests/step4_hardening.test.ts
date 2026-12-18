import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const pkgRoot = path.resolve(__dirname, "..", "..");

async function listSourceFiles(dir: string): Promise<string[]> {
  const out: string[] = [];
  const entries = await fs.readdir(dir, { withFileTypes: true });
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      out.push(...(await listSourceFiles(full)));
    } else if (
      e.isFile() &&
      (e.name.endsWith(".ts") || e.name.endsWith(".tsx"))
    ) {
      out.push(full);
    }
  }
  return out;
}

function runHookCliSubprocess(
  hookRunnerPath: string,
  stdinPayload: Record<string, unknown>
): Record<string, unknown> {
  const res = spawnSync(process.execPath, [hookRunnerPath], {
    input: JSON.stringify(stdinPayload),
    encoding: "utf8",
    timeout: 8000,
  });
  assert.equal(
    res.status,
    0,
    `hook_runner.mjs exited non-zero: ${res.stderr}`
  );
  return JSON.parse(res.stdout.trim() || "{}") as Record<string, unknown>;
}

describe("Step 4 Final Convergence (CP10_Final) — Portability Guardrail & Full Curveball Stress Test", () => {
  it("enforces zero Antigravity or MCP SDK imports anywhere in core/ (guaranteeing fast standalone host portability)", async () => {
    const coreDir = path.join(pkgRoot, "core");
    const coreFiles = await listSourceFiles(coreDir);
    assert.ok(coreFiles.length >= 10, "Expected core/ and core/ui/ source files");

    const forbiddenPatterns = [
      /@modelcontextprotocol\/sdk/,
      /@modelcontextprotocol\/ext-apps/,
      /com\.google\.antigravity/,
      /LanguageServerService/,
    ];

    for (const filePath of coreFiles) {
      const src = await fs.readFile(filePath, "utf8");
      // Strip block & line comments so architectural doc comments don't trigger false positives
      const codeOnly = src
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/^\s*\/\/.*$/gm, "");

      for (const pat of forbiddenPatterns) {
        assert.ok(
          !pat.test(codeOnly),
          `Portability Guardrail Violation: "${path.relative(pkgRoot, filePath)}" contains forbidden host-coupled reference matching ${pat}`
        );
      }
    }
  });

  it("survives end-to-end multi-branch curveballs: CLI hook subprocess gate, mid-flight requirement edit ripple, bug-patch auto-expand, and byte-exact Git rollback", async () => {
    const tmpWorkspace = await fs.mkdtemp(
      path.join(os.tmpdir(), "dr-rm-cp10-curveball-")
    );
    const tmpDataDir = await fs.mkdtemp(
      path.join(os.tmpdir(), "dr-rm-cp10-data-")
    );

    const hookRunnerPath = path.join(
      pkgRoot,
      "plugin-bundle",
      "bin",
      "hook_runner.mjs"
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
      { name: "cp10-curveball-stress", version: "0.4.0" },
      { capabilities: {} }
    );

    try {
      const combatPy = path.join(tmpWorkspace, "combat.py");
      const junctionPy = path.join(tmpWorkspace, "junction.py");
      const arenaPy = path.join(tmpWorkspace, "arena.py");

      await fs.writeFile(combatPy, "damage = base * 1.0\n", "utf8");
      await fs.writeFile(junctionPy, "stat_bonus = 10\n", "utf8");
      await fs.writeFile(arenaPy, "run_battle()\n", "utf8");

      await client.connect(transport);

      // Build parallel Branch 1 (Combat) & Branch 2 (Junction) converging onto Arena
      await client.callTool({
        name: "upsert_committed_node",
        arguments: {
          id: "t_combat",
          title: "Combat Formula",
          systemGroup: "Combat",
          status: "green",
          stage: "mvp",
          plainSummary: "Base damage calculation.",
        },
      });
      await client.callTool({
        name: "upsert_committed_node",
        arguments: {
          id: "cp_combat",
          title: "CP1: Combat",
          systemGroup: "Combat",
          nodeType: "checkpoint",
          status: "yellow",
          stage: "mvp",
          plainSummary: "Verify combat.",
          upstreamIds: ["t_combat"],
          checkpointMeta: {
            clusterNodeIds: ["t_combat"],
            acceptanceCriteria: "Damage computes cleanly",
          },
        },
      });

      await client.callTool({
        name: "upsert_committed_node",
        arguments: {
          id: "t_junction",
          title: "Spell Junction Slots",
          systemGroup: "Junction",
          status: "green",
          stage: "mvp",
          plainSummary: "Socket magic stock into stats.",
        },
      });
      await client.callTool({
        name: "upsert_committed_node",
        arguments: {
          id: "cp_junction",
          title: "CP2: Junction",
          systemGroup: "Junction",
          nodeType: "checkpoint",
          status: "yellow",
          stage: "mvp",
          plainSummary: "Verify junction stats.",
          upstreamIds: ["t_junction"],
          checkpointMeta: {
            clusterNodeIds: ["t_junction"],
            acceptanceCriteria: "Junction bonus applies",
          },
        },
      });

      await client.callTool({
        name: "upsert_committed_node",
        arguments: {
          id: "t_arena",
          title: "Merged Battle Arena",
          systemGroup: "Integration",
          status: "green",
          stage: "mvp",
          plainSummary: "Combine combat + junction in battle.",
          upstreamIds: ["cp_combat", "cp_junction"],
        },
      });
      await client.callTool({
        name: "upsert_committed_node",
        arguments: {
          id: "cp_arena",
          title: "CP3: Playable Arena",
          systemGroup: "Integration",
          nodeType: "checkpoint",
          status: "yellow",
          stage: "mvp",
          plainSummary: "Full slice test.",
          upstreamIds: ["t_arena"],
          checkpointMeta: {
            clusterNodeIds: ["t_arena"],
            acceptanceCriteria: "Playable battle slice",
          },
        },
      });

      // Real subprocess check: PreToolUse blocks editing combat.py before start_milestone_build!
      const preBuildHook = runHookCliSubprocess(hookRunnerPath, {
        hookEventName: "PreToolUse",
        cwd: tmpWorkspace,
        toolCall: {
          name: "write_file",
          args: { Path: combatPy },
        },
      });
      assert.equal(preBuildHook.decision, "deny");

      // Start & complete Branch 1, Branch 2, and Merged Arena
      await client.callTool({
        name: "start_milestone_build",
        arguments: { checkpointId: "cp_combat" },
      });

      // Real subprocess check: PreToolUse now ALLOWS editing combat.py while t_combat is 'building'!
      const activeBuildHook = runHookCliSubprocess(hookRunnerPath, {
        hookEventName: "PreToolUse",
        cwd: tmpWorkspace,
        toolCall: {
          name: "write_file",
          args: { Path: combatPy },
        },
      });
      assert.equal(activeBuildHook.decision, "allow");

      await client.callTool({
        name: "update_node_build_state",
        arguments: {
          nodeId: "t_combat",
          buildState: "built",
          files: ["combat.py"],
          sanityCheck: "python -m unittest test_combat",
        },
      });
      await client.callTool({
        name: "verify_and_archive_checkpoint",
        arguments: { checkpointId: "cp_combat" },
      });

      await client.callTool({
        name: "start_milestone_build",
        arguments: { checkpointId: "cp_junction" },
      });
      await client.callTool({
        name: "update_node_build_state",
        arguments: {
          nodeId: "t_junction",
          buildState: "built",
          files: ["junction.py"],
        },
      });
      await client.callTool({
        name: "verify_and_archive_checkpoint",
        arguments: { checkpointId: "cp_junction" },
      });

      await client.callTool({
        name: "start_milestone_build",
        arguments: { checkpointId: "cp_arena" },
      });
      await client.callTool({
        name: "update_node_build_state",
        arguments: {
          nodeId: "t_arena",
          buildState: "built",
          files: ["arena.py"],
        },
      });
      const finalArchiveRes = await client.callTool({
        name: "verify_and_archive_checkpoint",
        arguments: {
          checkpointId: "cp_arena",
          verificationNote: "Manual battle slice playtest passed",
        },
      });
      const scAfterAllVerified = finalArchiveRes.structuredContent as {
        graph: { phaseMode: string };
      };
      assert.equal(
        scAfterAllVerified.graph.phaseMode,
        "planning",
        "Archiving final milestone returns graph to planning phase"
      );

      // CURVEBALL 1: Mid-flight Layer 1 requirement edit on archived t_combat -> ripples cp_combat & cp_arena ONLY!
      await client.callTool({
        name: "propose_layer1_edit",
        arguments: {
          nodeId: "t_combat",
          newPlainSummary: "Base damage calculation with 1.5x elemental weakness multiplier.",
        },
      });

      // Subprocess check: AI calling apply_reviewed_layer1_edit under Strict Gate triggers force_ask!
      const editApprovalHook = runHookCliSubprocess(hookRunnerPath, {
        hookEventName: "PreToolUse",
        cwd: tmpWorkspace,
        toolCall: {
          name: "call_mcp_tool",
          args: {
            ServerName: "dr-roadmap_roadmap",
            ToolName: "apply_reviewed_layer1_edit",
            Arguments: { workspacePath: tmpWorkspace, nodeId: "t_combat" },
          },
        },
      });
      assert.equal(editApprovalHook.decision, "force_ask");

      const editRes = await client.callTool({
        name: "apply_reviewed_layer1_edit",
        arguments: {
          nodeId: "t_combat",
          approved: true,
        },
      });
      const scAfterEdit = editRes.structuredContent as {
        mvpAnalysis: { awaitingUserTestIds: string[] };
        graph: {
          nodes: Array<{
            id: string;
            checkpointMeta?: { userVerified: boolean; collapsed: boolean };
          }>;
        };
      };
      assert.ok(scAfterEdit.mvpAnalysis.awaitingUserTestIds.includes("cp_combat"));
      assert.ok(scAfterEdit.mvpAnalysis.awaitingUserTestIds.includes("cp_arena"));
      const untouchedJunctionCp = scAfterEdit.graph.nodes.find(
        (n) => n.id === "cp_junction"
      )!;
      assert.equal(
        untouchedJunctionCp.checkpointMeta?.userVerified,
        true,
        "Unrelated parallel branch cp_junction must remain verified!"
      );

      // CURVEBALL 2: Symptom/Bug report on collapsed t_junction -> auto-expands cp_junction & attaches Patch card!
      const bugRes = await client.callTool({
        name: "create_bug_patch_node",
        arguments: {
          id: "patch_zero_stock",
          title: "Guard Zero Spell Stock",
          observedBehavior: "Crashes when junctioned spell stock hits 0",
          culpritNodeId: "t_junction",
          plainSummary: "Clamp stat bonus to 0 when stock reaches 0.",
        },
      });
      const scAfterBug = bugRes.structuredContent as {
        graph: {
          nodes: Array<{
            id: string;
            checkpointMeta?: { collapsed: boolean; userVerified: boolean };
          }>;
        };
      };
      const expandedJunctionCp = scAfterBug.graph.nodes.find(
        (n) => n.id === "cp_junction"
      )!;
      assert.equal(
        expandedJunctionCp.checkpointMeta?.collapsed,
        false,
        "Collapsed milestone containing culprit node must auto-expand!"
      );
      assert.equal(expandedJunctionCp.checkpointMeta?.userVerified, false);

      // CURVEBALL 3: Botched code edit corrupts junction.py & arena.py -> rollback_to_checkpoint restores exact working bytes while preserving patch_zero_stock on the roadmap!
      await fs.writeFile(junctionPy, "SYNTAX_ERROR_CRASH!!!\n", "utf8");
      await fs.writeFile(arenaPy, "BROKEN_ARENA_IMPORT\n", "utf8");

      const rollbackRes = await client.callTool({
        name: "rollback_to_checkpoint",
        arguments: { checkpointId: "cp_arena" },
      });
      assert.equal(await fs.readFile(junctionPy, "utf8"), "stat_bonus = 10\n");
      assert.equal(await fs.readFile(arenaPy, "utf8"), "run_battle()\n");

      const scAfterRollback = rollbackRes.structuredContent as {
        graph: { nodes: Array<{ id: string }> };
      };
      assert.ok(
        scAfterRollback.graph.nodes.some((n) => n.id === "patch_zero_stock"),
        "Rollback restores broken product files without wiping roadmap diagnosis cards!"
      );
    } finally {
      await client.close();
      await fs.rm(tmpWorkspace, { recursive: true, force: true });
      await fs.rm(tmpDataDir, { recursive: true, force: true });
    }
  });
});
