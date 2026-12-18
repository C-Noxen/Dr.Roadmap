import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { canTriggerCheckpointBuild } from "../core/dag.js";
import { createEmptyGraph } from "../core/schema.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

describe("Step 3 Final Convergence (CP8_Final) — Converging Web UI Bundle, Build Guards & Skill v0.3.0", () => {
  it("gates UI ▶ Build button (canTriggerCheckpointBuild) on creative assumptions and cross-branch interactions", () => {
    const graph = createEmptyGraph("UI Guard Test");
    const now = new Date().toISOString();

    graph.nodes.push(
      {
        id: "t_a",
        title: "Combat Engine",
        nodeType: "task",
        lifecycle: "committed",
        status: "green",
        stage: "mvp",
        buildState: "not_built",
        plainSummary: "Combat branch",
        blockerReason: null,
        blockingQuestion: null,
        selectedOptionId: null,
        suggestedResolution: null,
        proposedOptions: [],
        pendingEdit: null,
        queuedForReview: false,
        technicalSpec: null,
        checkpointMeta: null,
        systemGroup: "Combat",
        creativeAssumptions: [
          {
            id: "ca1",
            summary: "Crit multiplier",
            proposedDefault: "1.5x damage",
            approved: false,
          },
        ],
        createdAt: now,
        updatedAt: now,
      },
      {
        id: "t_b",
        title: "Sphere Grid",
        nodeType: "task",
        lifecycle: "committed",
        status: "green",
        stage: "mvp",
        buildState: "not_built",
        plainSummary: "Grid branch",
        blockerReason: null,
        blockingQuestion: null,
        selectedOptionId: null,
        suggestedResolution: null,
        proposedOptions: [],
        pendingEdit: null,
        queuedForReview: false,
        technicalSpec: null,
        checkpointMeta: null,
        systemGroup: "Progression",
        creativeAssumptions: [],
        createdAt: now,
        updatedAt: now,
      },
      {
        id: "cp1",
        title: "CP1: Merged Arena",
        nodeType: "checkpoint",
        lifecycle: "committed",
        status: "green",
        stage: "mvp",
        buildState: "not_built",
        plainSummary: "Verify arena",
        blockerReason: null,
        blockingQuestion: null,
        selectedOptionId: null,
        suggestedResolution: null,
        proposedOptions: [],
        pendingEdit: null,
        queuedForReview: false,
        technicalSpec: null,
        checkpointMeta: {
          clusterNodeIds: ["t_a", "t_b"],
          acceptanceCriteria: "Pass",
          userVerified: false,
          collapsed: false,
        },
        createdAt: now,
        updatedAt: now,
      }
    );

    graph.edges.push(
      { id: "e1", source: "t_a", target: "cp1", edgeKind: "prerequisite" },
      { id: "e2", source: "t_b", target: "cp1", edgeKind: "prerequisite" },
      {
        id: "ix1",
        source: "t_a",
        target: "t_b",
        edgeKind: "interaction",
        interactionQuestion: "How do skills trigger?",
        resolved: false,
      }
    );

    const cpNode = graph.nodes.find((n) => n.id === "cp1")!;

    // Blocked by unapproved creative assumption
    assert.equal(canTriggerCheckpointBuild(graph, cpNode), false);

    // Approve creative assumption -> still blocked by unresolved cross-branch interaction
    graph.nodes[0].creativeAssumptions![0].approved = true;
    assert.equal(canTriggerCheckpointBuild(graph, cpNode), false);

    // Resolve interaction -> UI ▶ Build button unlocks!
    graph.edges[2].resolved = true;
    assert.equal(canTriggerCheckpointBuild(graph, cpNode), true);
  });

  it("bundles Step 3 single-file HTML UI and v0.3.0 plugin manifest & SKILL.md cleanly", async () => {
    const pkgRoot = path.resolve(__dirname, "..", "..");
    const builtHtml = await fs.readFile(
      path.join(pkgRoot, "dist-ui", "index.html"),
      "utf8"
    );
    assert.ok(builtHtml.includes("PROJECT FIELD NOTES"));
    assert.ok(builtHtml.includes("Creative Guardrails"));
    assert.ok(builtHtml.includes("Cross-Branch Interaction"));
    assert.ok(builtHtml.includes("FINAL GOAL"));

    const pluginJson = JSON.parse(
      await fs.readFile(
        path.join(pkgRoot, "plugin-bundle", "plugin.json"),
        "utf8"
      )
    ) as { version: string };
    assert.match(pluginJson.version, /^0\.[34]\.0$/);

    const skillMd = await fs.readFile(
      path.join(pkgRoot, "plugin-bundle", "skills", "dr-roadmap", "SKILL.md"),
      "utf8"
    );
    assert.match(skillMd, /v0\.[34]/);
    assert.match(skillMd, /Flagged Field Notes for This Turn/);
    assert.match(skillMd, /\[Proposed Default — Approve or Tweak\]/);
    assert.match(skillMd, /upsert_interaction_edge/);
  });
});
