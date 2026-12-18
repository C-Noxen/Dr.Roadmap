import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { RoadmapStore } from "../core/store.js";
import { WorkspaceStateManager } from "../server/workspaceState.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Valid 1x1 transparent PNG data URL
const SAMPLE_PNG_DATA_URL =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

describe("Step 3 Branch B (CP7_Notes) — Isolated Screenshot Field Notes & Non-Interrupting Flags", () => {
  it("blocks writing project data inside dr-roadmap-mcp or plugin folders and auto-prunes deleted project folders", async () => {
    assert.throws(
      () => new RoadmapStore(path.join(os.tmpdir(), "checkout", "dr-roadmap-mcp")),
      /Tool-vs\.-Project Isolation Guard/
    );
    assert.throws(
      () =>
        new RoadmapStore(
          path.join(os.homedir(), ".gemini", "config", "plugins", "dr-roadmap")
        ),
      /Tool-vs\.-Project Isolation Guard/
    );

    const tmpDataDir = await fs.mkdtemp(path.join(os.tmpdir(), "dr-rm-prune-data-"));
    const projectA = await fs.mkdtemp(path.join(os.tmpdir(), "dr-rm-proj-a-"));
    const projectB = await fs.mkdtemp(path.join(os.tmpdir(), "dr-rm-proj-b-"));

    try {
      const mgr = new WorkspaceStateManager({
        dataDir: tmpDataDir,
        defaultWorkspacePath: projectA,
      });
      await mgr.resolveWorkspace(projectA);
      await mgr.resolveWorkspace(projectB);

      const beforeDelete = await mgr.readState();
      assert.equal(beforeDelete.recentWorkspaces.length, 2);

      // Simulate user deleting Project B in File Explorer
      await fs.rm(projectB, { recursive: true, force: true });

      const afterDelete = await mgr.readState();
      assert.equal(afterDelete.recentWorkspaces.length, 1);
      assert.equal(
        afterDelete.activeWorkspacePath.toLowerCase(),
        projectA.toLowerCase()
      );
      assert.ok(
        !afterDelete.recentWorkspaces.some(
          (p) => p.toLowerCase() === projectB.toLowerCase()
        )
      );
    } finally {
      await fs.rm(projectA, { recursive: true, force: true }).catch(() => undefined);
      await fs.rm(projectB, { recursive: true, force: true }).catch(() => undefined);
      await fs.rm(tmpDataDir, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  it("saves screenshots strictly inside <Project>/.dr-roadmap/field-notes/, mirrors Obsidian Attachments/, surfaces non-interrupting flags, and promotes notes to Bug/Patch or Ghost cards", async () => {
    const tmpWorkspace = await fs.mkdtemp(
      path.join(os.tmpdir(), "dr-roadmap-cp7-notes-")
    );
    const tmpDataDir = await fs.mkdtemp(
      path.join(os.tmpdir(), "dr-roadmap-cp7-notes-data-")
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
      { name: "cp7-notes-verifier", version: "0.3.0" },
      { capabilities: {} }
    );

    try {
      const vaultDir = path.join(tmpWorkspace, "GameNotes");
      await fs.mkdir(path.join(vaultDir, ".obsidian"), { recursive: true });
      await fs.writeFile(path.join(tmpWorkspace, "ui.py"), "print('v1')\n", "utf8");

      await client.connect(transport);

      // Seed a verified checkpoint cluster so we can test promoting a Field Note to a Bug/Patch
      await client.callTool({
        name: "upsert_committed_node",
        arguments: {
          id: "t_hud",
          title: "Checkpoint HUD Button",
          status: "green",
          stage: "mvp",
          plainSummary: "Renders build button on checkpoint cards.",
        },
      });
      await client.callTool({
        name: "upsert_committed_node",
        arguments: {
          id: "cp_hud",
          title: "CP1: HUD Controls",
          nodeType: "checkpoint",
          status: "green",
          stage: "mvp",
          plainSummary: "Verify HUD buttons.",
          upstreamIds: ["t_hud"],
          checkpointMeta: {
            clusterNodeIds: ["t_hud"],
            acceptanceCriteria: "Buttons update cleanly",
          },
        },
      });
      await client.callTool({
        name: "update_node_build_state",
        arguments: {
          nodeId: "t_hud",
          buildState: "built",
          files: ["ui.py"],
        },
      });
      await client.callTool({
        name: "verify_and_archive_checkpoint",
        arguments: {
          checkpointId: "cp_hud",
          milestoneSummary: "HUD v1 verified.",
        },
      });

      // 1. Capture a screenshot Field Note flagged for the next AI prompt
      const addRes = await client.callTool({
        name: "add_field_note",
        arguments: {
          id: "fn-shot1",
          noteText: "Build button on CP1 stayed visible after build completed.",
          pinnedNodeId: "t_hud",
          imageDataUrl: SAMPLE_PNG_DATA_URL,
          flaggedForNextTurn: true,
        },
      });

      const addSummary = (addRes.content as Array<{ text?: string }>)[0]?.text ?? "";
      assert.match(addSummary, /Flagged Field Notes for This Turn \(1/);
      assert.match(addSummary, /fn-shot1\.png/);

      // Verify PNG file exists on disk inside <Project>/.dr-roadmap/field-notes/
      const savedPngPath = path.join(
        tmpWorkspace,
        ".dr-roadmap",
        "field-notes",
        "fn-shot1.png"
      );
      const stat = await fs.stat(savedPngPath);
      assert.ok(stat.size > 0);

      // Verify graph.json NEVER inlines base64 screenshot strings (< 1 MiB payload discipline)
      const rawGraphJson = await fs.readFile(
        path.join(tmpWorkspace, ".dr-roadmap", "graph.json"),
        "utf8"
      );
      assert.ok(!rawGraphJson.includes("iVBORw0KGgo"));

      // Verify Obsidian mirror copied Attachments/fn-shot1.png and wrote Field Notes.md
      await fs.access(path.join(vaultDir, "Attachments", "fn-shot1.png"));
      const mirroredFnMd = await fs.readFile(
        path.join(vaultDir, "Field Notes.md"),
        "utf8"
      );
      assert.match(mirroredFnMd, /!\[\[Attachments\/fn-shot1\.png\]\]/);
      assert.match(mirroredFnMd, /Flagged for Next AI Prompt/);

      // 2. Round-trip screenshot preview via app_get_field_note_image
      const imgRes = await client.callTool({
        name: "app_get_field_note_image",
        arguments: { noteId: "fn-shot1" },
      });
      const imgSc = imgRes.structuredContent as { dataUrl: string; mimeType: string };
      assert.equal(imgSc.mimeType, "image/png");
      assert.equal(imgSc.dataUrl, SAMPLE_PNG_DATA_URL);

      // 3. Promote fn-shot1 -> Bug/Patch card (`to_bug_patch`) -> auto-expands cp_hud & ripples needs_retest!
      const promoteBugRes = await client.callTool({
        name: "update_field_note",
        arguments: {
          noteId: "fn-shot1",
          promoteAction: "to_bug_patch",
          promotedTitle: "Hide Build Button After Built",
        },
      });
      const bugSc = promoteBugRes.structuredContent as {
        updatedFieldNote: { status: string; flaggedForNextTurn: boolean; promotedToNodeId: string };
        promotedNode: { id: string; nodeType: string };
        mvpAnalysis: { awaitingUserTestIds: string[] };
      };
      assert.equal(bugSc.promotedNode.nodeType, "patch");
      assert.equal(bugSc.updatedFieldNote.status, "resolved");
      assert.equal(bugSc.updatedFieldNote.flaggedForNextTurn, false);
      assert.equal(bugSc.updatedFieldNote.promotedToNodeId, bugSc.promotedNode.id);
      assert.ok(bugSc.mvpAnalysis.awaitingUserTestIds.includes("cp_hud"));

      // 4. Capture a second Field Note and promote -> Ghost concept (`to_ghost`)
      await client.callTool({
        name: "add_field_note",
        arguments: {
          id: "fn-idea2",
          noteText: "Add elemental combo preview icons above target cursor.",
          flaggedForNextTurn: false,
        },
      });
      const promoteGhostRes = await client.callTool({
        name: "update_field_note",
        arguments: {
          noteId: "fn-idea2",
          promoteAction: "to_ghost",
        },
      });
      const ghostSc = promoteGhostRes.structuredContent as {
        promotedNode: { lifecycle: string; queuedForReview: boolean };
      };
      assert.equal(ghostSc.promotedNode.lifecycle, "ghost");
      assert.equal(ghostSc.promotedNode.queuedForReview, true);
    } finally {
      await client.close();
      await fs.rm(tmpWorkspace, { recursive: true, force: true });
      await fs.rm(tmpDataDir, { recursive: true, force: true });
    }
  });
});
