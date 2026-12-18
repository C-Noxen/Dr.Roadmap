/**
 * Workspace-local persistence layer (.dr-roadmap/) with Windows-safe atomic writes,
 * layered Markdown node rendering, Ghost-node clear safety gates, Bug/Patch ripple,
 * live non-destructive Obsidian mirroring, and Git checkpoint restore points.
 * Zero MCP or Antigravity imports.
 */

import { randomUUID } from "node:crypto";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import {
  buildHandoffPacket,
  canAddEdge,
  canAddInteractionEdge,
  findAffectedCheckpoints,
  getBlockingCreativeAssumptions,
  getDependencyImpact,
  isPrerequisiteEdge,
  proposeYellowResolution,
  resolveYellowSuggestion,
  topologicalSort,
  validateDag,
} from "./dag.js";
import {
  assertIsolatedProjectRoot,
  readFieldNoteImageAsDataUrl,
  resolveFieldNoteImageAbsPath,
  saveFieldNoteImage,
} from "./fieldNotes.js";
import {
  CheckpointRollbackResult,
  createCheckpointSnapshot,
  rollbackWorkspaceToCheckpoint,
} from "./gitSnapshots.js";
import {
  BrainstormDraftResult,
  BrainstormDraftSection,
  ObsidianScanResult,
  scanWorkspaceObsidianNotes,
  syncObsidianMirror,
  writeObsidianBrainstormDraft,
} from "./obsidianMirror.js";
import {
  ApprovalPolicy,
  BuildState,
  CheckpointMeta,
  createEmptyGraph,
  CreativeAssumption,
  CreativeAssumptionImpact,
  EnforcementMode,
  FieldNote,
  FieldNoteStatus,
  FlagStatus,
  HandoffPacket,
  NodePosition,
  NodeType,
  normalizeGraphSchema,
  ParkedIdea,
  PhaseMode,
  PlatformConstraints,
  ProposedOption,
  RoadmapEdge,
  RoadmapGraph,
  RoadmapNode,
  RoadmapStage,
  TechnicalSpec,
  VerificationMethod,
  VerificationReceipt,
} from "./schema.js";

export interface ClearNodeResult {
  cleared: boolean;
  action?: "deleted_ghost" | "deleted_committed" | "parked";
  requiresConfirmation?: boolean;
  affectedDownstreamIds?: string[];
  message: string;
}

export interface MilestoneBuildPlan {
  checkpointId: string;
  checkpointTitle: string;
  orderedNodeIds: string[];
  packets: HandoffPacket[];
  activeBuildingNodeId: string | null;
}

function sanitizeFileSegment(id: string): string {
  return id.replace(/[^a-zA-Z0-9._-]/g, "_");
}

async function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function atomicWriteFile(filePath: string, content: string): Promise<void> {
  const dir = path.dirname(filePath);
  await fs.mkdir(dir, { recursive: true });
  const tmpPath = path.join(
    dir,
    `.${path.basename(filePath)}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`
  );
  await fs.writeFile(tmpPath, content, "utf8");

  const maxAttempts = 4;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      await fs.rename(tmpPath, filePath);
      return;
    } catch (err: unknown) {
      const code = (err as NodeJS.ErrnoException)?.code;
      const retryable = code === "EPERM" || code === "EBUSY" || code === "EACCES";
      if (!retryable || attempt === maxAttempts) {
        await fs.rm(tmpPath, { force: true }).catch(() => undefined);
        throw err;
      }
      await sleep(25 * attempt);
    }
  }
}

const CREATIVE_ASSUMPTION_BLOCKER_TAG =
  "[Proposed Default — Approve or Tweak]";

function enforceCreativeAssumptionGuard(
  node: RoadmapNode,
  policy: ApprovalPolicy = "balanced"
): void {
  const blockingCount = getBlockingCreativeAssumptions(node, policy).length;
  if (blockingCount > 0 && node.status === "green") {
    node.status = "yellow";
    if (
      !node.blockerReason ||
      node.blockerReason.includes(CREATIVE_ASSUMPTION_BLOCKER_TAG)
    ) {
      node.blockerReason = `Awaiting user sign-off on ${blockingCount} ${CREATIVE_ASSUMPTION_BLOCKER_TAG} creative assumption(s) to prevent silent AI creative liberties.`;
    }
  } else if (
    blockingCount === 0 &&
    node.status === "yellow" &&
    !node.blockingQuestion &&
    !node.pendingEdit &&
    !node.suggestedResolution &&
    (node.proposedOptions.length === 0 || node.selectedOptionId !== null) &&
    node.blockerReason !== null &&
    node.blockerReason.includes(CREATIVE_ASSUMPTION_BLOCKER_TAG)
  ) {
    node.status = "green";
    node.blockerReason = null;
  }
}

export function renderNodeMarkdown(
  graph: RoadmapGraph,
  node: RoadmapNode
): string {
  const impact = getDependencyImpact(graph, node.id);
  const lines: string[] = [
    `# ${node.title} (\`${node.id}\`)`,
    "",
    `- **Type:** ${node.nodeType}`,
    ...(node.systemGroup ? [`- **System Branch / Pillar:** ${node.systemGroup}`] : []),
    `- **Lifecycle:** ${node.lifecycle}`,
    `- **Status Flag:** ${node.status.toUpperCase()}`,
    `- **Build State:** ${node.buildState}`,
    `- **Stage:** ${node.stage.toUpperCase()}`,
    `- **Queued for AI Review:** ${node.queuedForReview ? "Yes" : "No"}`,
    "",
    "## Layer 1 — Plain English Goal",
    node.plainSummary || "_No summary yet._",
    "",
  ];

  const interactionEdges = graph.edges.filter(
    (e) =>
      !isPrerequisiteEdge(e) &&
      (e.source === node.id || e.target === node.id)
  );
  if (interactionEdges.length > 0) {
    lines.push("## Cross-Branch Interactions");
    for (const edge of interactionEdges) {
      const peerId = edge.source === node.id ? edge.target : edge.source;
      lines.push(
        `- **<--⚡--> \`${peerId}\`** (${edge.resolved ? "RESOLVED" : "OPEN"}): ${edge.interactionQuestion ?? ""}${edge.resolutionSummary ? ` — *Resolution:* ${edge.resolutionSummary}` : ""}`
      );
    }
    lines.push("");
  }

  if ((node.creativeAssumptions ?? []).length > 0) {
    lines.push("## Creative Assumptions ([Proposed Default — Approve or Tweak])");
    for (const item of node.creativeAssumptions ?? []) {
      const tierTag = (item.impact ?? "core") === "minor_reversible" ? "MINOR" : "CORE";
      lines.push(
        `- [${item.approved ? "x" : " "}] **[${tierTag}] ${item.summary}** (\`${item.id}\`) — \`[Proposed Default — Approve or Tweak]\`: ${item.proposedDefault} ${item.approved ? "*(Approved)*" : "*(Pending User Sign-Off)*"}`
      );
    }
    lines.push("");
  }

  if (node.symptomReport) {
    lines.push("## Symptom / Bug Report");
    lines.push(`- **Observed Behavior:** ${node.symptomReport.observedBehavior}`);
    lines.push(`- **Culprit Node:** \`${node.symptomReport.culpritNodeId}\``);
    if (node.symptomReport.rootCauseSummary) {
      lines.push(`- **Root Cause:** ${node.symptomReport.rootCauseSummary}`);
    }
    if (node.symptomReport.crashOrLogSnippet) {
      lines.push(
        "- **Crash / Log Snippet:**",
        "```text",
        node.symptomReport.crashOrLogSnippet,
        "```"
      );
    }
    lines.push("");
  }

  if (node.blockerReason || node.blockingQuestion) {
    lines.push("## Stakes & Blockers");
    if (node.blockerReason) {
      lines.push(`- **Why Flagged:** ${node.blockerReason}`);
    }
    if (node.blockingQuestion) {
      lines.push(`- **Open Question:** ${node.blockingQuestion}`);
    }
    lines.push("");
  }

  if (impact.directUpstream.length > 0 || impact.directDownstream.length > 0) {
    lines.push("## Dependencies");
    lines.push(
      `- **Upstream Prerequisites:** ${
        impact.directUpstream.length > 0
          ? impact.directUpstream.map((id) => `\`${id}\``).join(", ")
          : "None"
      }`
    );
    lines.push(
      `- **Downstream Dependents:** ${
        impact.directDownstream.length > 0
          ? impact.directDownstream.map((id) => `\`${id}\``).join(", ")
          : "None"
      }`
    );
    lines.push("");
  }

  if (node.suggestedResolution) {
    lines.push("## Pending Yellow-Flag Suggested Resolution (Awaiting User Approval)");
    lines.push(`- **Proposed Resolution:** ${node.suggestedResolution.summary}`);
    lines.push(`- **Rationale:** ${node.suggestedResolution.rationale}`);
    lines.push("");
  }

  if (node.proposedOptions.length > 0) {
    lines.push("## Proposed Options");
    for (const opt of node.proposedOptions) {
      const chosen = opt.id === node.selectedOptionId ? " *(SELECTED)*" : "";
      lines.push(`### ${opt.title} (\`${opt.id}\`)${chosen}`);
      lines.push(opt.summary);
      if (opt.pros.length > 0) {
        lines.push(`- **Pros:** ${opt.pros.join("; ")}`);
      }
      if (opt.cons.length > 0) {
        lines.push(`- **Cons:** ${opt.cons.join("; ")}`);
      }
      if (opt.compromises.length > 0) {
        lines.push(`- **Compromises:** ${opt.compromises.join("; ")}`);
      }
      lines.push("");
    }
  }

  if (node.pendingEdit) {
    lines.push("## Pending Layer 1 Edit (Awaiting AI Practicality Review)");
    lines.push(node.pendingEdit.plainSummary);
    lines.push("");
  }

  if (node.technicalSpec) {
    lines.push("## Layer 2 — Technical Specification");
    lines.push(`- **Architecture:** ${node.technicalSpec.architecture}`);
    lines.push(`- **Interfaces:** ${node.technicalSpec.interfaces}`);
    lines.push(
      `- **Target Files:** ${
        node.technicalSpec.files.length > 0
          ? node.technicalSpec.files.map((f) => `\`${f}\``).join(", ")
          : "TBD"
      }`
    );
    if (
      node.technicalSpec.fileOwnership &&
      Object.keys(node.technicalSpec.fileOwnership).length > 0
    ) {
      const symbolSummary = Object.entries(node.technicalSpec.fileOwnership)
        .map(([f, syms]) => `\`${f}\` (${syms.join(", ")})`)
        .join("; ");
      lines.push(`- **Owned Symbols / Scope:** ${symbolSummary}`);
    }
    if (node.technicalSpec.sanityCheck) {
      lines.push(`- **Sanity Check:** ${node.technicalSpec.sanityCheck}`);
    }
    lines.push("");
  }

  if (node.checkpointMeta) {
    lines.push("## Checkpoint Metadata");
    lines.push(
      `- **Cluster Nodes:** ${node.checkpointMeta.clusterNodeIds
        .map((id) => `\`${id}\``)
        .join(", ")}`
    );
    lines.push(`- **Acceptance Criteria:** ${node.checkpointMeta.acceptanceCriteria}`);
    lines.push(`- **User Verified:** ${node.checkpointMeta.userVerified}`);
    lines.push(`- **Collapsed:** ${node.checkpointMeta.collapsed}`);
    if (node.checkpointMeta.gitTagName) {
      lines.push(
        `- **Git Restore Point:** \`${node.checkpointMeta.gitTagName}\` (${node.checkpointMeta.gitCommitHash ?? ""})`
      );
    }
    if (node.checkpointMeta.verificationReceipt) {
      lines.push(
        `- **Verification Receipt:** [${node.checkpointMeta.verificationReceipt.method}] ${node.checkpointMeta.verificationReceipt.commandOrNote} (${node.checkpointMeta.verificationReceipt.recordedAt})`
      );
    }
    if (node.checkpointMeta.milestoneSummary) {
      lines.push(`- **Milestone Summary:** ${node.checkpointMeta.milestoneSummary}`);
    }
    lines.push("");
  }

  return lines.join("\n");
}

function applyDownstreamRetestRipple(
  graph: RoadmapGraph,
  changedNodeId: string,
  reasonLabel: string
): string[] {
  const affectedCheckpoints = findAffectedCheckpoints(graph, changedNodeId);
  const flaggedIds: string[] = [];
  const now = new Date().toISOString();

  for (const cp of affectedCheckpoints) {
    if (cp.checkpointMeta?.userVerified || cp.buildState === "built") {
      cp.buildState = "needs_retest";
      cp.status = "yellow";
      cp.blockerReason = reasonLabel;
      if (cp.checkpointMeta) {
        cp.checkpointMeta.userVerified = false;
      }
      cp.updatedAt = now;
      flaggedIds.push(cp.id);
    }
  }
  return flaggedIds;
}

export class RoadmapStore {
  readonly workspaceRoot: string;
  readonly roadmapDir: string;
  readonly graphFilePath: string;
  readonly nodesDir: string;
  readonly archiveDir: string;
  readonly fieldNotesDir: string;

  constructor(workspaceRoot: string) {
    this.workspaceRoot = assertIsolatedProjectRoot(workspaceRoot);
    this.roadmapDir = path.join(this.workspaceRoot, ".dr-roadmap");
    this.graphFilePath = path.join(this.roadmapDir, "graph.json");
    this.nodesDir = path.join(this.roadmapDir, "nodes");
    this.archiveDir = path.join(this.roadmapDir, "archive");
    this.fieldNotesDir = path.join(this.roadmapDir, "field-notes");
  }

  async exists(): Promise<boolean> {
    try {
      await fs.access(this.graphFilePath);
      return true;
    } catch {
      return false;
    }
  }

  async scanObsidian(): Promise<ObsidianScanResult> {
    let preferred: string | null = null;
    if (await this.exists()) {
      const g = await this.load();
      preferred = g.obsidianVaultRelPath ?? null;
    }
    return scanWorkspaceObsidianNotes(this.workspaceRoot, preferred);
  }

  async loadOrCreate(
    projectName?: string,
    projectGoal?: string
  ): Promise<RoadmapGraph> {
    if (!(await this.exists())) {
      const scan = await scanWorkspaceObsidianNotes(this.workspaceRoot);
      const initial = createEmptyGraph(
        projectName?.trim() || path.basename(this.workspaceRoot),
        projectGoal?.trim() || ""
      );
      initial.obsidianVaultRelPath = scan.recommendedVaultRelPath;
      await this.save(initial);
      return initial;
    }

    const existing = await this.load();
    let dirty = false;
    if (projectName?.trim() && projectName.trim() !== existing.projectName) {
      existing.projectName = projectName.trim();
      dirty = true;
    }
    if (projectGoal?.trim() && projectGoal.trim() !== existing.projectGoal) {
      existing.projectGoal = projectGoal.trim();
      dirty = true;
    }
    return dirty ? this.save(existing) : existing;
  }

  async load(): Promise<RoadmapGraph> {
    const raw = await fs.readFile(this.graphFilePath, "utf8");
    const parsed = JSON.parse(raw) as RoadmapGraph;
    if (parsed.schemaVersion !== 1 || !Array.isArray(parsed.nodes)) {
      throw new Error(`Invalid or unsupported graph schema in ${this.graphFilePath}`);
    }
    const normalized = normalizeGraphSchema(parsed);
    const check = validateDag(normalized);
    if (!check.valid) {
      throw new Error(
        `Corrupted DAG in ${this.graphFilePath}: ${check.errors.join("; ")}`
      );
    }
    return normalized;
  }

  async save(graph: RoadmapGraph): Promise<RoadmapGraph> {
    const normalized = normalizeGraphSchema(graph);
    const check = validateDag(normalized);
    if (!check.valid) {
      throw new Error(`Refusing to persist invalid DAG: ${check.errors.join("; ")}`);
    }

    const stamped: RoadmapGraph = {
      ...normalized,
      updatedAt: new Date().toISOString(),
    };

    await fs.mkdir(this.nodesDir, { recursive: true });
    await atomicWriteFile(this.graphFilePath, JSON.stringify(stamped, null, 2) + "\n");

    for (const node of stamped.nodes) {
      if (node.lifecycle !== "archived") {
        const mdPath = path.join(
          this.nodesDir,
          `${sanitizeFileSegment(node.id)}.md`
        );
        await atomicWriteFile(mdPath, renderNodeMarkdown(stamped, node));
      }
    }

    // Keep live non-destructive Obsidian mirror synced on every graph save
    await syncObsidianMirror(this.workspaceRoot, stamped);

    return stamped;
  }

  async savePlatformConstraints(input: {
    targetPlatform: string;
    verifiedFacts: string[];
    hardLimits: string[];
    citations: string[];
    obsidianVaultRelPath?: string | null;
  }): Promise<{ graph: RoadmapGraph; constraints: PlatformConstraints }> {
    const graph = await this.loadOrCreate();
    const constraints: PlatformConstraints = {
      targetPlatform: input.targetPlatform.trim(),
      verifiedFacts: input.verifiedFacts,
      hardLimits: input.hardLimits,
      citations: input.citations,
      updatedAt: new Date().toISOString(),
    };
    graph.platformConstraints = constraints;
    if (input.obsidianVaultRelPath !== undefined) {
      graph.obsidianVaultRelPath = input.obsidianVaultRelPath;
    }
    const saved = await this.save(graph);
    return { graph: saved, constraints };
  }

  async setObsidianVault(
    obsidianVaultRelPath: string | null
  ): Promise<RoadmapGraph> {
    const graph = await this.loadOrCreate();
    graph.obsidianVaultRelPath = obsidianVaultRelPath;
    return this.save(graph);
  }

  /**
   * Decision 11: Human-only UI toggle between `"strict_gate"` (hard PreToolUse edit gate)
   * and `"quick_edit"` (ad-hoc quick edits allowed).
   */
  async setEnforcementMode(mode: EnforcementMode): Promise<RoadmapGraph> {
    const graph = await this.loadOrCreate();
    graph.enforcementMode = mode;
    return this.save(graph);
  }

  /**
   * Decision 12: Explicit switch between `"planning"` and `"build_maintenance"` phase modes.
   */
  async setPhaseMode(mode: PhaseMode): Promise<RoadmapGraph> {
    const graph = await this.loadOrCreate();
    graph.phaseMode = mode;
    return this.save(graph);
  }

  /**
   * Decision 14: Human-only 3-stop Strictness Dial (`"hands_on"` | `"balanced"` | `"fast_prototype"`).
   */
  async setApprovalPolicy(policy: ApprovalPolicy): Promise<RoadmapGraph> {
    const graph = await this.loadOrCreate();
    graph.approvalPolicy = policy;
    const now = new Date().toISOString();
    for (const node of graph.nodes) {
      if (node.lifecycle === "committed") {
        const prevStatus = node.status;
        enforceCreativeAssumptionGuard(node, policy);
        if (node.status !== prevStatus) {
          node.updatedAt = now;
        }
      }
    }
    return this.save(graph);
  }

  async submitGhostConcept(input: {
    id?: string;
    title: string;
    plainSummary: string;
    position?: NodePosition;
    queuedForReview?: boolean;
  }): Promise<{ graph: RoadmapGraph; node: RoadmapNode }> {
    const graph = await this.loadOrCreate();
    const now = new Date().toISOString();
    const id = input.id ?? `ghost-${randomUUID().slice(0, 8)}`;

    if (graph.nodes.some((n) => n.id === id)) {
      throw new Error(`Node with ID "${id}" already exists.`);
    }

    const node: RoadmapNode = {
      id,
      title: input.title.trim(),
      nodeType: "task",
      lifecycle: "ghost",
      status: "red",
      stage: "mvp",
      buildState: "not_built",
      plainSummary: input.plainSummary.trim(),
      blockerReason: "Unreviewed concept — awaiting AI practicality & compatibility check.",
      blockingQuestion: null,
      selectedOptionId: null,
      suggestedResolution: null,
      proposedOptions: [],
      pendingEdit: null,
      queuedForReview: input.queuedForReview ?? true,
      technicalSpec: null,
      checkpointMeta: null,
      symptomReport: null,
      createdAt: now,
      updatedAt: now,
    };

    graph.nodes.push(node);
    if (input.position) {
      graph.positions[id] = input.position;
    }

    const saved = await this.save(graph);
    return { graph: saved, node };
  }

  async upsertCommittedNode(input: {
    id: string;
    title: string;
    nodeType?: NodeType;
    status: FlagStatus;
    stage: RoadmapStage;
    buildState?: BuildState;
    plainSummary: string;
    blockerReason?: string | null;
    blockingQuestion?: string | null;
    proposedOptions?: ProposedOption[];
    selectedOptionId?: string | null;
    technicalSpec?: TechnicalSpec | null;
    checkpointMeta?: CheckpointMeta | null;
    systemGroup?: string | null;
    creativeAssumptions?: CreativeAssumption[];
    position?: NodePosition;
    upstreamIds?: string[];
  }): Promise<{ graph: RoadmapGraph; node: RoadmapNode }> {
    const graph = await this.loadOrCreate();
    const now = new Date().toISOString();
    const existingIdx = graph.nodes.findIndex((n) => n.id === input.id);

    let node: RoadmapNode;
    if (existingIdx >= 0) {
      const prev = graph.nodes[existingIdx];
      node = {
        ...prev,
        title: input.title,
        nodeType: input.nodeType ?? prev.nodeType,
        lifecycle: "committed",
        status: input.status,
        stage: input.stage,
        buildState: input.buildState ?? prev.buildState ?? "not_built",
        plainSummary: input.plainSummary,
        blockerReason:
          input.blockerReason !== undefined ? input.blockerReason : prev.blockerReason,
        blockingQuestion:
          input.blockingQuestion !== undefined
            ? input.blockingQuestion
            : prev.blockingQuestion,
        proposedOptions: input.proposedOptions ?? prev.proposedOptions,
        selectedOptionId:
          input.selectedOptionId !== undefined
            ? input.selectedOptionId
            : prev.selectedOptionId,
        technicalSpec:
          input.technicalSpec !== undefined ? input.technicalSpec : prev.technicalSpec,
        checkpointMeta:
          input.checkpointMeta !== undefined
            ? input.checkpointMeta
            : prev.checkpointMeta,
        systemGroup:
          input.systemGroup !== undefined ? input.systemGroup : prev.systemGroup ?? null,
        creativeAssumptions:
          input.creativeAssumptions !== undefined
            ? input.creativeAssumptions
            : prev.creativeAssumptions ?? [],
        pendingEdit: null,
        queuedForReview: false,
        updatedAt: now,
      };
      enforceCreativeAssumptionGuard(node, graph.approvalPolicy ?? "balanced");
      graph.nodes[existingIdx] = node;
    } else {
      node = {
        id: input.id,
        title: input.title,
        nodeType: input.nodeType ?? "task",
        lifecycle: "committed",
        status: input.status,
        stage: input.stage,
        buildState: input.buildState ?? "not_built",
        plainSummary: input.plainSummary,
        blockerReason: input.blockerReason ?? null,
        blockingQuestion: input.blockingQuestion ?? null,
        selectedOptionId: input.selectedOptionId ?? null,
        suggestedResolution: null,
        proposedOptions: input.proposedOptions ?? [],
        pendingEdit: null,
        queuedForReview: false,
        technicalSpec: input.technicalSpec ?? null,
        checkpointMeta: input.checkpointMeta ?? null,
        symptomReport: null,
        systemGroup: input.systemGroup ?? null,
        creativeAssumptions: input.creativeAssumptions ?? [],
        createdAt: now,
        updatedAt: now,
      };
      enforceCreativeAssumptionGuard(node, graph.approvalPolicy ?? "balanced");
      graph.nodes.push(node);
    }

    if (input.position) {
      graph.positions[node.id] = input.position;
    }

    for (const upId of input.upstreamIds ?? []) {
      const alreadyExists = graph.edges.some(
        (e) =>
          isPrerequisiteEdge(e) && e.source === upId && e.target === node.id
      );
      if (!alreadyExists) {
        const edgeCheck = canAddEdge(graph, upId, node.id);
        if (!edgeCheck.ok) {
          throw new Error(edgeCheck.reason);
        }
        graph.edges.push({
          id: `e-${upId}-${node.id}`,
          source: upId,
          target: node.id,
          edgeKind: "prerequisite",
        });
      }
    }

    const saved = await this.save(graph);
    return { graph: saved, node };
  }

  /**
   * Attaches a Bug / Patch node branching off `culpritNodeId` from a plain-English symptom report,
   * auto-expands any collapsed parent milestone so the culprit is immediately visible,
   * and triggers downstream Checkpoint `"needs_retest"` spotlight ripple.
   */
  async createBugPatchNode(input: {
    id?: string;
    title: string;
    observedBehavior: string;
    crashOrLogSnippet?: string;
    culpritNodeId: string;
    rootCauseSummary?: string;
    plainSummary: string;
    status?: FlagStatus;
    blockerReason?: string | null;
    proposedOptions?: ProposedOption[];
    technicalSpec?: TechnicalSpec | null;
    position?: NodePosition;
  }): Promise<{
    graph: RoadmapGraph;
    patchNode: RoadmapNode;
    retestCheckpointIds: string[];
  }> {
    const graph = await this.load();
    const culprit = graph.nodes.find((n) => n.id === input.culpritNodeId);
    if (!culprit) {
      throw new Error(`Culprit node "${input.culpritNodeId}" not found.`);
    }
    if (culprit.lifecycle === "ghost") {
      throw new Error(`Cannot attach a bug patch to unreviewed ghost node "${culprit.id}".`);
    }

    const now = new Date().toISOString();
    const patchId = input.id ?? `patch-${randomUUID().slice(0, 8)}`;
    if (graph.nodes.some((n) => n.id === patchId)) {
      throw new Error(`Node ID "${patchId}" already exists.`);
    }

    // Auto-expand any collapsed Checkpoint containing `culpritNodeId` so user sees the culprit & patch
    let nearestCheckpoint: RoadmapNode | undefined;
    for (const cp of graph.nodes) {
      if (
        cp.nodeType === "checkpoint" &&
        cp.checkpointMeta?.clusterNodeIds.includes(culprit.id)
      ) {
        nearestCheckpoint = cp;
        if (cp.checkpointMeta.collapsed) {
          cp.checkpointMeta.collapsed = false;
          cp.updatedAt = now;
        }
      }
    }

    const inheritedFiles =
      input.technicalSpec?.files ??
      (culprit.technicalSpec?.files ? [...culprit.technicalSpec.files] : []);

    const patchNode: RoadmapNode = {
      id: patchId,
      title: input.title.trim(),
      nodeType: "patch",
      lifecycle: "committed",
      status: input.status ?? "green",
      stage: culprit.stage,
      buildState: "not_built",
      plainSummary: input.plainSummary.trim(),
      blockerReason: input.blockerReason ?? null,
      blockingQuestion: null,
      selectedOptionId: null,
      suggestedResolution: null,
      proposedOptions: input.proposedOptions ?? [],
      pendingEdit: null,
      queuedForReview: false,
      technicalSpec: input.technicalSpec ?? {
        architecture: `Targeted patch modifying "${culprit.title}"`,
        interfaces: culprit.technicalSpec?.interfaces ?? "Existing module interfaces",
        files: inheritedFiles,
        sanityCheck: culprit.technicalSpec?.sanityCheck,
      },
      checkpointMeta: null,
      symptomReport: {
        observedBehavior: input.observedBehavior.trim(),
        crashOrLogSnippet: input.crashOrLogSnippet,
        culpritNodeId: culprit.id,
        rootCauseSummary: input.rootCauseSummary,
      },
      createdAt: now,
      updatedAt: now,
    };

    graph.nodes.push(patchNode);
    graph.edges.push({
      id: `e-${culprit.id}-${patchId}`,
      source: culprit.id,
      target: patchId,
    });

    // If culprit belongs to a milestone Checkpoint, fold this patch into that Checkpoint's cluster & wire edge -> CP
    if (nearestCheckpoint && nearestCheckpoint.checkpointMeta) {
      if (!nearestCheckpoint.checkpointMeta.clusterNodeIds.includes(patchId)) {
        nearestCheckpoint.checkpointMeta.clusterNodeIds.push(patchId);
      }
      const edgeCheck = canAddEdge(graph, patchId, nearestCheckpoint.id);
      if (edgeCheck.ok) {
        graph.edges.push({
          id: `e-${patchId}-${nearestCheckpoint.id}`,
          source: patchId,
          target: nearestCheckpoint.id,
        });
      }
    }

    if (input.position) {
      graph.positions[patchId] = input.position;
    } else if (graph.positions[culprit.id]) {
      graph.positions[patchId] = {
        x: graph.positions[culprit.id].x + 120,
        y: graph.positions[culprit.id].y + 150,
      };
    }

    const retestCheckpointIds = applyDownstreamRetestRipple(
      graph,
      culprit.id,
      `Needs re-verification after bug/patch "${patchNode.title}" on "${culprit.title}".`
    );

    const saved = await this.save(graph);
    return {
      graph: saved,
      patchNode,
      retestCheckpointIds,
    };
  }

  /**
   * Dual-trigger milestone build starter (used by both UI `▶ Build Milestone` and chat).
   * Validates zero Red/Ghost blockers, moves the first unbuilt task/patch to `"building"`,
   * and returns ordered handoff packets.
   */
  async startMilestoneBuild(
    checkpointId: string,
    options?: { allowUnverifiedUpstream?: boolean }
  ): Promise<{
    graph: RoadmapGraph;
    plan: MilestoneBuildPlan;
  }> {
    const graph = await this.load();
    const checkpoint = graph.nodes.find((n) => n.id === checkpointId);
    if (
      !checkpoint ||
      checkpoint.nodeType !== "checkpoint" ||
      !checkpoint.checkpointMeta
    ) {
      throw new Error(`Checkpoint "${checkpointId}" not found.`);
    }

    const impact = getDependencyImpact(graph, checkpointId);
    const scopeIds = new Set<string>([
      ...checkpoint.checkpointMeta.clusterNodeIds,
      ...impact.allUpstream,
    ]);

    const blockingRed = [...scopeIds]
      .map((id) => graph.nodes.find((n) => n.id === id))
      .filter(
        (n): n is RoadmapNode =>
          n !== undefined &&
          n.lifecycle !== "archived" &&
          (n.lifecycle === "ghost" || n.status === "red")
      );

    if (blockingRed.length > 0) {
      throw new Error(
        `Cannot start building "${checkpoint.title}" while blocked by Red/Ghost node(s): ${blockingRed
          .map((n) => `${n.title} (${n.id})`)
          .join(", ")}.`
      );
    }

    if (!options?.allowUnverifiedUpstream) {
      const unverifiedUpstreamCps = impact.allUpstream
        .map((id) => graph.nodes.find((n) => n.id === id))
        .filter(
          (n): n is RoadmapNode =>
            n !== undefined &&
            n.nodeType === "checkpoint" &&
            !n.checkpointMeta?.userVerified
        );

      if (unverifiedUpstreamCps.length > 0) {
        throw new Error(
          `Cannot start building "${checkpoint.title}" while upstream checkpoint(s) are still unverified: ${unverifiedUpstreamCps
            .map((cp) => `${cp.title} (${cp.id})`)
            .join(", ")}. Verify & archive upstream checkpoints first (or pass allowUnverifiedUpstream: true if intentional).`
        );
      }
    }

    const topoOrder = topologicalSort(graph).map((n) => n.id);
    const clusterSet = new Set(checkpoint.checkpointMeta.clusterNodeIds);

    const policy = graph.approvalPolicy ?? "balanced";
    const unapprovedCreativeNodes = [...scopeIds]
      .map((id) => graph.nodes.find((n) => n.id === id))
      .filter(
        (n): n is RoadmapNode =>
          n !== undefined &&
          n.lifecycle !== "archived" &&
          getBlockingCreativeAssumptions(n, policy).length > 0
      );

    if (unapprovedCreativeNodes.length > 0) {
      throw new Error(
        `Cannot start building "${checkpoint.title}" while creative assumption(s) await user sign-off on: ${unapprovedCreativeNodes
          .map((n) => `${n.title} (${n.id})`)
          .join(", ")}. Review and approve [Proposed Default — Approve or Tweak] choices first to prevent silent AI creative liberties.`
      );
    }

    const unresolvedInteractions = graph.edges.filter(
      (e) =>
        !isPrerequisiteEdge(e) &&
        !e.resolved &&
        (clusterSet.has(e.source) || clusterSet.has(e.target))
    );

    if (unresolvedInteractions.length > 0) {
      throw new Error(
        `Cannot start building "${checkpoint.title}" while cross-branch interaction question(s) remain unresolved: ${unresolvedInteractions
          .map(
            (e) =>
              `${e.source} <--⚡--> ${e.target}${e.interactionQuestion ? ` ("${e.interactionQuestion}")` : ""}`
          )
          .join("; ")}. Resolve how the branches affect each other first.`
      );
    }

    const orderedClusterIds = topoOrder.filter((id) => clusterSet.has(id));

    const unbuiltNodes = orderedClusterIds
      .map((id) => graph.nodes.find((n) => n.id === id)!)
      .filter((n) => n && n.buildState !== "built" && n.lifecycle !== "archived");

    const now = new Date().toISOString();
    graph.phaseMode = "build_maintenance";
    let activeBuildingNodeId: string | null = null;

    if (unbuiltNodes.length > 0) {
      unbuiltNodes[0].buildState = "building";
      unbuiltNodes[0].updatedAt = now;
      activeBuildingNodeId = unbuiltNodes[0].id;
    } else {
      checkpoint.buildState = "ready_for_test";
      checkpoint.updatedAt = now;
    }

    const packets = unbuiltNodes.map((n) => buildHandoffPacket(graph, n.id));
    const saved = await this.save(graph);

    return {
      graph: saved,
      plan: {
        checkpointId: checkpoint.id,
        checkpointTitle: checkpoint.title,
        orderedNodeIds: unbuiltNodes.map((n) => n.id),
        packets,
        activeBuildingNodeId,
      },
    };
  }

  /**
   * Updates a node's `buildState` spotlight (`building`, `built`, `ready_for_test`, etc.),
   * enforces `technicalSpec.files[]` ownership when marking tasks/patches `"built"`,
   * and automatically lights up the parent Checkpoint `"ready_for_test"` when its cluster finishes!
   */
  async updateNodeBuildState(input: {
    nodeId: string;
    buildState: BuildState;
    files?: string[];
    fileOwnership?: Record<string, string[]>;
    architecture?: string;
    interfaces?: string;
    sanityCheck?: string;
  }): Promise<{ graph: RoadmapGraph; node: RoadmapNode }> {
    const graph = await this.load();
    const node = graph.nodes.find((n) => n.id === input.nodeId);
    if (!node) {
      throw new Error(`Node "${input.nodeId}" not found.`);
    }

    const mergedFiles =
      input.files !== undefined
        ? input.files.map((f) => f.trim()).filter(Boolean)
        : node.technicalSpec?.files ?? [];

    if (
      input.buildState === "built" &&
      (node.nodeType === "task" || node.nodeType === "patch") &&
      mergedFiles.length === 0
    ) {
      throw new Error(
        `Recording owned product files (files[]) is required when marking "${node.title}" (${node.id}) as "built" (keeps Symptom Finder and future Two-Way Sync accurate).`
      );
    }

    const now = new Date().toISOString();
    node.buildState = input.buildState;
    if (
      input.files !== undefined ||
      input.fileOwnership !== undefined ||
      input.architecture !== undefined ||
      input.interfaces !== undefined ||
      input.sanityCheck !== undefined
    ) {
      const mergedOwnership =
        input.fileOwnership !== undefined
          ? {
              ...(node.technicalSpec?.fileOwnership ?? {}),
              ...input.fileOwnership,
            }
          : node.technicalSpec?.fileOwnership;

      node.technicalSpec = {
        architecture:
          input.architecture ??
          node.technicalSpec?.architecture ??
          "Implemented module",
        interfaces:
          input.interfaces ??
          node.technicalSpec?.interfaces ??
          "Module exports",
        files: mergedFiles,
        ...(mergedOwnership ? { fileOwnership: mergedOwnership } : {}),
        sanityCheck: input.sanityCheck ?? node.technicalSpec?.sanityCheck,
      };
    }
    node.updatedAt = now;

    // Auto-advance parent Checkpoint to warm-gold `"ready_for_test"` once all cluster members are `"built"`
    if (input.buildState === "built" && node.nodeType !== "checkpoint") {
      for (const cp of graph.nodes) {
        if (
          cp.nodeType === "checkpoint" &&
          cp.checkpointMeta?.clusterNodeIds.includes(node.id)
        ) {
          const allBuilt = cp.checkpointMeta.clusterNodeIds.every((mId) => {
            const m = graph.nodes.find((n) => n.id === mId);
            return m !== undefined && m.buildState === "built";
          });
          if (allBuilt && !cp.checkpointMeta.userVerified) {
            cp.buildState = "ready_for_test";
            cp.updatedAt = now;
          }
        }
      }
    }

    const saved = await this.save(graph);
    return { graph: saved, node };
  }

  async addDependencyEdge(
    source: string,
    target: string,
    label?: string
  ): Promise<RoadmapGraph> {
    const graph = await this.loadOrCreate();
    const check = canAddEdge(graph, source, target);
    if (!check.ok) {
      throw new Error(check.reason);
    }
    graph.edges.push({
      id: `e-${source}-${target}`,
      source,
      target,
      edgeKind: "prerequisite",
      label,
    });
    return this.save(graph);
  }

  /**
   * Creates or updates a dashed cross-branch `"interaction"` tension line (`A <--⚡--> B`)
   * without triggering topological build cycles, tracking whether the cross-system design
   * question is still open or resolved.
   */
  async upsertInteractionEdge(input: {
    id?: string;
    source: string;
    target: string;
    label?: string;
    interactionQuestion: string;
    resolved?: boolean;
    resolutionSummary?: string;
  }): Promise<{ graph: RoadmapGraph; edge: RoadmapEdge }> {
    const graph = await this.loadOrCreate();
    const existing = graph.edges.find(
      (e) =>
        !isPrerequisiteEdge(e) &&
        ((input.id && e.id === input.id) ||
          (e.source === input.source && e.target === input.target) ||
          (e.source === input.target && e.target === input.source))
    );

    let edge: RoadmapEdge;
    if (existing) {
      existing.interactionQuestion = input.interactionQuestion.trim();
      if (input.label !== undefined) {
        existing.label = input.label;
      }
      if (input.resolved !== undefined) {
        existing.resolved = input.resolved;
      }
      if (input.resolutionSummary !== undefined) {
        existing.resolutionSummary = input.resolutionSummary.trim();
      }
      edge = existing;
    } else {
      const check = canAddInteractionEdge(graph, input.source, input.target);
      if (!check.ok) {
        throw new Error(check.reason);
      }
      edge = {
        id: input.id ?? `ix-${input.source}-${input.target}`,
        source: input.source,
        target: input.target,
        edgeKind: "interaction",
        label: input.label,
        interactionQuestion: input.interactionQuestion.trim(),
        resolved: input.resolved ?? false,
        resolutionSummary: input.resolutionSummary?.trim(),
      };
      graph.edges.push(edge);
    }

    const saved = await this.save(graph);
    return { graph: saved, edge };
  }

  /**
   * Attaches `[Proposed Default — Approve or Tweak]` creative assumptions to a node
   * and prevents the node from quietly sitting at Green while unapproved assumptions exist.
   */
  async setCreativeAssumptions(
    nodeId: string,
    assumptions: Array<{
      id?: string;
      summary: string;
      proposedDefault: string;
      impact?: CreativeAssumptionImpact;
      approved?: boolean;
    }>
  ): Promise<{ graph: RoadmapGraph; node: RoadmapNode }> {
    const graph = await this.load();
    const node = graph.nodes.find((n) => n.id === nodeId);
    if (!node) {
      throw new Error(`Node "${nodeId}" not found.`);
    }

    node.creativeAssumptions = assumptions.map((a, idx) => ({
      id: a.id?.trim() || `ca-${idx + 1}`,
      summary: a.summary.trim(),
      proposedDefault: a.proposedDefault.trim(),
      impact: a.impact === "minor_reversible" ? "minor_reversible" : "core",
      approved: Boolean(a.approved),
    }));
    enforceCreativeAssumptionGuard(node, graph.approvalPolicy ?? "balanced");
    node.updatedAt = new Date().toISOString();

    const saved = await this.save(graph);
    return { graph: saved, node };
  }

  /**
   * Approves, unapproves, or tweaks a specific `[Proposed Default — Approve or Tweak]` creative assumption.
   */
  async approveCreativeAssumption(input: {
    nodeId: string;
    assumptionId: string;
    approved: boolean;
    updatedChoice?: string;
    promoteToGreenIfClear?: boolean;
  }): Promise<{
    graph: RoadmapGraph;
    node: RoadmapNode;
    assumption: CreativeAssumption;
  }> {
    const graph = await this.load();
    const node = graph.nodes.find((n) => n.id === input.nodeId);
    if (!node) {
      throw new Error(`Node "${input.nodeId}" not found.`);
    }
    const list = node.creativeAssumptions ?? [];
    const assumption = list.find((a) => a.id === input.assumptionId);
    if (!assumption) {
      throw new Error(
        `Creative assumption "${input.assumptionId}" not found on node "${input.nodeId}".`
      );
    }

    if (input.updatedChoice !== undefined && input.updatedChoice.trim()) {
      assumption.proposedDefault = input.updatedChoice.trim();
    }
    assumption.approved = input.approved;

    const policy = graph.approvalPolicy ?? "balanced";
    if (!input.approved) {
      enforceCreativeAssumptionGuard(node, policy);
    } else if (
      (input.promoteToGreenIfClear ?? true) &&
      getBlockingCreativeAssumptions(node, policy).length === 0 &&
      node.status === "yellow" &&
      !node.blockingQuestion &&
      !node.pendingEdit &&
      !node.suggestedResolution &&
      (node.proposedOptions.length === 0 || node.selectedOptionId !== null) &&
      (!node.blockerReason ||
        node.blockerReason.includes(CREATIVE_ASSUMPTION_BLOCKER_TAG))
    ) {
      node.status = "green";
      node.blockerReason = null;
    }

    node.updatedAt = new Date().toISOString();
    const saved = await this.save(graph);
    return { graph: saved, node, assumption };
  }

  /**
   * Writes or updates an AI-assisted `Brainstorm - <Topic>.md` draft inside the project's
   * active `.obsidian` vault with `[Proposed Default — Approve or Tweak]` callouts.
   */
  async writeBrainstormDraft(input: {
    topic: string;
    systemGroup?: string | null;
    overview: string;
    sections: BrainstormDraftSection[];
    proposedDefaults?: Array<{ summary: string; proposedDefault: string }>;
  }): Promise<BrainstormDraftResult> {
    const graph = await this.loadOrCreate();
    return writeObsidianBrainstormDraft(this.workspaceRoot, graph, input);
  }

  async proposeLayer1Edit(
    nodeId: string,
    newPlainSummary: string
  ): Promise<{ graph: RoadmapGraph; node: RoadmapNode }> {
    const graph = await this.load();
    const node = graph.nodes.find((n) => n.id === nodeId);
    if (!node) {
      throw new Error(`Node "${nodeId}" not found.`);
    }

    const now = new Date().toISOString();
    if (node.lifecycle === "ghost") {
      node.plainSummary = newPlainSummary.trim();
      node.queuedForReview = true;
      node.updatedAt = now;
    } else {
      node.pendingEdit = {
        plainSummary: newPlainSummary.trim(),
        requestedAt: now,
      };
      node.queuedForReview = true;
      node.updatedAt = now;
    }

    const saved = await this.save(graph);
    return { graph: saved, node };
  }

  async applyReviewedLayer1Edit(input: {
    nodeId: string;
    approved: boolean;
    updatedTechnicalSpec?: TechnicalSpec | null;
    newStatus?: FlagStatus;
    blockerReason?: string | null;
  }): Promise<{
    graph: RoadmapGraph;
    node: RoadmapNode;
    retestCheckpointIds: string[];
  }> {
    const graph = await this.load();
    const node = graph.nodes.find((n) => n.id === input.nodeId);
    if (!node || !node.pendingEdit) {
      throw new Error(`Node "${input.nodeId}" has no pending Layer 1 edit.`);
    }

    let retestCheckpointIds: string[] = [];
    if (input.approved) {
      const wasAlreadyBuilt = node.buildState === "built";
      node.plainSummary = node.pendingEdit.plainSummary;
      if (input.updatedTechnicalSpec !== undefined) {
        node.technicalSpec = input.updatedTechnicalSpec;
      }
      if (input.newStatus) {
        node.status = input.newStatus;
      }
      if (input.blockerReason !== undefined) {
        node.blockerReason = input.blockerReason;
      }

      if (wasAlreadyBuilt) {
        node.buildState = "needs_retest";
        retestCheckpointIds = applyDownstreamRetestRipple(
          graph,
          node.id,
          `Needs re-verification after approved Layer 1 edit on "${node.title}".`
        );
      }
    }

    node.pendingEdit = null;
    node.queuedForReview = false;
    node.updatedAt = new Date().toISOString();

    const saved = await this.save(graph);
    return { graph: saved, node, retestCheckpointIds };
  }

  async selectOption(
    nodeId: string,
    optionId: string,
    newStatus: FlagStatus = "green",
    blockerReason: string | null = null
  ): Promise<{ graph: RoadmapGraph; node: RoadmapNode }> {
    const graph = await this.load();
    const node = graph.nodes.find((n) => n.id === nodeId);
    if (!node) {
      throw new Error(`Node "${nodeId}" not found.`);
    }
    const opt = node.proposedOptions.find((o) => o.id === optionId);
    if (!opt) {
      throw new Error(`Option "${optionId}" does not exist on node "${nodeId}".`);
    }

    node.selectedOptionId = optionId;
    node.status = newStatus;
    node.blockerReason = newStatus === "green" ? null : blockerReason;
    node.blockingQuestion = null;
    enforceCreativeAssumptionGuard(node, graph.approvalPolicy ?? "balanced");
    node.updatedAt = new Date().toISOString();

    const saved = await this.save(graph);
    return { graph: saved, node };
  }

  async suggestYellowResolution(
    nodeId: string,
    summary: string,
    rationale: string
  ): Promise<{ graph: RoadmapGraph; node: RoadmapNode }> {
    const graph = await this.load();
    const idx = graph.nodes.findIndex((n) => n.id === nodeId);
    if (idx < 0) {
      throw new Error(`Node "${nodeId}" not found.`);
    }
    const updated = proposeYellowResolution(graph.nodes[idx], summary, rationale);
    graph.nodes[idx] = updated;
    const saved = await this.save(graph);
    return { graph: saved, node: updated };
  }

  async confirmYellowResolution(
    nodeId: string,
    approved: boolean
  ): Promise<{ graph: RoadmapGraph; node: RoadmapNode }> {
    const graph = await this.load();
    const idx = graph.nodes.findIndex((n) => n.id === nodeId);
    if (idx < 0) {
      throw new Error(`Node "${nodeId}" not found.`);
    }
    const updated = resolveYellowSuggestion(graph.nodes[idx], approved);
    enforceCreativeAssumptionGuard(updated, graph.approvalPolicy ?? "balanced");
    graph.nodes[idx] = updated;
    const saved = await this.save(graph);
    return { graph: saved, node: updated };
  }

  async clearNode(
    nodeId: string,
    options?: {
      forceAction?: "park" | "delete_with_edges";
      parkReason?: string;
    }
  ): Promise<ClearNodeResult> {
    const graph = await this.load();
    const node = graph.nodes.find((n) => n.id === nodeId);
    if (!node) {
      throw new Error(`Node "${nodeId}" not found.`);
    }

    if (node.lifecycle === "ghost") {
      if (options?.forceAction === "park") {
        graph.parkingLot.push({
          id: `park-${node.id}`,
          title: node.title,
          description: node.plainSummary,
          reasonParked:
            options.parkReason ??
            "Moved from Ghost Staging Lane to Scope Parking Lot by user.",
          createdAt: new Date().toISOString(),
        });
      }
      graph.nodes = graph.nodes.filter((n) => n.id !== nodeId);
      for (const fn of graph.fieldNotes ?? []) {
        if (fn.pinnedNodeId === nodeId) fn.pinnedNodeId = null;
      }
      delete graph.positions[nodeId];
      await fs
        .rm(path.join(this.nodesDir, `${sanitizeFileSegment(nodeId)}.md`), {
          force: true,
        })
        .catch(() => undefined);
      await this.save(graph);
      return {
        cleared: true,
        action: options?.forceAction === "park" ? "parked" : "deleted_ghost",
        message:
          options?.forceAction === "park"
            ? `Moved Ghost concept "${node.title}" to Scope Parking Lot.`
            : `Cleared unreviewed ghost node "${node.title}".`,
      };
    }

    const impact = getDependencyImpact(graph, nodeId);
    if (impact.allDownstream.length > 0 && !options?.forceAction) {
      return {
        cleared: false,
        requiresConfirmation: true,
        affectedDownstreamIds: impact.allDownstream,
        message: `Cannot silently delete "${node.title}" because ${impact.allDownstream.length} downstream node(s) depend on it (${impact.allDownstream.join(", ")}). Confirm deletion or park it in the Scope Parking Lot.`,
      };
    }

    if (options?.forceAction === "park") {
      const parked: ParkedIdea = {
        id: `park-${node.id}`,
        title: node.title,
        description: node.plainSummary,
        reasonParked:
          options.parkReason ??
          "Moved from active graph to Scope Parking Lot by user.",
        createdAt: new Date().toISOString(),
      };
      graph.parkingLot.push(parked);
    }

    graph.nodes = graph.nodes.filter((n) => n.id !== nodeId);
    graph.edges = graph.edges.filter(
      (e) => e.source !== nodeId && e.target !== nodeId
    );
    for (const fn of graph.fieldNotes ?? []) {
      if (fn.pinnedNodeId === nodeId) fn.pinnedNodeId = null;
    }
    for (const cp of graph.nodes) {
      if (cp.checkpointMeta) {
        cp.checkpointMeta.clusterNodeIds =
          cp.checkpointMeta.clusterNodeIds.filter((id) => id !== nodeId);
      }
    }
    delete graph.positions[nodeId];

    await fs
      .rm(path.join(this.nodesDir, `${sanitizeFileSegment(nodeId)}.md`), {
        force: true,
      })
      .catch(() => undefined);
    await this.save(graph);

    return {
      cleared: true,
      action:
        options?.forceAction === "park" ? "parked" : "deleted_committed",
      message:
        options?.forceAction === "park"
          ? `Moved "${node.title}" to Scope Parking Lot.`
          : `Deleted node "${node.title}".`,
    };
  }

  /**
   * Promotes an idea out of `parkingLot` back onto the active roadmap (either as a Ghost node
   * for review or directly as a Committed node) and removes the parked entry to prevent duplicates.
   */
  async promoteFromParkingLot(input: {
    parkedIdOrTitle: string;
    targetLifecycle?: "ghost" | "committed";
    newNodeId?: string;
    stage?: RoadmapStage;
    status?: FlagStatus;
    upstreamIds?: string[];
  }): Promise<{ graph: RoadmapGraph; node: RoadmapNode }> {
    const graph = await this.load();
    const needle = input.parkedIdOrTitle.trim().toLowerCase();
    const idx = graph.parkingLot.findIndex(
      (p) =>
        p.id.toLowerCase() === needle || p.title.trim().toLowerCase() === needle
    );
    if (idx < 0) {
      throw new Error(
        `Parked idea "${input.parkedIdOrTitle}" not found in Scope Parking Lot.`
      );
    }

    const [parkedItem] = graph.parkingLot.splice(idx, 1);
    const now = new Date().toISOString();
    const derivedBaseId = parkedItem.id.startsWith("park-")
      ? parkedItem.id.slice(5)
      : `promoted-${randomUUID().slice(0, 8)}`;
    const nodeId =
      input.newNodeId?.trim() ||
      (graph.nodes.some((n) => n.id === derivedBaseId)
        ? `${derivedBaseId}-${randomUUID().slice(0, 4)}`
        : derivedBaseId);

    const lifecycle = input.targetLifecycle ?? "ghost";
    const node: RoadmapNode = {
      id: nodeId,
      title: parkedItem.title,
      nodeType: "task",
      lifecycle,
      status:
        lifecycle === "ghost" ? "red" : input.status ?? "yellow",
      stage: input.stage ?? "later",
      buildState: "not_built",
      plainSummary: parkedItem.description,
      blockerReason:
        lifecycle === "ghost"
          ? "Promoted from Scope Parking Lot — awaiting AI practicality & placement review."
          : null,
      blockingQuestion: null,
      selectedOptionId: null,
      suggestedResolution: null,
      proposedOptions: [],
      pendingEdit: null,
      queuedForReview: lifecycle === "ghost",
      technicalSpec: null,
      checkpointMeta: null,
      symptomReport: null,
      createdAt: now,
      updatedAt: now,
    };

    graph.nodes.push(node);

    if (lifecycle === "committed" && input.upstreamIds) {
      for (const upId of input.upstreamIds) {
        const edgeCheck = canAddEdge(graph, upId, node.id);
        if (!edgeCheck.ok) throw new Error(edgeCheck.reason);
        graph.edges.push({
          id: `e-${upId}-${node.id}`,
          source: upId,
          target: node.id,
        });
      }
    }

    const saved = await this.save(graph);
    return { graph: saved, node };
  }

  /**
   * Marks a Checkpoint verified by the user, archives cluster working notes (including fixed Bug/Patch nodes),
   * collapses the cluster, and creates a quiet background Git restore-point snapshot (`dr-roadmap/cp/<id>`).
   */
  async verifyAndArchiveCheckpoint(
    checkpointId: string,
    milestoneSummary?: string,
    options?: {
      skipGitSnapshot?: boolean;
      verificationMethod?: VerificationMethod;
      verificationNote?: string;
    }
  ): Promise<{
    graph: RoadmapGraph;
    checkpoint: RoadmapNode;
    archivedFiles: string[];
    gitCommitHash?: string;
    gitTagName?: string;
    verificationReceipt: VerificationReceipt;
  }> {
    const graph = await this.load();
    const checkpoint = graph.nodes.find((n) => n.id === checkpointId);
    if (
      !checkpoint ||
      checkpoint.nodeType !== "checkpoint" ||
      !checkpoint.checkpointMeta
    ) {
      throw new Error(`Checkpoint node "${checkpointId}" not found.`);
    }

    const now = new Date().toISOString();
    const checkpointArchiveDir = path.join(
      this.archiveDir,
      sanitizeFileSegment(checkpointId)
    );
    await fs.mkdir(checkpointArchiveDir, { recursive: true });

    const archivedFiles: string[] = [];
    const clusterTitles: string[] = [];
    const clusterSanityChecks: string[] = [];

    for (const memberId of checkpoint.checkpointMeta.clusterNodeIds) {
      const member = graph.nodes.find((n) => n.id === memberId);
      if (!member) continue;
      clusterTitles.push(member.title);
      if (member.technicalSpec?.sanityCheck?.trim()) {
        clusterSanityChecks.push(member.technicalSpec.sanityCheck.trim());
      }

      const activeMdPath = path.join(
        this.nodesDir,
        `${sanitizeFileSegment(memberId)}.md`
      );
      const archivedMdPath = path.join(
        checkpointArchiveDir,
        `${sanitizeFileSegment(memberId)}.md`
      );

      const snapshotContent = renderNodeMarkdown(graph, member);
      await atomicWriteFile(archivedMdPath, snapshotContent);
      await fs.rm(activeMdPath, { force: true }).catch(() => undefined);
      archivedFiles.push(archivedMdPath);

      member.lifecycle = "archived";
      member.status = "green";
      member.buildState = "built";
      member.blockerReason = null;
      member.updatedAt = now;
    }

    const resolvedSummary =
      milestoneSummary?.trim() ||
      (clusterTitles.length > 0
        ? `Verified ${checkpoint.title}: ${clusterTitles.join(", ")}.`
        : `Verified ${checkpoint.title}.`);

    const verificationReceipt: VerificationReceipt = {
      method:
        options?.verificationMethod ??
        (clusterSanityChecks.length > 0 && !options?.verificationNote
          ? "automated_test"
          : "manual_playtest"),
      commandOrNote:
        options?.verificationNote?.trim() ||
        (clusterSanityChecks.length > 0
          ? clusterSanityChecks.join("; ")
          : "User verified milestone in Dr. Roadmap"),
      recordedAt: now,
    };

    checkpoint.status = "green";
    checkpoint.buildState = "built";
    checkpoint.blockerReason = null;
    checkpoint.checkpointMeta = {
      ...checkpoint.checkpointMeta,
      userVerified: true,
      collapsed: true,
      milestoneSummary: resolvedSummary,
      archivedAt: now,
      verificationReceipt,
    };
    checkpoint.updatedAt = now;

    // Decision 12: Automatically return to `"planning"` phase once all committed milestones/tasks are built & verified
    const hasRemainingUnbuiltWork = graph.nodes.some(
      (n) =>
        n.lifecycle === "committed" &&
        n.nodeType !== "goal" &&
        n.buildState !== "built" &&
        !(n.nodeType === "checkpoint" && n.checkpointMeta?.userVerified)
    );
    if (!hasRemainingUnbuiltWork) {
      graph.phaseMode = "planning";
    }

    const summaryDocPath = path.join(checkpointArchiveDir, "MILESTONE_SUMMARY.md");
    await atomicWriteFile(
      summaryDocPath,
      [
        `# Milestone Archive: ${checkpoint.title} (\`${checkpoint.id}\`)`,
        "",
        `- **Archived At:** ${now}`,
        `- **Cluster Nodes:** ${checkpoint.checkpointMeta.clusterNodeIds.join(", ")}`,
        `- **Verification Receipt:** [${verificationReceipt.method}] ${verificationReceipt.commandOrNote}`,
        "",
        "## Concise Active-Context Summary",
        checkpoint.checkpointMeta.milestoneSummary,
        "",
      ].join("\n")
    );
    archivedFiles.push(summaryDocPath);

    let saved = await this.save(graph);
    let gitCommitHash: string | undefined;
    let gitTagName: string | undefined;

    if (!options?.skipGitSnapshot) {
      try {
        const snap = await createCheckpointSnapshot(
          this.workspaceRoot,
          checkpointId,
          resolvedSummary
        );
        gitCommitHash = snap.commitHash;
        gitTagName = snap.tagName;

        const cpInSaved = saved.nodes.find((n) => n.id === checkpointId);
        if (cpInSaved?.checkpointMeta) {
          cpInSaved.checkpointMeta.gitCommitHash = gitCommitHash;
          cpInSaved.checkpointMeta.gitTagName = gitTagName;
          saved = await this.save(saved);
        }
      } catch {
        // Non-fatal if Git binary is unavailable on host environment
      }
    }

    const finalCp = saved.nodes.find((n) => n.id === checkpointId)!;
    return {
      graph: saved,
      checkpoint: finalCp,
      archivedFiles,
      gitCommitHash,
      gitTagName,
      verificationReceipt,
    };
  }

  /**
   * Rolls back workspace product files to the saved Git snapshot for `checkpointId`,
   * while preserving the roadmap graph itself and resetting post-checkpoint builds to `"needs_retest"`.
   */
  async rollbackToCheckpoint(
    checkpointId: string
  ): Promise<{ graph: RoadmapGraph; rollback: CheckpointRollbackResult }> {
    const graphBefore = await this.load();
    const targetCp = graphBefore.nodes.find((n) => n.id === checkpointId);
    if (!targetCp || targetCp.nodeType !== "checkpoint") {
      throw new Error(`Checkpoint "${checkpointId}" not found.`);
    }

    const rollback = await rollbackWorkspaceToCheckpoint(
      this.workspaceRoot,
      checkpointId
    );

    // Preserve roadmap graph & mark downstream work after `checkpointId` as needing rebuild/retest
    const { allDownstream } = getDependencyImpact(graphBefore, checkpointId);
    const now = new Date().toISOString();
    for (const downId of allDownstream) {
      const n = graphBefore.nodes.find((x) => x.id === downId);
      if (n && n.buildState === "built") {
        n.buildState = "needs_retest";
        n.updatedAt = now;
      }
    }

    const saved = await this.save(graphBefore);
    return { graph: saved, rollback };
  }

  async setCheckpointCollapsed(
    checkpointId: string,
    collapsed: boolean
  ): Promise<{ graph: RoadmapGraph; checkpoint: RoadmapNode }> {
    const graph = await this.load();
    const checkpoint = graph.nodes.find((n) => n.id === checkpointId);
    if (
      !checkpoint ||
      checkpoint.nodeType !== "checkpoint" ||
      !checkpoint.checkpointMeta
    ) {
      throw new Error(`Checkpoint node "${checkpointId}" not found.`);
    }

    checkpoint.checkpointMeta.collapsed = collapsed;
    checkpoint.updatedAt = new Date().toISOString();

    const saved = await this.save(graph);
    return { graph: saved, checkpoint };
  }

  async updatePositions(
    positions: Record<string, NodePosition>
  ): Promise<RoadmapGraph> {
    const graph = await this.load();
    graph.positions = {
      ...graph.positions,
      ...positions,
    };
    return this.save(graph);
  }

  /**
   * Captures a project-isolated Field Note (with optional decoded screenshot written strictly to
   * `<ProjectRoot>/.dr-roadmap/field-notes/<id>.<ext>` and mirrored to `<Vault>/Attachments/`).
   */
  async addFieldNote(input: {
    id?: string;
    noteText: string;
    pinnedNodeId?: string | null;
    imageDataUrl?: string | null;
    flaggedForNextTurn?: boolean;
  }): Promise<{
    graph: RoadmapGraph;
    fieldNote: FieldNote;
    imageAbsPath: string | null;
  }> {
    const graph = await this.loadOrCreate();
    const cleanText = input.noteText.trim();
    if (!cleanText) {
      throw new Error("Field Note text cannot be empty.");
    }

    const pinnedNodeId = input.pinnedNodeId?.trim() || null;
    if (pinnedNodeId && !graph.nodes.some((n) => n.id === pinnedNodeId)) {
      throw new Error(`Pinned node "${pinnedNodeId}" does not exist.`);
    }

    const now = new Date().toISOString();
    const id = input.id?.trim() || `fn-${randomUUID().slice(0, 8)}`;
    const list = graph.fieldNotes ?? [];
    if (list.some((fn) => fn.id === id)) {
      throw new Error(`Field Note with ID "${id}" already exists.`);
    }

    let imageRelPath: string | null = null;
    let imageMimeType: string | null = null;
    let imageAbsPath: string | null = null;

    if (input.imageDataUrl && input.imageDataUrl.trim()) {
      const savedImg = await saveFieldNoteImage(
        this.workspaceRoot,
        id,
        input.imageDataUrl
      );
      imageRelPath = savedImg.imageRelPath;
      imageMimeType = savedImg.mimeType;
      imageAbsPath = savedImg.absPath;
    }

    const fieldNote: FieldNote = {
      id,
      noteText: cleanText,
      pinnedNodeId,
      imageRelPath,
      imageMimeType,
      flaggedForNextTurn: Boolean(input.flaggedForNextTurn),
      status: "open",
      promotedToNodeId: null,
      createdAt: now,
      updatedAt: now,
    };

    graph.fieldNotes = [...list, fieldNote];
    const saved = await this.save(graph);
    return {
      graph: saved,
      fieldNote,
      imageAbsPath,
    };
  }

  /**
   * Updates a Field Note's flag, text, pinned node, or resolution status — or promotes it
   * in 1 click into a `"patch"` Bug card (`to_bug_patch`) or `"ghost"` concept (`to_ghost`).
   */
  async updateFieldNote(input: {
    noteId: string;
    noteText?: string;
    pinnedNodeId?: string | null;
    flaggedForNextTurn?: boolean;
    status?: FieldNoteStatus;
    promoteAction?: "to_bug_patch" | "to_ghost";
    culpritNodeId?: string;
    promotedTitle?: string;
  }): Promise<{
    graph: RoadmapGraph;
    fieldNote: FieldNote;
    promotedNode?: RoadmapNode;
    retestCheckpointIds?: string[];
  }> {
    let graph = await this.load();
    const list = graph.fieldNotes ?? [];
    const target = list.find((fn) => fn.id === input.noteId);
    if (!target) {
      throw new Error(`Field Note "${input.noteId}" not found.`);
    }

    if (input.noteText !== undefined && input.noteText.trim()) {
      target.noteText = input.noteText.trim();
    }
    if (input.pinnedNodeId !== undefined) {
      const nextPin = input.pinnedNodeId?.trim() || null;
      if (nextPin && !graph.nodes.some((n) => n.id === nextPin)) {
        throw new Error(`Pinned node "${nextPin}" does not exist.`);
      }
      target.pinnedNodeId = nextPin;
    }
    if (input.flaggedForNextTurn !== undefined) {
      target.flaggedForNextTurn = input.flaggedForNextTurn;
    }
    if (input.status !== undefined) {
      target.status = input.status;
      if (input.status === "resolved" && input.flaggedForNextTurn === undefined) {
        target.flaggedForNextTurn = false;
      }
    }
    target.updatedAt = new Date().toISOString();

    let promotedNode: RoadmapNode | undefined;
    let retestCheckpointIds: string[] | undefined;

    if (input.promoteAction === "to_ghost") {
      await this.save(graph);
      const defaultTitle =
        input.promotedTitle?.trim() ||
        target.noteText.split(/\r?\n/)[0].slice(0, 56).trim() ||
        `Field Note ${target.id}`;
      const summaryWithRef = target.imageRelPath
        ? `${target.noteText}\n\n[Field Note Screenshot: ${target.imageRelPath}]`
        : target.noteText;

      const ghostRes = await this.submitGhostConcept({
        title: defaultTitle,
        plainSummary: summaryWithRef,
      });
      promotedNode = ghostRes.node;
      graph = ghostRes.graph;
      const refreshedFn = (graph.fieldNotes ?? []).find(
        (fn) => fn.id === input.noteId
      )!;
      refreshedFn.promotedToNodeId = promotedNode.id;
      refreshedFn.status = "resolved";
      refreshedFn.flaggedForNextTurn = false;
      refreshedFn.updatedAt = new Date().toISOString();
      const saved = await this.save(graph);
      return {
        graph: saved,
        fieldNote: refreshedFn,
        promotedNode,
      };
    }

    if (input.promoteAction === "to_bug_patch") {
      const culpritId =
        input.culpritNodeId?.trim() || target.pinnedNodeId || null;
      if (!culpritId) {
        throw new Error(
          `Promoting Field Note "${target.id}" to a Bug/Patch card requires a culpritNodeId (or pinning the note to a card first).`
        );
      }
      await this.save(graph);
      const defaultTitle =
        input.promotedTitle?.trim() ||
        `Fix: ${target.noteText.split(/\r?\n/)[0].slice(0, 50).trim()}`;
      const summaryWithRef = target.imageRelPath
        ? `${target.noteText}\n\n[Field Note Screenshot: ${target.imageRelPath}]`
        : target.noteText;

      const patchRes = await this.createBugPatchNode({
        title: defaultTitle,
        observedBehavior: target.noteText,
        culpritNodeId: culpritId,
        plainSummary: summaryWithRef,
      });
      promotedNode = patchRes.patchNode;
      retestCheckpointIds = patchRes.retestCheckpointIds;
      graph = patchRes.graph;
      const refreshedFn = (graph.fieldNotes ?? []).find(
        (fn) => fn.id === input.noteId
      )!;
      refreshedFn.promotedToNodeId = promotedNode.id;
      refreshedFn.status = "resolved";
      refreshedFn.flaggedForNextTurn = false;
      refreshedFn.updatedAt = new Date().toISOString();
      const saved = await this.save(graph);
      return {
        graph: saved,
        fieldNote: refreshedFn,
        promotedNode,
        retestCheckpointIds,
      };
    }

    const saved = await this.save(graph);
    return {
      graph: saved,
      fieldNote: target,
    };
  }

  /**
   * Loads the base64 data URL preview for a Field Note's screenshot on demand (app-only).
   */
  async readFieldNoteImage(noteId: string): Promise<{
    noteId: string;
    dataUrl: string;
    absPath: string;
    mimeType: string;
  }> {
    const graph = await this.load();
    const target = (graph.fieldNotes ?? []).find((fn) => fn.id === noteId);
    if (!target) {
      throw new Error(`Field Note "${noteId}" not found.`);
    }
    if (!target.imageRelPath) {
      throw new Error(`Field Note "${noteId}" does not have an attached screenshot.`);
    }

    const loaded = await readFieldNoteImageAsDataUrl(
      this.workspaceRoot,
      target.imageRelPath,
      target.imageMimeType
    );
    return {
      noteId,
      ...loaded,
    };
  }

  getFieldNoteImageAbsPath(fieldNote: FieldNote): string | null {
    return resolveFieldNoteImageAbsPath(this.workspaceRoot, fieldNote.imageRelPath);
  }
}
