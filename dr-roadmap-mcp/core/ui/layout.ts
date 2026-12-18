/**
 * Pure graph layout and collapsed-milestone folding helpers for Dr. Roadmap.
 * Zero MCP or Antigravity imports.
 */

import dagre from "@dagrejs/dagre";
import type { NodePosition, RoadmapEdge, RoadmapGraph, RoadmapNode } from "../schema.js";

export const CARD_WIDTH = 260;
export const CARD_HEIGHT = 128;

export interface FoldedGraphView {
  visibleNodes: RoadmapNode[];
  visibleEdges: RoadmapEdge[];
  positions: Record<string, NodePosition>;
  hiddenMemberToCheckpoint: Map<string, string>;
}

/**
 * Folds members of collapsed Checkpoint clusters into their parent Checkpoint node
 * and re-routes incoming/outgoing edges cleanly so directional arrows stay continuous.
 */
export function buildFoldedGraphView(graph: RoadmapGraph): FoldedGraphView {
  const hiddenMemberToCheckpoint = new Map<string, string>();

  for (const node of graph.nodes) {
    if (node.nodeType === "checkpoint" && node.checkpointMeta?.collapsed) {
      for (const memberId of node.checkpointMeta.clusterNodeIds) {
        if (memberId !== node.id) {
          hiddenMemberToCheckpoint.set(memberId, node.id);
        }
      }
    }
  }

  const visibleNodes = graph.nodes.filter(
    (n) => !hiddenMemberToCheckpoint.has(n.id)
  );
  const visibleNodeIds = new Set(visibleNodes.map((n) => n.id));

  const seenEdgeKeys = new Set<string>();
  const visibleEdges: RoadmapEdge[] = [];

  for (const edge of graph.edges) {
    const mappedSource = hiddenMemberToCheckpoint.get(edge.source) ?? edge.source;
    const mappedTarget = hiddenMemberToCheckpoint.get(edge.target) ?? edge.target;

    if (mappedSource === mappedTarget) continue;
    if (!visibleNodeIds.has(mappedSource) || !visibleNodeIds.has(mappedTarget)) {
      continue;
    }

    const edgeKind = edge.edgeKind ?? "prerequisite";
    const key =
      edgeKind === "interaction"
        ? `interaction:${[mappedSource, mappedTarget].sort().join("<->")}`
        : `prerequisite:${mappedSource}->${mappedTarget}`;
    if (seenEdgeKeys.has(key)) continue;
    seenEdgeKeys.add(key);

    visibleEdges.push({
      id: edge.id,
      source: mappedSource,
      target: mappedTarget,
      edgeKind,
      label: edge.label,
      interactionQuestion: edge.interactionQuestion,
      resolved: edge.resolved,
      resolutionSummary: edge.resolutionSummary,
    });
  }

  // Fill sensible non-overlapping positions if any visible node lacks saved coordinates
  const computedAuto = computeDagrePositions(visibleNodes, visibleEdges);
  const positions: Record<string, NodePosition> = {};
  for (const node of visibleNodes) {
    positions[node.id] = graph.positions[node.id] ?? computedAuto[node.id] ?? { x: 80, y: 80 };
  }

  return {
    visibleNodes,
    visibleEdges,
    positions,
    hiddenMemberToCheckpoint,
  };
}

/**
 * Computes a clean left-to-right directional converging DAG layout for committed/archived nodes,
 * grouping parallel `systemGroup` branches cleanly toward `"goal"` / integration checkpoints
 * while placing unreviewed Ghost concepts in a neat Staging Lane at the top of the canvas.
 */
export function computeDagrePositions(
  visibleNodes: RoadmapNode[],
  visibleEdges: RoadmapEdge[]
): Record<string, NodePosition> {
  const g = new dagre.graphlib.Graph();
  g.setDefaultEdgeLabel(() => ({}));
  g.setGraph({
    rankdir: "LR",
    nodesep: 56,
    ranksep: 105,
    marginx: 60,
    marginy: 130,
  });

  const rawStructural = visibleNodes.filter((n) => n.lifecycle !== "ghost");
  const ghostNodes = visibleNodes.filter((n) => n.lifecycle === "ghost");

  // Keep parallel systemGroup lanes grouped in deterministic first-seen order
  const groupOrder = new Map<string, number>();
  for (const node of rawStructural) {
    const grp = node.systemGroup?.trim() || "";
    if (!groupOrder.has(grp)) {
      groupOrder.set(grp, groupOrder.size);
    }
  }
  const structuralNodes = [...rawStructural].sort((a, b) => {
    const ga = groupOrder.get(a.systemGroup?.trim() || "") ?? 0;
    const gb = groupOrder.get(b.systemGroup?.trim() || "") ?? 0;
    return ga - gb;
  });

  for (const node of structuralNodes) {
    g.setNode(node.id, { width: CARD_WIDTH, height: CARD_HEIGHT });
  }

  const structuralSet = new Set(structuralNodes.map((n) => n.id));
  for (const edge of visibleEdges) {
    if ((edge.edgeKind ?? "prerequisite") !== "prerequisite") {
      continue;
    }
    if (structuralSet.has(edge.source) && structuralSet.has(edge.target)) {
      g.setEdge(edge.source, edge.target);
    }
  }

  dagre.layout(g);

  const positions: Record<string, NodePosition> = {};
  for (const node of structuralNodes) {
    const pos = g.node(node.id);
    if (pos) {
      positions[node.id] = {
        x: Math.round(pos.x - CARD_WIDTH / 2),
        y: Math.round(pos.y - CARD_HEIGHT / 2 + (ghostNodes.length > 0 ? 80 : 0)),
      };
    }
  }

  // Place unlinked Ghost nodes neatly across a top staging lane
  ghostNodes.forEach((ghost, idx) => {
    positions[ghost.id] = {
      x: 60 + idx * (CARD_WIDTH + 36),
      y: 28,
    };
  });

  return positions;
}
