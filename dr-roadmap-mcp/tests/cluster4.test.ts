import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { describe, it } from "node:test";
import { buildHandoffPacket, RoadmapStore } from "../core/index.js";

async function withTempWorkspace(
  fn: (dir: string, store: RoadmapStore) => Promise<void>
): Promise<void> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "dr-roadmap-c4-"));
  try {
    const store = new RoadmapStore(dir);
    await fn(dir, store);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

describe("Cluster 4 — Product Editing, Obsidian Mirror & Git Restore Points", () => {
  it("scans freeform Obsidian vaults and mirrors wiki-linked notes without overwriting user files", async () => {
    await withTempWorkspace(async (dir, store) => {
      const vaultDir = path.join(dir, "DF Narrative Vault");
      await fs.mkdir(path.join(vaultDir, ".obsidian"), { recursive: true });

      const userIdeaPath = path.join(vaultDir, "My Rough Mod Idea.md");
      const userIdeaOriginal = "### Rough Idea\n- Play Dwarf Fortress like a story generator\n";
      await fs.writeFile(userIdeaPath, userIdeaOriginal, "utf8");

      const userParkPath = path.join(vaultDir, "Scope Parking Lot.md");
      const userParkOriginal = "My custom handwritten parking lot note.\n";
      await fs.writeFile(userParkPath, userParkOriginal, "utf8");

      const scan = await store.scanObsidian();
      assert.equal(scan.recommendedVaultRelPath, "DF Narrative Vault");
      assert.equal(scan.userNotes.length, 2);

      await store.loadOrCreate("DF Narrative Mod", "Story-driven gameplay mod.");
      await store.savePlatformConstraints({
        targetPlatform: "Dwarf Fortress 50.x + DFHack Lua",
        verifiedFacts: ["DFHack Lua can hook unit job selection and pop dialogs."],
        hardLimits: ["Core C++ binary cannot be recompiled; UI hooks must use DFHack overlay widgets."],
        citations: ["https://docs.dfhack.org/"],
      });

      await store.upsertCommittedNode({
        id: "wood-ai",
        title: "Woodcutter Tree Targeting",
        status: "green",
        stage: "mvp",
        plainSummary: "Select trees for wood gathering.",
      });
      await store.upsertCommittedNode({
        id: "story-log",
        title: "Narrative Log Feed",
        status: "yellow",
        stage: "later",
        plainSummary: "Log woodcutting mishaps.",
        upstreamIds: ["wood-ai"],
      });

      // Park story-log to verify user's handwritten `Scope Parking Lot.md` is NEVER overwritten
      await store.clearNode("story-log", {
        forceAction: "park",
        parkReason: "Save extra narrative flourishes for Stage 2.",
      });

      // User's original files are 100% untouched
      assert.equal(await fs.readFile(userIdeaPath, "utf8"), userIdeaOriginal);
      assert.equal(await fs.readFile(userParkPath, "utf8"), userParkOriginal);

      // Generated mirror files exist with Obsidian [[wiki-links]]
      const indexMd = await fs.readFile(
        path.join(vaultDir, "Roadmap Index.md"),
        "utf8"
      );
      assert.match(indexMd, /\[\[My Rough Mod Idea\]\]/);
      assert.match(indexMd, /\[\[Platform Constraints\]\]/);
      assert.match(indexMd, /\[\[Nodes\/wood-ai\|Woodcutter Tree Targeting\]\]/);

      const fallbackParkMd = await fs.readFile(
        path.join(vaultDir, "Dr. Roadmap Parking Lot.md"),
        "utf8"
      );
      assert.match(fallbackParkMd, /Narrative Log Feed/);
    });
  });

  it("tracks build spotlights, enforces files[] ownership, branches Bug/Patch nodes, and ripples re-test flags", async () => {
    await withTempWorkspace(async (_dir, store) => {
      await store.upsertCommittedNode({
        id: "tree-finder",
        title: "Tree Selection Logic",
        status: "green",
        stage: "mvp",
        plainSummary: "Choose target trees when player orders wood gathering.",
      });
      await store.upsertCommittedNode({
        id: "cp-gather",
        title: "Checkpoint: Gathering Works",
        nodeType: "checkpoint",
        status: "green",
        stage: "mvp",
        plainSummary: "Verify dwarves gather wood reliably.",
        upstreamIds: ["tree-finder"],
        checkpointMeta: {
          clusterNodeIds: ["tree-finder"],
          acceptanceCriteria: "Dwarves chop nearby trees.",
          userVerified: false,
          collapsed: false,
        },
      });
      await store.upsertCommittedNode({
        id: "cp-downstream",
        title: "Checkpoint: Full Camp Loop",
        nodeType: "checkpoint",
        status: "green",
        stage: "mvp",
        plainSummary: "Downstream milestone depending on gathering.",
        upstreamIds: ["cp-gather"],
        checkpointMeta: {
          clusterNodeIds: [],
          acceptanceCriteria: "Camp builds shelter from chopped wood.",
          userVerified: true,
          collapsed: true,
          milestoneSummary: "Camp loop verified.",
        },
      });

      // 1. Start Milestone Build -> activates pulsing blue "building" spotlight on tree-finder
      const { plan } = await store.startMilestoneBuild("cp-gather");
      assert.equal(plan.activeBuildingNodeId, "tree-finder");
      assert.equal(plan.packets[0].mode, "build_new");

      // 2. Marking "built" without files[] is rejected to protect Symptom Finder & future Two-Way Sync
      await assert.rejects(
        () =>
          store.updateNodeBuildState({
            nodeId: "tree-finder",
            buildState: "built",
            files: [],
          }),
        /owned product files/i
      );

      // 3. Marking "built" with owned files auto-lights parent Checkpoint to warm-gold "ready_for_test"
      const { graph: builtGraph } = await store.updateNodeBuildState({
        nodeId: "tree-finder",
        buildState: "built",
        files: ["scripts/woodcutter_ai.lua"],
      });
      const cpReady = builtGraph.nodes.find((n) => n.id === "cp-gather")!;
      assert.equal(cpReady.buildState, "ready_for_test");

      // 4. User verifies & archives cp-gather (collapses cluster)
      await store.verifyAndArchiveCheckpoint(
        "cp-gather",
        "Wood gathering verified.",
        { skipGitSnapshot: true }
      );

      // 5. User later notices dwarves walk across the map for trees -> creates Bug/Patch node!
      const { graph: patchedGraph, patchNode, retestCheckpointIds } =
        await store.createBugPatchNode({
          id: "patch-nearest-tree",
          title: "Sort Trees by Manhattan Distance",
          observedBehavior:
            "Dwarves target trees on the far side of the map instead of closest trees.",
          culpritNodeId: "tree-finder",
          rootCauseSummary: "Tree list iterated in raw map array order without distance sort.",
          plainSummary: "Sort candidate trees by distance to dwarf before assigning job.",
        });

      // Parent collapsed milestone auto-expanded so culprit & patch appear on canvas!
      const cpExpanded = patchedGraph.nodes.find((n) => n.id === "cp-gather")!;
      assert.equal(cpExpanded.checkpointMeta?.collapsed, false);
      assert.equal(cpExpanded.buildState, "needs_retest");
      assert.equal(cpExpanded.status, "yellow");

      // Transitive downstream verified checkpoint ALSO rippled to needs_retest!
      assert.ok(retestCheckpointIds.includes("cp-gather"));
      assert.ok(retestCheckpointIds.includes("cp-downstream"));

      // Patch handoff packet uses "modify_existing" mode and inherits culprit's owned files
      const patchPacket = buildHandoffPacket(patchedGraph, patchNode.id);
      assert.equal(patchPacket.mode, "modify_existing");
      assert.deepEqual(patchPacket.targetFiles, ["scripts/woodcutter_ai.lua"]);

      // Once patch is built and cp-gather is re-verified, the patch node folds cleanly into the milestone!
      await store.updateNodeBuildState({
        nodeId: patchNode.id,
        buildState: "built",
        files: ["scripts/woodcutter_ai.lua"],
      });
      const { graph: rearchived } = await store.verifyAndArchiveCheckpoint(
        "cp-gather",
        "Nearest-tree distance sorting verified.",
        { skipGitSnapshot: true }
      );
      const archivedPatch = rearchived.nodes.find((n) => n.id === patchNode.id)!;
      assert.equal(archivedPatch.lifecycle, "archived");
    });
  });

  it("saves automatic Git restore points at Checkpoints and rolls back broken product edits safely", async () => {
    await withTempWorkspace(async (dir, store) => {
      const luaPath = path.join(dir, "scripts", "woodcutter_ai.lua");
      await fs.mkdir(path.dirname(luaPath), { recursive: true });
      const workingCode = "function pick_tree(dwarf) return find_nearest_tree(dwarf) end\n";
      await fs.writeFile(luaPath, workingCode, "utf8");

      await store.upsertCommittedNode({
        id: "t-lua",
        title: "Woodcutter Script",
        status: "green",
        stage: "mvp",
        buildState: "built",
        plainSummary: "Nearest tree picker.",
        technicalSpec: {
          architecture: "DFHack Lua script",
          interfaces: "pick_tree(dwarf)",
          files: ["scripts/woodcutter_ai.lua"],
        },
      });
      await store.upsertCommittedNode({
        id: "cp-v1",
        title: "Checkpoint v1",
        nodeType: "checkpoint",
        status: "green",
        stage: "mvp",
        plainSummary: "Working woodcutter v1.",
        upstreamIds: ["t-lua"],
        checkpointMeta: {
          clusterNodeIds: ["t-lua"],
          acceptanceCriteria: "Script runs cleanly.",
          userVerified: false,
          collapsed: false,
        },
      });

      const archived = await store.verifyAndArchiveCheckpoint(
        "cp-v1",
        "v1 woodcutter script verified."
      );
      assert.ok(archived.gitCommitHash, "Should record Git commit hash");
      assert.equal(archived.gitTagName, "dr-roadmap/cp/cp-v1");

      // Simulate a bad later edit that breaks the script and creates an unwanted file
      await fs.writeFile(luaPath, "BROKEN SYNTAX CRASH ((((\n", "utf8");
      const strayFile = path.join(dir, "scripts", "broken_experiment.lua");
      await fs.writeFile(strayFile, "bad file\n", "utf8");

      // Add a downstream node on the roadmap AFTER cp-v1; rolling back code must NOT erase the roadmap!
      await store.upsertCommittedNode({
        id: "t-next",
        title: "Experimental Feature",
        status: "yellow",
        stage: "mvp",
        plainSummary: "Tried risky change.",
        upstreamIds: ["cp-v1"],
      });

      const { graph: afterRollback, rollback } =
        await store.rollbackToCheckpoint("cp-v1");
      assert.equal(rollback.restoredCommitHash, archived.gitCommitHash);

      // Working Lua code is restored word-for-word, while roadmap node t-next is still preserved!
      assert.equal(await fs.readFile(luaPath, "utf8"), workingCode);
      assert.ok(afterRollback.nodes.some((n) => n.id === "t-next"));
    });
  });

  it("enforces unverified upstream checkpoints, updates projectGoal, promotes parked ideas cleanly, and stores fileOwnership symbols", async () => {
    await withTempWorkspace(async (_dir, store) => {
      // 1. Empty graph initialized first (e.g. Welcome screen), then projectGoal updated
      await store.loadOrCreate();
      const updatedMeta = await store.loadOrCreate(
        "JRPG Arena",
        "FFX Sphere Grid battle arena"
      );
      assert.equal(updatedMeta.projectName, "JRPG Arena");
      assert.equal(updatedMeta.projectGoal, "FFX Sphere Grid battle arena");

      // 2. Upstream Checkpoint 4 unverified blocks Milestone 5 build
      await store.upsertCommittedNode({
        id: "t4",
        title: "Sphere Grid Core",
        status: "green",
        stage: "mvp",
        plainSummary: "28-node grid.",
      });
      await store.upsertCommittedNode({
        id: "cp4",
        title: "CP4 Sphere Grid",
        nodeType: "checkpoint",
        status: "green",
        stage: "mvp",
        plainSummary: "Verify Sphere Grid.",
        upstreamIds: ["t4"],
        checkpointMeta: {
          clusterNodeIds: ["t4"],
          acceptanceCriteria: "Nodes unlock properly.",
          userVerified: false,
          collapsed: false,
        },
      });
      await store.upsertCommittedNode({
        id: "t5",
        title: "Save / Load",
        status: "green",
        stage: "mvp",
        plainSummary: "Atomic JSON save.",
        upstreamIds: ["cp4"],
      });
      await store.upsertCommittedNode({
        id: "cp5",
        title: "CP5 Save System",
        nodeType: "checkpoint",
        status: "green",
        stage: "mvp",
        plainSummary: "Verify Save/Load.",
        upstreamIds: ["t5"],
        checkpointMeta: {
          clusterNodeIds: ["t5"],
          acceptanceCriteria: "Save reloads cleanly.",
          userVerified: false,
          collapsed: false,
        },
      });

      await store.updateNodeBuildState({
        nodeId: "t4",
        buildState: "built",
        files: ["models.py"],
        fileOwnership: { "models.py": ["SphereNode", "SphereGrid"] },
      });

      // CP4 is now ready_for_test (unverified) -> CP5 must be blocked!
      await assert.rejects(
        () => store.startMilestoneBuild("cp5"),
        /upstream checkpoint\(s\) are still unverified/i
      );

      // 3. Park an idea and promote it cleanly without leaving a duplicate in parkingLot
      await store.upsertCommittedNode({
        id: "crafting",
        title: "Item Crafting",
        status: "yellow",
        stage: "later",
        plainSummary: "Combine loot drops.",
      });
      await store.clearNode("crafting", { forceAction: "park" });
      assert.equal((await store.load()).parkingLot.length, 1);

      const { graph: afterPromote, node: promoted } =
        await store.promoteFromParkingLot({
          parkedIdOrTitle: "Item Crafting",
          targetLifecycle: "committed",
          status: "green",
          stage: "mvp",
        });
      assert.equal(afterPromote.parkingLot.length, 0);
      assert.equal(promoted.title, "Item Crafting");
      assert.equal(promoted.lifecycle, "committed");

      const t4Reloaded = afterPromote.nodes.find((n) => n.id === "t4")!;
      assert.deepEqual(t4Reloaded.technicalSpec?.fileOwnership, {
        "models.py": ["SphereNode", "SphereGrid"],
      });
    });
  });
});
