/**
 * Pure DAG validation, cross-branch interaction edge handling, anti-conga-line diagnostics,
 * impact analysis, MVP subgraph reachability, Yellow-flag confirmation rules,
 * downstream re-test ripple, and handoff packet assembly.
 * Zero Node.js, MCP, or Antigravity imports.
 */

import {
  ApprovalPolicy,
  CreativeAssumption,
  HandoffMode,
  HandoffPacket,
  RoadmapEdge,
  RoadmapGraph,
  RoadmapNode,
  SuggestedResolution,
} from "./schema.js";

export interface DagValidationResult {
  valid: boolean;
  errors: string[];
  cycleNodeIds?: string[];
}

export interface DependencyImpact {
  directUpstream: string[];
  allUpstream: string[];
  directDownstream: string[];
  allDownstream: string[];
}

export interface MvpAnalysis {
  /** Committed/archived node IDs required for MVP (explicit MVP nodes + transitive prerequisites). */
  requiredNodeIds: string[];
  /** Red-flagged nodes blocking the MVP subgraph. */
  hardBlockerIds: string[];
  /** Yellow-flagged nodes in the MVP subgraph needing attention. */
  yellowAttentionIds: string[];
  /** Committed Green nodes whose direct upstream prerequisites are all Green or archived and not yet built. */
  readyToBuildIds: string[];
  /** Nodes actively being coded right now (pulsing blue spotlight). */
  activelyBuildingIds: string[];
  /** Checkpoints or nodes waiting on user test / re-test (warm gold spotlight). */
  awaitingUserTestIds: string[];
  /** Nodes with one or more unapproved creativeAssumptions blocking silent AI creative liberties. */
  unapprovedCreativeNodeIds: string[];
  /** Cross-branch dashed `"interaction"` edges whose design question is not yet resolved. */
  unresolvedInteractionEdgeIds: string[];
  /** Non-null warning if the structural roadmap degenerated into a 1D single-file conga line. */
  linearityWarning: string | null;
}

export function isPrerequisiteEdge(edge: RoadmapEdge): boolean {
  return (edge.edgeKind ?? "prerequisite") === "prerequisite";
}

/**
 * Decision 14: Determines whether an unapproved creative assumption blocks milestone execution
 * under the project's active 3-stop Strictness Dial (`"hands_on"` | `"balanced"` | `"fast_prototype"`).
 */
export function isBlockingCreativeAssumption(
  assumption: CreativeAssumption,
  policy: ApprovalPolicy = "balanced"
): boolean {
  if (assumption.approved) return false;
  if (policy === "fast_prototype") return false;
  if (policy === "hands_on") return true;
  return (assumption.impact ?? "core") === "core";
}

export function getBlockingCreativeAssumptions(
  node: RoadmapNode,
  policy: ApprovalPolicy = "balanced"
): CreativeAssumption[] {
  return (node.creativeAssumptions ?? []).filter((a) =>
    isBlockingCreativeAssumption(a, policy)
  );
}

/**
 * Pure eligibility check for the UI `▶ Build This Milestone` button on Checkpoint cards.
 * Mirrors `RoadmapStore.startMilestoneBuild` guards (Red/Ghost blockers, unverified upstream
 * checkpoints, unapproved creativeAssumptions, and unresolved cross-branch interaction lines).
 */
export function canTriggerCheckpointBuild(
  graph: RoadmapGraph,
  node: RoadmapNode
): boolean {
  if (node.nodeType !== "checkpoint" || !node.checkpointMeta) return false;
  if (node.checkpointMeta.userVerified) return false;

  const hasUnbuiltMember = node.checkpointMeta.clusterNodeIds.some((mId) => {
    const m = graph.nodes.find((x) => x.id === mId);
    return (
      m !== undefined && m.lifecycle !== "archived" && m.buildState !== "built"
    );
  });
  if (!hasUnbuiltMember) return false;

  const impact = getDependencyImpact(graph, node.id);
  const scopeIds = new Set([
    ...node.checkpointMeta.clusterNodeIds,
    ...impact.allUpstream,
  ]);
  const policy = graph.approvalPolicy ?? "balanced";
  for (const id of scopeIds) {
    const up = graph.nodes.find((x) => x.id === id);
    if (
      up &&
      up.lifecycle !== "archived" &&
      (up.lifecycle === "ghost" ||
        up.status === "red" ||
        getBlockingCreativeAssumptions(up, policy).length > 0)
    ) {
      return false;
    }
  }
  const clusterSet = new Set(node.checkpointMeta.clusterNodeIds);
  const hasUnresolvedInteraction = graph.edges.some(
    (e) =>
      !isPrerequisiteEdge(e) &&
      !e.resolved &&
      (clusterSet.has(e.source) || clusterSet.has(e.target))
  );
  if (hasUnresolvedInteraction) {
    return false;
  }
  for (const upId of impact.allUpstream) {
    const up = graph.nodes.find((x) => x.id === upId);
    if (up && up.nodeType === "checkpoint" && !up.checkpointMeta?.userVerified) {
      return false;
    }
  }
  return true;
}

function getActiveStructuralNodes(graph: RoadmapGraph): Map<string, RoadmapNode> {
  const map = new Map<string, RoadmapNode>();
  for (const node of graph.nodes) {
    if (node.lifecycle !== "ghost") {
      map.set(node.id, node);
    }
  }
  return map;
}

/**
 * Checks whether adding a structural prerequisite edge `source -> target` is legal and acyclic.
 * Ghost nodes cannot participate in committed prerequisite edges.
 */
export function canAddEdge(
  graph: RoadmapGraph,
  source: string,
  target: string
): { ok: boolean; reason?: string } {
  if (source === target) {
    return { ok: false, reason: "Self-dependency loops are not allowed." };
  }

  const nodeById = new Map(graph.nodes.map((n) => [n.id, n]));
  const srcNode = nodeById.get(source);
  const tgtNode = nodeById.get(target);

  if (!srcNode) {
    return { ok: false, reason: `Source node "${source}" does not exist.` };
  }
  if (!tgtNode) {
    return { ok: false, reason: `Target node "${target}" does not exist.` };
  }
  if (srcNode.lifecycle === "ghost" || tgtNode.lifecycle === "ghost") {
    return {
      ok: false,
      reason:
        "Ghost nodes (pending review) cannot be wired into roadmap dependencies until reviewed and committed.",
    };
  }
  if (
    graph.edges.some(
      (e) =>
        isPrerequisiteEdge(e) && e.source === source && e.target === target
    )
  ) {
    return {
      ok: false,
      reason: `Dependency edge "${source} -> ${target}" already exists.`,
    };
  }

  const adjacency = new Map<string, string[]>();
  for (const edge of graph.edges) {
    if (!isPrerequisiteEdge(edge)) continue;
    const list = adjacency.get(edge.source) ?? [];
    list.push(edge.target);
    adjacency.set(edge.source, list);
  }

  const visited = new Set<string>();
  const queue: string[] = [target];
  while (queue.length > 0) {
    const current = queue.shift()!;
    if (current === source) {
      return {
        ok: false,
        reason: `Adding "${source} -> ${target}" would create a circular dependency.`,
      };
    }
    if (visited.has(current)) continue;
    visited.add(current);
    for (const next of adjacency.get(current) ?? []) {
      if (!visited.has(next)) {
        queue.push(next);
      }
    }
  }

  return { ok: true };
}

/**
 * Checks whether a dashed cross-branch `"interaction"` line (`A <--⚡--> B`) is valid.
 * Interaction lines represent mutual design influence between branches and do NOT create build cycles.
 */
export function canAddInteractionEdge(
  graph: RoadmapGraph,
  source: string,
  target: string
): { ok: boolean; reason?: string } {
  if (source === target) {
    return { ok: false, reason: "Cannot create an interaction line from a node to itself." };
  }
  const nodeById = new Map(graph.nodes.map((n) => [n.id, n]));
  if (!nodeById.has(source)) {
    return { ok: false, reason: `Node "${source}" does not exist.` };
  }
  if (!nodeById.has(target)) {
    return { ok: false, reason: `Node "${target}" does not exist.` };
  }
  return { ok: true };
}

/**
 * Validates the entire graph for duplicate IDs, dangling/ghost prerequisite edges, and build cycles.
 */
export function validateDag(graph: RoadmapGraph): DagValidationResult {
  const errors: string[] = [];
  const nodeById = new Map<string, RoadmapNode>();

  for (const node of graph.nodes) {
    if (nodeById.has(node.id)) {
      errors.push(`Duplicate node ID "${node.id}".`);
    }
    nodeById.set(node.id, node);
  }

  const prereqEdgeKeys = new Set<string>();
  const interactionEdgeKeys = new Set<string>();
  const adjacency = new Map<string, string[]>();

  for (const edge of graph.edges) {
    const src = nodeById.get(edge.source);
    const tgt = nodeById.get(edge.target);

    if (!isPrerequisiteEdge(edge)) {
      if (edge.source === edge.target) {
        errors.push(`Interaction edge "${edge.id}" cannot connect "${edge.source}" to itself.`);
      }
      if (!src) {
        errors.push(`Interaction edge "${edge.id}" references missing node "${edge.source}".`);
      }
      if (!tgt) {
        errors.push(`Interaction edge "${edge.id}" references missing node "${edge.target}".`);
      }
      const pairKey = [edge.source, edge.target].sort().join("<->");
      if (interactionEdgeKeys.has(pairKey)) {
        errors.push(`Duplicate interaction edge between "${edge.source}" and "${edge.target}".`);
      }
      interactionEdgeKeys.add(pairKey);
      continue;
    }

    const key = `${edge.source}->${edge.target}`;
    if (prereqEdgeKeys.has(key)) {
      errors.push(`Duplicate edge "${key}".`);
    }
    prereqEdgeKeys.add(key);

    if (!src) {
      errors.push(`Edge "${edge.id}" references missing source "${edge.source}".`);
    } else if (src.lifecycle === "ghost") {
      errors.push(`Edge "${edge.id}" connects from unreviewed ghost node "${edge.source}".`);
    }
    if (!tgt) {
      errors.push(`Edge "${edge.id}" references missing target "${edge.target}".`);
    } else if (tgt.lifecycle === "ghost") {
      errors.push(`Edge "${edge.id}" connects to unreviewed ghost node "${edge.target}".`);
    }

    if (src && tgt && src.lifecycle !== "ghost" && tgt.lifecycle !== "ghost") {
      const list = adjacency.get(edge.source) ?? [];
      list.push(edge.target);
      adjacency.set(edge.source, list);
    }
  }

  const color = new Map<string, 0 | 1 | 2>();
  const parent = new Map<string, string | null>();
  let cycleNodeIds: string[] | undefined;

  function dfs(u: string): boolean {
    color.set(u, 1);
    for (const v of adjacency.get(u) ?? []) {
      const state = color.get(v) ?? 0;
      if (state === 1) {
        const cycle: string[] = [v];
        let cur: string | null = u;
        while (cur && cur !== v) {
          cycle.push(cur);
          cur = parent.get(cur) ?? null;
        }
        cycle.push(v);
        cycle.reverse();
        cycleNodeIds = cycle;
        return true;
      }
      if (state === 0) {
        parent.set(v, u);
        if (dfs(v)) return true;
      }
    }
    color.set(u, 2);
    return false;
  }

  for (const [id, node] of nodeById.entries()) {
    if (node.lifecycle === "ghost") continue;
    if ((color.get(id) ?? 0) === 0) {
      parent.set(id, null);
      if (dfs(id)) {
        errors.push(`Cycle detected: ${cycleNodeIds!.join(" -> ")}`);
        break;
      }
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    cycleNodeIds,
  };
}

/**
 * Returns non-ghost nodes in deterministic topological build order (prerequisites first).
 */
export function topologicalSort(graph: RoadmapGraph): RoadmapNode[] {
  const activeMap = getActiveStructuralNodes(graph);
  const inDegree = new Map<string, number>();
  const adjacency = new Map<string, string[]>();

  for (const id of activeMap.keys()) {
    inDegree.set(id, 0);
    adjacency.set(id, []);
  }

  for (const edge of graph.edges) {
    if (!isPrerequisiteEdge(edge)) continue;
    if (!activeMap.has(edge.source) || !activeMap.has(edge.target)) continue;
    adjacency.get(edge.source)!.push(edge.target);
    inDegree.set(edge.target, (inDegree.get(edge.target) ?? 0) + 1);
  }

  const queue: string[] = [];
  for (const [id, deg] of inDegree.entries()) {
    if (deg === 0) queue.push(id);
  }
  queue.sort();

  const ordered: RoadmapNode[] = [];
  while (queue.length > 0) {
    const currentId = queue.shift()!;
    ordered.push(activeMap.get(currentId)!);
    const neighbors = [...(adjacency.get(currentId) ?? [])].sort();
    for (const nextId of neighbors) {
      const nextDeg = (inDegree.get(nextId) ?? 0) - 1;
      inDegree.set(nextId, nextDeg);
      if (nextDeg === 0) {
        queue.push(nextId);
        queue.sort();
      }
    }
  }

  if (ordered.length !== activeMap.size) {
    throw new Error("Cannot topologically sort graph: cycle detected.");
  }

  return ordered;
}

/**
 * Computes direct and transitive upstream prerequisites and downstream dependents.
 */
export function getDependencyImpact(
  graph: RoadmapGraph,
  nodeId: string
): DependencyImpact {
  const activeMap = getActiveStructuralNodes(graph);
  if (!activeMap.has(nodeId)) {
    return {
      directUpstream: [],
      allUpstream: [],
      directDownstream: [],
      allDownstream: [],
    };
  }

  const validEdges: RoadmapEdge[] = graph.edges.filter(
    (e) =>
      isPrerequisiteEdge(e) &&
      activeMap.has(e.source) &&
      activeMap.has(e.target)
  );

  const directUpstream = validEdges
    .filter((e) => e.target === nodeId)
    .map((e) => e.source);
  const directDownstream = validEdges
    .filter((e) => e.source === nodeId)
    .map((e) => e.target);

  const allUpstream = new Set<string>();
  const upQueue = [...directUpstream];
  while (upQueue.length > 0) {
    const cur = upQueue.shift()!;
    if (allUpstream.has(cur)) continue;
    allUpstream.add(cur);
    for (const e of validEdges) {
      if (e.target === cur && !allUpstream.has(e.source)) {
        upQueue.push(e.source);
      }
    }
  }

  const allDownstream = new Set<string>();
  const downQueue = [...directDownstream];
  while (downQueue.length > 0) {
    const cur = downQueue.shift()!;
    if (allDownstream.has(cur)) continue;
    allDownstream.add(cur);
    for (const e of validEdges) {
      if (e.source === cur && !allDownstream.has(e.target)) {
        downQueue.push(e.target);
      }
    }
  }

  return {
    directUpstream,
    allUpstream: [...allUpstream],
    directDownstream,
    allDownstream: [...allDownstream],
  };
}

/**
 * Detects when a graph with >= 4 committed/archived nodes (or >= 3 checkpoints)
 * degenerated into a single-file 1D conga line with zero parallel branches or convergence.
 */
export function checkGraphLinearityWarning(graph: RoadmapGraph): string | null {
  const activeMap = getActiveStructuralNodes(graph);
  if (activeMap.size < 4) return null;

  const inCount = new Map<string, number>();
  const outCount = new Map<string, number>();
  for (const id of activeMap.keys()) {
    inCount.set(id, 0);
    outCount.set(id, 0);
  }

  let prereqEdgeCount = 0;
  for (const edge of graph.edges) {
    if (!isPrerequisiteEdge(edge)) continue;
    if (!activeMap.has(edge.source) || !activeMap.has(edge.target)) continue;
    prereqEdgeCount++;
    outCount.set(edge.source, (outCount.get(edge.source) ?? 0) + 1);
    inCount.set(edge.target, (inCount.get(edge.target) ?? 0) + 1);
  }

  if (prereqEdgeCount < 3) return null;

  const hasAnyBranchOrConvergence =
    [...inCount.values()].some((c) => c > 1) ||
    [...outCount.values()].some((c) => c > 1);
  const rootCount = [...inCount.values()].filter((c) => c === 0).length;

  if (!hasAnyBranchOrConvergence && rootCount === 1) {
    return "Single-file linear chain detected: split independent systems into parallel branches converging onto a Final Goal card instead of chaining by calendar order.";
  }

  return null;
}

export function findAffectedCheckpoints(
  graph: RoadmapGraph,
  changedNodeId: string
): RoadmapNode[] {
  const { allDownstream } = getDependencyImpact(graph, changedNodeId);
  const downstreamSet = new Set(allDownstream);

  return graph.nodes.filter(
    (n) =>
      n.nodeType === "checkpoint" &&
      (downstreamSet.has(n.id) ||
        Boolean(n.checkpointMeta?.clusterNodeIds.includes(changedNodeId)))
  );
}

/**
 * Computes the MVP subgraph, blockers, ready-to-build tasks, spotlight lists,
 * unapproved creative assumptions, unresolved cross-branch interactions, and linearity check.
 */
export function getMvpAnalysis(graph: RoadmapGraph): MvpAnalysis {
  const activeMap = getActiveStructuralNodes(graph);
  const required = new Set<string>();

  for (const node of activeMap.values()) {
    if (node.stage === "mvp" || node.nodeType === "goal") {
      required.add(node.id);
      const impact = getDependencyImpact(graph, node.id);
      for (const upId of impact.allUpstream) {
        required.add(upId);
      }
    }
  }

  const hardBlockerIds: string[] = [];
  const yellowAttentionIds: string[] = [];
  const readyToBuildIds: string[] = [];
  const activelyBuildingIds: string[] = [];
  const awaitingUserTestIds: string[] = [];
  const unapprovedCreativeNodeIds: string[] = [];

  const policy = graph.approvalPolicy ?? "balanced";
  for (const node of graph.nodes) {
    if (getBlockingCreativeAssumptions(node, policy).length > 0) {
      unapprovedCreativeNodeIds.push(node.id);
    }
  }

  const unresolvedInteractionEdgeIds = graph.edges
    .filter((e) => !isPrerequisiteEdge(e) && !e.resolved)
    .map((e) => e.id);

  for (const id of required) {
    const node = activeMap.get(id)!;
    if (node.lifecycle === "archived") continue;
    if (node.status === "red") {
      hardBlockerIds.push(id);
    } else if (node.status === "yellow") {
      yellowAttentionIds.push(id);
    }
  }

  const unapprovedSet = new Set(unapprovedCreativeNodeIds);

  for (const node of activeMap.values()) {
    if (node.buildState === "building") {
      activelyBuildingIds.push(node.id);
    } else if (
      node.buildState === "ready_for_test" ||
      node.buildState === "needs_retest"
    ) {
      awaitingUserTestIds.push(node.id);
    }

    if (node.lifecycle !== "committed" || node.status !== "green") continue;
    if (node.nodeType === "checkpoint" && node.checkpointMeta?.userVerified) {
      continue;
    }
    if (node.nodeType === "goal") continue;
    if (node.buildState === "built") continue;
    if (unapprovedSet.has(node.id)) continue;

    const { directUpstream } = getDependencyImpact(graph, node.id);
    const prereqsSatisfied = directUpstream.every((upId) => {
      const up = activeMap.get(upId);
      return (
        up !== undefined &&
        (up.lifecycle === "archived" || up.status === "green")
      );
    });
    if (prereqsSatisfied) {
      readyToBuildIds.push(node.id);
    }
  }

  return {
    requiredNodeIds: [...required],
    hardBlockerIds,
    yellowAttentionIds,
    readyToBuildIds,
    activelyBuildingIds,
    awaitingUserTestIds,
    unapprovedCreativeNodeIds,
    unresolvedInteractionEdgeIds,
    linearityWarning: checkGraphLinearityWarning(graph),
  };
}

export function proposeYellowResolution(
  node: RoadmapNode,
  summary: string,
  rationale: string
): RoadmapNode {
  if (node.status !== "yellow") {
    throw new Error(
      `Cannot attach a Yellow-flag resolution to node "${node.id}" with status "${node.status}".`
    );
  }
  const suggestion: SuggestedResolution = {
    summary,
    rationale,
    suggestedAt: new Date().toISOString(),
  };
  return {
    ...node,
    status: "yellow",
    suggestedResolution: suggestion,
    updatedAt: new Date().toISOString(),
  };
}

export function resolveYellowSuggestion(
  node: RoadmapNode,
  approved: boolean
): RoadmapNode {
  if (!node.suggestedResolution) {
    throw new Error(`Node "${node.id}" has no pending suggestedResolution.`);
  }
  if (approved) {
    return {
      ...node,
      status: "green",
      blockerReason: null,
      suggestedResolution: null,
      updatedAt: new Date().toISOString(),
    };
  }
  return {
    ...node,
    status: "yellow",
    suggestedResolution: null,
    updatedAt: new Date().toISOString(),
  };
}

export function buildHandoffPacket(
  graph: RoadmapGraph,
  nodeId: string
): HandoffPacket {
  const node = graph.nodes.find((n) => n.id === nodeId);
  if (!node) {
    throw new Error(`Node "${nodeId}" not found.`);
  }
  if (node.lifecycle === "ghost") {
    throw new Error(
      `Cannot generate a build handoff packet for unreviewed ghost node "${nodeId}".`
    );
  }
  if (node.status === "red") {
    throw new Error(
      `Cannot generate a build handoff packet for Red hard-stop node "${nodeId}".`
    );
  }

  const { directUpstream, allDownstream } = getDependencyImpact(graph, nodeId);

  const archivedCheckpointByMember = new Map<string, RoadmapNode>();
  for (const candidate of graph.nodes) {
    if (
      candidate.nodeType === "checkpoint" &&
      candidate.checkpointMeta?.userVerified &&
      candidate.checkpointMeta.milestoneSummary
    ) {
      for (const memberId of candidate.checkpointMeta.clusterNodeIds) {
        archivedCheckpointByMember.set(memberId, candidate);
      }
    }
  }

  const seenContextIds = new Set<string>();
  const upstreamContext: HandoffPacket["upstreamContext"] = [];

  for (const upId of directUpstream) {
    const parentCheckpoint = archivedCheckpointByMember.get(upId);
    if (parentCheckpoint && parentCheckpoint.checkpointMeta?.milestoneSummary) {
      if (!seenContextIds.has(parentCheckpoint.id)) {
        seenContextIds.add(parentCheckpoint.id);
        upstreamContext.push({
          id: parentCheckpoint.id,
          title: parentCheckpoint.title,
          summary: parentCheckpoint.checkpointMeta.milestoneSummary,
          fromArchivedMilestone: true,
        });
      }
    } else {
      const upNode = graph.nodes.find((n) => n.id === upId);
      if (upNode && !seenContextIds.has(upNode.id)) {
        seenContextIds.add(upNode.id);
        upstreamContext.push({
          id: upNode.id,
          title: upNode.title,
          summary: upNode.plainSummary,
          fromArchivedMilestone: upNode.lifecycle === "archived",
        });
      }
    }
  }

  const targetCheckpoint = graph.nodes.find(
    (n) =>
      n.nodeType === "checkpoint" &&
      (n.checkpointMeta?.clusterNodeIds.includes(nodeId) ||
        allDownstream.includes(n.id))
  );

  const selectedOption =
    node.proposedOptions.find((o) => o.id === node.selectedOptionId) ?? null;

  const mode: HandoffMode =
    node.nodeType === "patch" ||
    node.buildState === "built" ||
    node.buildState === "needs_retest"
      ? "modify_existing"
      : "build_new";

  const targetFilesSet = new Set<string>(node.technicalSpec?.files ?? []);
  if (node.nodeType === "patch" && node.symptomReport?.culpritNodeId) {
    const culprit = graph.nodes.find(
      (n) => n.id === node.symptomReport!.culpritNodeId
    );
    for (const f of culprit?.technicalSpec?.files ?? []) {
      targetFilesSet.add(f);
    }
  }

  const downstreamCheckpointsToReverify = findAffectedCheckpoints(
    graph,
    node.nodeType === "patch" && node.symptomReport?.culpritNodeId
      ? node.symptomReport.culpritNodeId
      : node.id
  ).map((cp) => cp.id);

  const policy = graph.approvalPolicy ?? "balanced";
  const approvedCreativeRules = (node.creativeAssumptions ?? [])
    .filter((a) => a.approved || !isBlockingCreativeAssumption(a, policy))
    .map((a) => ({
      summary: a.summary,
      approvedChoice: a.proposedDefault,
    }));

  return {
    mode,
    nodeId: node.id,
    nodeType: node.nodeType,
    title: node.title,
    stage: node.stage,
    plainSummary: node.plainSummary,
    selectedOption,
    upstreamContext,
    technicalSpec: node.technicalSpec,
    targetFiles: [...targetFilesSet],
    symptomReport: node.symptomReport ?? null,
    targetCheckpointId: targetCheckpoint?.id ?? null,
    downstreamCheckpointsToReverify,
    platformConstraints: graph.platformConstraints ?? null,
    approvedCreativeRules,
  };
}
