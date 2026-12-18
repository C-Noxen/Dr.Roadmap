import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { describe, it } from "node:test";
import {
  buildHandoffPacket,
  canAddEdge,
  getMvpAnalysis,
  RoadmapStore,
  topologicalSort,
  validateDag,
} from "../core/index.js";

async function withTempWorkspace(
  fn: (dir: string, store: RoadmapStore) => Promise<void>
): Promise<void> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "dr-roadmap-test-"));
  try {
    const store = new RoadmapStore(dir);
    await fn(dir, store);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

describe("Cluster 1 — Core DAG Engine & Crash-Safe Storage", () => {
  it("prevents self-loops and transitive circular dependencies", async () => {
    await withTempWorkspace(async (_dir, store) => {
      await store.upsertCommittedNode({
        id: "n1",
        title: "Schema",
        status: "green",
        stage: "mvp",
        plainSummary: "Define graph types.",
      });
      await store.upsertCommittedNode({
        id: "n2",
        title: "DAG Engine",
        status: "green",
        stage: "mvp",
        plainSummary: "Validate graph.",
        upstreamIds: ["n1"],
      });
      const { graph } = await store.upsertCommittedNode({
        id: "n3",
        title: "Storage",
        status: "green",
        stage: "mvp",
        plainSummary: "Save files to disk.",
        upstreamIds: ["n2"],
      });

      assert.equal(canAddEdge(graph, "n1", "n1").ok, false);
      const backEdgeCheck = canAddEdge(graph, "n3", "n1");
      assert.equal(backEdgeCheck.ok, false);
      assert.match(backEdgeCheck.reason ?? "", /circular dependency/i);

      await assert.rejects(
        () => store.addDependencyEdge("n3", "n1"),
        /circular dependency/i
      );

      const ordered = topologicalSort(await store.load());
      assert.deepEqual(
        ordered.map((n) => n.id),
        ["n1", "n2", "n3"]
      );
    });
  });

  it("isolates Ghost nodes from dependencies and handoffs, and clears them immediately", async () => {
    await withTempWorkspace(async (_dir, store) => {
      await store.upsertCommittedNode({
        id: "base",
        title: "Base Node",
        status: "green",
        stage: "mvp",
        plainSummary: "Committed base node.",
      });

      const { node: ghost } = await store.submitGhostConcept({
        id: "ghost-idea",
        title: "Multiplayer Voice Chat",
        plainSummary: "Add live voice rooms right inside v1.",
      });

      assert.equal(ghost.lifecycle, "ghost");
      assert.equal(ghost.queuedForReview, true);

      // Ghost nodes cannot be wired into dependency edges
      await assert.rejects(
        () => store.addDependencyEdge("base", "ghost-idea"),
        /Ghost nodes/i
      );

      // Ghost nodes cannot produce build handoff packets
      const loaded = await store.load();
      assert.throws(
        () => buildHandoffPacket(loaded, "ghost-idea"),
        /unreviewed ghost node/i
      );

      // Clearing a ghost node removes it immediately from disk
      const clearRes = await store.clearNode("ghost-idea");
      assert.equal(clearRes.cleared, true);
      assert.equal(clearRes.action, "deleted_ghost");

      const reloaded = await store.load();
      assert.equal(
        reloaded.nodes.some((n) => n.id === "ghost-idea"),
        false
      );
    });
  });

  it("guards against silently deleting committed nodes with downstream dependents", async () => {
    await withTempWorkspace(async (_dir, store) => {
      await store.upsertCommittedNode({
        id: "auth",
        title: "User Auth",
        status: "green",
        stage: "mvp",
        plainSummary: "Sign in users.",
      });
      await store.upsertCommittedNode({
        id: "profile",
        title: "Profile Page",
        status: "yellow",
        stage: "mvp",
        plainSummary: "Display signed-in user profile.",
        upstreamIds: ["auth"],
      });

      const blockedAttempt = await store.clearNode("auth");
      assert.equal(blockedAttempt.cleared, false);
      assert.equal(blockedAttempt.requiresConfirmation, true);
      assert.deepEqual(blockedAttempt.affectedDownstreamIds, ["profile"]);

      // User chooses to park it in Scope Parking Lot instead
      const parkedAttempt = await store.clearNode("auth", {
        forceAction: "park",
        parkReason: "Deferring auth until local-only MVP works.",
      });
      assert.equal(parkedAttempt.cleared, true);
      assert.equal(parkedAttempt.action, "parked");

      const after = await store.load();
      assert.equal(after.parkingLot.length, 1);
      assert.equal(after.parkingLot[0].title, "User Auth");
      assert.equal(validateDag(after).valid, true);
    });
  });

  it("never silently flips Yellow flags to Green without explicit user confirmation", async () => {
    await withTempWorkspace(async (_dir, store) => {
      await store.upsertCommittedNode({
        id: "storage-choice",
        title: "Storage Engine",
        status: "yellow",
        stage: "mvp",
        plainSummary: "Save roadmap data locally.",
        blockerReason: "Need to verify Windows file lock retry behavior.",
      });

      const { node: suggested } = await store.suggestYellowResolution(
        "storage-choice",
        "Resolved via atomic temp-file + retry loop in store.ts",
        "Decision 5 unified Node.js fs/promises handles Windows EPERM retries."
      );
      assert.equal(suggested.status, "yellow");
      assert.ok(suggested.suggestedResolution);

      // User rejects first -> stays yellow, clears suggestion
      const { node: keptYellow } = await store.confirmYellowResolution(
        "storage-choice",
        false
      );
      assert.equal(keptYellow.status, "yellow");
      assert.equal(keptYellow.suggestedResolution, null);

      // Suggest again and approve -> flips to green
      await store.suggestYellowResolution(
        "storage-choice",
        "Verified on Windows Node v24",
        "Passed atomic rename test."
      );
      const { node: confirmedGreen } = await store.confirmYellowResolution(
        "storage-choice",
        true
      );
      assert.equal(confirmedGreen.status, "green");
      assert.equal(confirmedGreen.blockerReason, null);
      assert.equal(confirmedGreen.suggestedResolution, null);
    });
  });

  it("routes Layer 1 edits on committed nodes through pendingEdit review gate", async () => {
    await withTempWorkspace(async (_dir, store) => {
      await store.upsertCommittedNode({
        id: "ui-card",
        title: "Briefing Card",
        status: "green",
        stage: "mvp",
        plainSummary: "Original plain summary.",
        technicalSpec: {
          architecture: "Single-column React component",
          interfaces: "BriefingCardProps",
          files: ["core/ui/BriefingCard.tsx"],
        },
      });

      const { node: pending } = await store.proposeLayer1Edit(
        "ui-card",
        "Updated summary requesting side-by-side comparison."
      );
      assert.equal(pending.plainSummary, "Original plain summary.");
      assert.equal(
        pending.pendingEdit?.plainSummary,
        "Updated summary requesting side-by-side comparison."
      );
      assert.equal(pending.queuedForReview, true);

      const { node: applied } = await store.applyReviewedLayer1Edit({
        nodeId: "ui-card",
        approved: true,
      });
      assert.equal(
        applied.plainSummary,
        "Updated summary requesting side-by-side comparison."
      );
      assert.equal(applied.pendingEdit, null);
      assert.equal(applied.queuedForReview, false);
    });
  });

  it("computes MVP reachability, archives Checkpoint clusters, and supports re-expanding", async () => {
    await withTempWorkspace(async (dir, store) => {
      // Upstream prerequisite marked "later", but depended on by an "mvp" node -> implicitly required!
      await store.upsertCommittedNode({
        id: "t1",
        title: "Task 1",
        status: "green",
        stage: "later",
        plainSummary: "Foundational task 1.",
      });
      await store.upsertCommittedNode({
        id: "t2",
        title: "Task 2",
        status: "green",
        stage: "mvp",
        plainSummary: "Task 2 building on Task 1.",
        upstreamIds: ["t1"],
      });
      await store.upsertCommittedNode({
        id: "cp1",
        title: "Checkpoint 1",
        nodeType: "checkpoint",
        status: "green",
        stage: "mvp",
        plainSummary: "Verify Tasks 1 & 2 work together.",
        upstreamIds: ["t2"],
        checkpointMeta: {
          clusterNodeIds: ["t1", "t2"],
          acceptanceCriteria: "All unit tests pass.",
          userVerified: false,
          collapsed: false,
        },
      });
      await store.upsertCommittedNode({
        id: "t3",
        title: "Task 3 (Next Cluster)",
        status: "green",
        stage: "mvp",
        plainSummary: "Builds on Checkpoint 1.",
        upstreamIds: ["t2"],
      });

      const preArchiveGraph = await store.load();
      const mvp = getMvpAnalysis(preArchiveGraph);
      assert.ok(mvp.requiredNodeIds.includes("t1"));
      assert.ok(mvp.requiredNodeIds.includes("t2"));

      // Archive Checkpoint 1
      const archiveRes = await store.verifyAndArchiveCheckpoint(
        "cp1",
        "Cluster 1 verified: schema, DAG validation, and atomic store operational."
      );
      assert.equal(archiveRes.checkpoint.checkpointMeta?.userVerified, true);
      assert.equal(archiveRes.checkpoint.checkpointMeta?.collapsed, true);

      // Active node markdown files for t1 & t2 moved to archive/cp1/
      await assert.rejects(() =>
        fs.access(path.join(dir, ".dr-roadmap", "nodes", "t1.md"))
      );
      await fs.access(
        path.join(dir, ".dr-roadmap", "archive", "cp1", "t1.md")
      );
      await fs.access(
        path.join(dir, ".dr-roadmap", "archive", "cp1", "MILESTONE_SUMMARY.md")
      );

      // Handoff packet for downstream t3 uses the concise milestone summary instead of archived working notes
      const postArchiveGraph = await store.load();
      const packet = buildHandoffPacket(postArchiveGraph, "t3");
      assert.equal(packet.upstreamContext.length, 1);
      assert.equal(packet.upstreamContext[0].id, "cp1");
      assert.equal(packet.upstreamContext[0].fromArchivedMilestone, true);
      assert.match(packet.upstreamContext[0].summary, /Cluster 1 verified/);

      // User can expand the collapsed milestone later to inspect or edit
      const { checkpoint: expanded } = await store.setCheckpointCollapsed(
        "cp1",
        false
      );
      assert.equal(expanded.checkpointMeta?.collapsed, false);
    });
  });
});
