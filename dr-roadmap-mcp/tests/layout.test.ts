import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createEmptyGraph } from "../core/schema.js";
import { buildFoldedGraphView } from "../core/ui/layout.js";

describe("Cluster 3 — Collapsed Milestone Arrow Folding & Dagre Layout", () => {
  it("hides collapsed cluster members, preserves continuous directional arrows, and stages Ghost nodes in top lane", () => {
    const graph = createEmptyGraph("Folding Test");
    const now = new Date().toISOString();

    graph.nodes.push(
      {
        id: "t1",
        title: "Task 1",
        nodeType: "task",
        lifecycle: "archived",
        status: "green",
        stage: "mvp",
        buildState: "built",
        plainSummary: "Task 1",
        blockerReason: null,
        blockingQuestion: null,
        selectedOptionId: null,
        suggestedResolution: null,
        proposedOptions: [],
        pendingEdit: null,
        queuedForReview: false,
        technicalSpec: null,
        checkpointMeta: null,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: "cp1",
        title: "Checkpoint 1",
        nodeType: "checkpoint",
        lifecycle: "committed",
        status: "green",
        stage: "mvp",
        buildState: "built",
        plainSummary: "CP1",
        blockerReason: null,
        blockingQuestion: null,
        selectedOptionId: null,
        suggestedResolution: null,
        proposedOptions: [],
        pendingEdit: null,
        queuedForReview: false,
        technicalSpec: null,
        checkpointMeta: {
          clusterNodeIds: ["t1"],
          acceptanceCriteria: "Pass",
          userVerified: true,
          collapsed: true,
          milestoneSummary: "Done",
        },
        createdAt: now,
        updatedAt: now,
      },
      {
        id: "t2",
        title: "Task 2",
        nodeType: "task",
        lifecycle: "committed",
        status: "yellow",
        stage: "mvp",
        buildState: "not_built",
        plainSummary: "Task 2",
        blockerReason: "Check",
        blockingQuestion: null,
        selectedOptionId: null,
        suggestedResolution: null,
        proposedOptions: [],
        pendingEdit: null,
        queuedForReview: false,
        technicalSpec: null,
        checkpointMeta: null,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: "ghost1",
        title: "Ghost Idea",
        nodeType: "task",
        lifecycle: "ghost",
        status: "red",
        stage: "mvp",
        buildState: "not_built",
        plainSummary: "Unreviewed idea",
        blockerReason: "Unreviewed",
        blockingQuestion: null,
        selectedOptionId: null,
        suggestedResolution: null,
        proposedOptions: [],
        pendingEdit: null,
        queuedForReview: true,
        technicalSpec: null,
        checkpointMeta: null,
        createdAt: now,
        updatedAt: now,
      }
    );

    // Edge goes directly from collapsed member t1 -> t2; folding must remap it to cp1 -> t2!
    graph.edges.push(
      { id: "e1", source: "t1", target: "cp1" },
      { id: "e2", source: "t1", target: "t2" }
    );

    const folded = buildFoldedGraphView(graph);
    assert.deepEqual(
      folded.visibleNodes.map((n) => n.id),
      ["cp1", "t2", "ghost1"]
    );
    assert.equal(folded.visibleEdges.length, 1);
    assert.equal(folded.visibleEdges[0].source, "cp1");
    assert.equal(folded.visibleEdges[0].target, "t2");

    // Ghost node sits in top staging lane above structural DAG nodes
    assert.ok(folded.positions["ghost1"].y < folded.positions["cp1"].y);
    assert.ok(folded.positions["cp1"].x < folded.positions["t2"].x);
  });
});
