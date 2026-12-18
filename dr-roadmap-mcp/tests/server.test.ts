import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { DR_ROADMAP_APP_URI } from "../server/tools.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

describe("Cluster 2 — MCP Server, UI Resource & Disk Round-Trip", () => {
  it("serves ui://dr-roadmap/app.html, exposes aux_pane + global entrypoints, and round-trips graph updates", async () => {
    const tmpWorkspace = await fs.mkdtemp(
      path.join(os.tmpdir(), "dr-roadmap-mcp-test-")
    );
    const tmpDataDir = await fs.mkdtemp(
      path.join(os.tmpdir(), "dr-roadmap-data-")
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
      { name: "cp2-verifier", version: "0.1.0" },
      { capabilities: {} }
    );

    try {
      await client.connect(transport);

      // 1. Verify open_roadmap tool carries aux_pane & global entrypoints + ui:// resourceUri
      const { tools } = await client.listTools();
      const openTool = tools.find((t) => t.name === "open_roadmap");
      assert.ok(openTool, "open_roadmap tool must be registered");

      const meta = openTool._meta as Record<string, unknown> | undefined;
      assert.ok(meta, "open_roadmap must expose _meta");
      const uiMeta = meta.ui as { resourceUri?: string } | undefined;
      assert.equal(uiMeta?.resourceUri, DR_ROADMAP_APP_URI);

      const agyUi = meta["com.google.antigravity/ui"] as
        | { entrypoints?: Array<{ type: string; title: string }> }
        | undefined;
      assert.deepEqual(agyUi?.entrypoints, [
        { type: "aux_pane", title: "Dr. Roadmap" },
        { type: "global", title: "Dr. Roadmap" },
      ]);

      // 2. Verify ui:// HTML resource returns self-contained MCP App HTML under 10 MiB
      const resourceRes = await client.readResource({
        uri: DR_ROADMAP_APP_URI,
      });
      assert.equal(resourceRes.contents.length, 1);
      const item = resourceRes.contents[0];
      assert.equal(item.mimeType, "text/html;profile=mcp-app");
      assert.ok("text" in item && item.text.includes("<!doctype html>"));
      assert.ok(
        "text" in item && Buffer.byteLength(item.text, "utf8") < 10 * 1024 * 1024
      );

      // 3. Empty-arg `{}` launch initializes and returns valid structuredContent
      const emptyOpen = await client.callTool({
        name: "open_roadmap",
        arguments: {},
      });
      const sc0 = emptyOpen.structuredContent as {
        workspacePath: string;
        graph: { nodes: unknown[] };
      };
      assert.equal(
        path.resolve(sc0.workspacePath).toLowerCase(),
        path.resolve(tmpWorkspace).toLowerCase()
      );
      assert.equal(sc0.graph.nodes.length, 0);

      // 4. Round-trip Ghost concept submission -> Full-Page queue toggle -> Clear Ghost
      await client.callTool({
        name: "submit_ghost_concept",
        arguments: {
          id: "ghost-cp2",
          title: "Narrative Event Generator",
          plainSummary: "Generate story hooks from dwarf fortress history.",
        },
      });

      const diskRaw = await fs.readFile(
        path.join(tmpWorkspace, ".dr-roadmap", "graph.json"),
        "utf8"
      );
      const diskGraph = JSON.parse(diskRaw) as {
        nodes: Array<{ id: string; lifecycle: string; queuedForReview: boolean }>;
      };
      assert.equal(diskGraph.nodes.length, 1);
      assert.equal(diskGraph.nodes[0].id, "ghost-cp2");
      assert.equal(diskGraph.nodes[0].lifecycle, "ghost");
      assert.equal(diskGraph.nodes[0].queuedForReview, true);

      // Queue toggle via app-only tool (simulating Full-Page global view fallback)
      await client.callTool({
        name: "app_queue_node_for_review",
        arguments: {
          nodeId: "ghost-cp2",
          queued: false,
        },
      });

      await client.callTool({
        name: "clear_roadmap_node",
        arguments: {
          nodeId: "ghost-cp2",
        },
      });

      const afterClearRaw = await fs.readFile(
        path.join(tmpWorkspace, ".dr-roadmap", "graph.json"),
        "utf8"
      );
      const afterClear = JSON.parse(afterClearRaw) as { nodes: unknown[] };
      assert.equal(afterClear.nodes.length, 0);
    } finally {
      await client.close();
      await fs.rm(tmpWorkspace, { recursive: true, force: true });
      await fs.rm(tmpDataDir, { recursive: true, force: true });
    }
  });

  it("round-trips Step 2 tools: Obsidian scan, platform constraints, milestone build spotlights, bug patches, and Git rollback", async () => {
    const tmpWorkspace = await fs.mkdtemp(
      path.join(os.tmpdir(), "dr-roadmap-c5-ws-")
    );
    const secondWorkspace = await fs.mkdtemp(
      path.join(os.tmpdir(), "dr-roadmap-c5-ws2-")
    );
    const tmpDataDir = await fs.mkdtemp(
      path.join(os.tmpdir(), "dr-roadmap-c5-data-")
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
      { name: "cp5-verifier", version: "0.2.0" },
      { capabilities: {} }
    );

    try {
      await fs.mkdir(path.join(tmpWorkspace, "Vault", ".obsidian"), {
        recursive: true,
      });
      await fs.writeFile(
        path.join(tmpWorkspace, "Vault", "Idea.md"),
        "Narrative Dwarf Fortress mod notes\n",
        "utf8"
      );

      await client.connect(transport);

      // 1. Scan freeform Obsidian notes
      const scanRes = await client.callTool({
        name: "scan_obsidian_notes",
        arguments: { includeFullText: true },
      });
      const scanText = (scanRes.content as Array<{ text?: string }>)[0]?.text ?? "";
      assert.match(scanText, /Narrative Dwarf Fortress mod notes/);

      // 2. Save platform constraints
      await client.callTool({
        name: "save_platform_constraints",
        arguments: {
          targetPlatform: "Dwarf Fortress + DFHack",
          verifiedFacts: ["Lua scripts can inspect jobs"],
          hardLimits: ["Binary engine closed-source"],
          citations: ["https://docs.dfhack.org"],
        },
      });
      await fs.access(
        path.join(tmpWorkspace, "Vault", "Platform Constraints.md")
      );

      // 3. Create task + checkpoint, run start_milestone_build & update_node_build_state
      const modScript = path.join(tmpWorkspace, "mod.lua");
      await fs.writeFile(modScript, "return 'working-v1'\n", "utf8");

      await client.callTool({
        name: "upsert_committed_node",
        arguments: {
          id: "task-mod",
          title: "Core Mod Script",
          status: "green",
          stage: "mvp",
          plainSummary: "Initial Lua hook.",
        },
      });
      await client.callTool({
        name: "upsert_committed_node",
        arguments: {
          id: "cp-mod",
          title: "Checkpoint Mod v1",
          nodeType: "checkpoint",
          status: "green",
          stage: "mvp",
          plainSummary: "Verify v1 Lua hook.",
          upstreamIds: ["task-mod"],
          checkpointMeta: {
            clusterNodeIds: ["task-mod"],
            acceptanceCriteria: "Returns working-v1",
          },
        },
      });

      const startBuildRes = await client.callTool({
        name: "start_milestone_build",
        arguments: { checkpointId: "cp-mod" },
      });
      const scBuild = startBuildRes.structuredContent as {
        mvpAnalysis: { activelyBuildingIds: string[] };
      };
      assert.deepEqual(scBuild.mvpAnalysis.activelyBuildingIds, ["task-mod"]);

      const finishedBuildRes = await client.callTool({
        name: "update_node_build_state",
        arguments: {
          nodeId: "task-mod",
          buildState: "built",
          files: ["mod.lua"],
        },
      });
      const scReady = finishedBuildRes.structuredContent as {
        mvpAnalysis: { awaitingUserTestIds: string[] };
      };
      assert.deepEqual(scReady.mvpAnalysis.awaitingUserTestIds, ["cp-mod"]);

      // 4. Verify & archive checkpoint (creates Git restore point)
      await client.callTool({
        name: "verify_and_archive_checkpoint",
        arguments: {
          checkpointId: "cp-mod",
          milestoneSummary: "v1 verified.",
        },
      });

      // 5. Report symptom -> create_bug_patch_node -> corrupt file -> rollback_to_checkpoint
      await client.callTool({
        name: "create_bug_patch_node",
        arguments: {
          id: "patch-crash",
          title: "Fix Nil Crash",
          observedBehavior: "Crashes when dwarf drops axe",
          culpritNodeId: "task-mod",
          plainSummary: "Guard nil item reference.",
        },
      });

      await fs.writeFile(modScript, "BROKEN CODE\n", "utf8");
      await client.callTool({
        name: "rollback_to_checkpoint",
        arguments: { checkpointId: "cp-mod" },
      });
      assert.equal(await fs.readFile(modScript, "utf8"), "return 'working-v1'\n");

      // 6. Switch workspace
      const switchRes = await client.callTool({
        name: "switch_workspace",
        arguments: { workspacePath: secondWorkspace },
      });
      const scSwitch = switchRes.structuredContent as { workspacePath: string };
      assert.equal(
        path.resolve(scSwitch.workspacePath).toLowerCase(),
        path.resolve(secondWorkspace).toLowerCase()
      );
    } finally {
      await client.close();
      await fs.rm(tmpWorkspace, { recursive: true, force: true });
      await fs.rm(secondWorkspace, { recursive: true, force: true });
      await fs.rm(tmpDataDir, { recursive: true, force: true });
    }
  });
});
