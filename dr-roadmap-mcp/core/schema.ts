/**
 * Core data contracts for Dr. Roadmap (Step 1 + Step 2).
 * Strictly portable: zero Node.js, MCP, or Antigravity imports so both the
 * backend store/server and the browser React UI share identical types.
 */

export type NodeType = "task" | "checkpoint" | "patch" | "goal";

export type EdgeKind = "prerequisite" | "interaction";

export type NodeLifecycle = "ghost" | "committed" | "archived";

export type FlagStatus = "red" | "yellow" | "green";

export type RoadmapStage = "mvp" | "later";

export type BuildState =
  | "not_built"
  | "building"
  | "built"
  | "ready_for_test"
  | "needs_retest";

export type EnforcementMode = "strict_gate" | "quick_edit";

export type PhaseMode = "planning" | "build_maintenance";

export type ApprovalPolicy = "hands_on" | "balanced" | "fast_prototype";

export type CreativeAssumptionImpact = "core" | "minor_reversible";

export type VerificationMethod = "automated_test" | "manual_playtest";

export interface VerificationReceipt {
  method: VerificationMethod;
  commandOrNote: string;
  recordedAt: string;
}

export interface ProposedOption {
  id: string;
  title: string;
  summary: string;
  pros: string[];
  cons: string[];
  compromises: string[];
}

export interface SuggestedResolution {
  summary: string;
  rationale: string;
  suggestedAt: string;
}

export interface PendingEdit {
  plainSummary: string;
  requestedAt: string;
}

export interface TechnicalSpec {
  architecture: string;
  interfaces: string;
  files: string[];
  /** Optional map of shared file path -> owned classes/functions/symbols to disambiguate multi-node files. */
  fileOwnership?: Record<string, string[]>;
  sanityCheck?: string;
}

export interface SymptomReport {
  observedBehavior: string;
  crashOrLogSnippet?: string;
  culpritNodeId: string;
  rootCauseSummary?: string;
}

export interface CreativeAssumption {
  id: string;
  /** The creative/design question or blank that could otherwise be guessed by AI. */
  summary: string;
  /** AI-drafted `[Proposed Default — Approve or Tweak]` choice waiting on user sign-off. */
  proposedDefault: string;
  /** Decision 14: `"core"` (mechanics, schemas, irreversible architecture) vs. `"minor_reversible"` (tuning constants, labels). */
  impact?: CreativeAssumptionImpact;
  approved: boolean;
}

export type FieldNoteStatus = "open" | "resolved";

export interface FieldNote {
  id: string;
  /** User's observation, UI bug note, or design thought. */
  noteText: string;
  /** Optional roadmap node ID this note is pinned to (renders a `📸 N` badge on that card). */
  pinnedNodeId: string | null;
  /** Project-relative screenshot path under `.dr-roadmap/field-notes/<id>.<ext>` (never inline base64 in JSON). */
  imageRelPath: string | null;
  imageMimeType?: string | null;
  /** When true, surfaces quietly on the user's NEXT chat prompt without firing an interrupting message now. */
  flaggedForNextTurn: boolean;
  status: FieldNoteStatus;
  /** Created node ID if this Field Note was promoted to a Bug/Patch card or Ghost concept. */
  promotedToNodeId?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PlatformConstraints {
  targetPlatform: string;
  verifiedFacts: string[];
  hardLimits: string[];
  citations: string[];
  updatedAt: string;
}

export interface DiscoveredObsidianNote {
  relPath: string;
  vaultRelPath: string | null;
  wikiTitle: string;
  excerpt: string;
  modifiedAt: string;
}

export interface ObsidianScanResult {
  obsidianVaultRelPaths: string[];
  recommendedVaultRelPath: string | null;
  userNotes: DiscoveredObsidianNote[];
}

export interface CandidateWorkspace {
  workspacePath: string;
  name: string;
  hasRoadmap: boolean;
  hasObsidianVault: boolean;
  noteCount: number;
  lastModifiedAt: string;
}

export interface CheckpointMeta {
  clusterNodeIds: string[];
  acceptanceCriteria: string;
  userVerified: boolean;
  collapsed: boolean;
  milestoneSummary?: string;
  archivedAt?: string;
  gitCommitHash?: string;
  gitTagName?: string;
  /** Decision 13: Recorded test/sanity command or manual playtest verification receipt. */
  verificationReceipt?: VerificationReceipt | null;
}

export interface NodePosition {
  x: number;
  y: number;
}

export interface RoadmapNode {
  id: string;
  title: string;
  nodeType: NodeType;
  lifecycle: NodeLifecycle;
  status: FlagStatus;
  stage: RoadmapStage;
  /** Step 2 spotlight highlight state tracking actual code & test execution. */
  buildState: BuildState;
  /** Layer 1: plain-English goal understandable by non-experts. */
  plainSummary: string;
  /** Why this node is currently flagged Red or Yellow (if applicable). */
  blockerReason: string | null;
  /** Specific open question for the user when status is Red and options do not exist yet. */
  blockingQuestion: string | null;
  /** Chosen option ID once a decision is approved. */
  selectedOptionId: string | null;
  /**
   * AI-proposed resolution for a Yellow flag.
   * Per Decision 1, setting this NEVER auto-flips status to "green" without user approval.
   */
  suggestedResolution: SuggestedResolution | null;
  /** Architectural/design choices with pros, cons, and compromises. */
  proposedOptions: ProposedOption[];
  /** Proposed Layer 1 edit waiting for AI practicality/impact review before mutating Layer 2+. */
  pendingEdit: PendingEdit | null;
  /** Marks a node queued for review in the next chat (used e.g. from global full-page view). */
  queuedForReview: boolean;
  /** Layer 2+: technical specification for coding agents and technical users. */
  technicalSpec: TechnicalSpec | null;
  /** Present when nodeType === "checkpoint". */
  checkpointMeta: CheckpointMeta | null;
  /** Present when nodeType === "patch" (bug report or post-build product tweak). */
  symptomReport?: SymptomReport | null;
  /** Optional parallel subsystem/pillar name (e.g. "Combat", "Sphere Grid", "Inventory"). */
  systemGroup?: string | null;
  /** Explicit creative/design defaults requiring user sign-off to prevent silent AI creative liberties. */
  creativeAssumptions?: CreativeAssumption[];
  createdAt: string;
  updatedAt: string;
}

export interface RoadmapEdge {
  id: string;
  /** Prerequisite (upstream) node ID, or first endpoint for cross-branch `"interaction"` lines. */
  source: string;
  /** Dependent (downstream) node ID, or second endpoint for cross-branch `"interaction"` lines. */
  target: string;
  /** `"prerequisite"` = solid directional build arrow; `"interaction"` = dashed cross-branch web tension line. */
  edgeKind?: EdgeKind;
  label?: string;
  /** Creative/design question explaining how these two parallel branches affect each other. */
  interactionQuestion?: string;
  resolved?: boolean;
  resolutionSummary?: string;
}

export interface ParkedIdea {
  id: string;
  title: string;
  description: string;
  reasonParked: string;
  createdAt: string;
}

export interface RoadmapGraph {
  schemaVersion: 1;
  projectName: string;
  projectGoal: string;
  /** Relative path to active `.obsidian` vault parent inside workspace (if chosen/detected). */
  obsidianVaultRelPath?: string | null;
  /** Verified target platform constraints & hard engine rules (Decision 7). */
  platformConstraints?: PlatformConstraints | null;
  /** Decision 11: Hard file-edit execution gate (`"strict_gate"`, default) vs. human-unlocked `"quick_edit"`. */
  enforcementMode?: EnforcementMode;
  /** Decision 12: Explicit `"planning"` phase vs. `"build_maintenance"` phase. */
  phaseMode?: PhaseMode;
  /** Decision 14: 3-stop project Strictness Dial (`"hands_on"` | `"balanced"` | `"fast_prototype"`). */
  approvalPolicy?: ApprovalPolicy;
  nodes: RoadmapNode[];
  edges: RoadmapEdge[];
  positions: Record<string, NodePosition>;
  parkingLot: ParkedIdea[];
  /** Per-project screenshot & observation Field Notes (image bytes stay on disk under `.dr-roadmap/field-notes/`). */
  fieldNotes?: FieldNote[];
  updatedAt: string;
}

export type HandoffMode = "build_new" | "modify_existing";

export interface HandoffPacket {
  mode: HandoffMode;
  nodeId: string;
  nodeType: NodeType;
  title: string;
  stage: RoadmapStage;
  plainSummary: string;
  selectedOption: ProposedOption | null;
  upstreamContext: Array<{
    id: string;
    title: string;
    summary: string;
    fromArchivedMilestone: boolean;
  }>;
  technicalSpec: TechnicalSpec | null;
  /** Existing product files owned by this node or its parent culprit node (for patches). */
  targetFiles: string[];
  symptomReport: SymptomReport | null;
  targetCheckpointId: string | null;
  downstreamCheckpointsToReverify: string[];
  platformConstraints: PlatformConstraints | null;
  approvedCreativeRules: Array<{ summary: string; approvedChoice: string }>;
}

/**
 * Normalizes a loaded graph (e.g. from Step 1/2) so new Step 3 fields always have clean defaults.
 */
export function normalizeGraphSchema(raw: RoadmapGraph): RoadmapGraph {
  const nodes: RoadmapNode[] = raw.nodes.map((n) => {
    const inferredBuildState: BuildState =
      n.buildState ??
      (n.lifecycle === "archived" ||
      (n.nodeType === "checkpoint" && n.checkpointMeta?.userVerified)
        ? "built"
        : "not_built");

    return {
      ...n,
      buildState: inferredBuildState,
      symptomReport: n.symptomReport ?? null,
      systemGroup: n.systemGroup ?? null,
      creativeAssumptions: Array.isArray(n.creativeAssumptions)
        ? n.creativeAssumptions.map((ca) => ({
            ...ca,
            impact:
              ca.impact === "minor_reversible" ? "minor_reversible" : "core",
          }))
        : [],
    };
  });

  const edges: RoadmapEdge[] = raw.edges.map((e) => ({
    ...e,
    edgeKind: e.edgeKind ?? "prerequisite",
  }));

  const fieldNotes: FieldNote[] = Array.isArray(raw.fieldNotes)
    ? raw.fieldNotes.map((fn) => ({
        ...fn,
        pinnedNodeId: fn.pinnedNodeId ?? null,
        imageRelPath: fn.imageRelPath ?? null,
        imageMimeType: fn.imageMimeType ?? null,
        flaggedForNextTurn: Boolean(fn.flaggedForNextTurn),
        status: fn.status === "resolved" ? "resolved" : "open",
        promotedToNodeId: fn.promotedToNodeId ?? null,
      }))
    : [];

  const hasUnbuiltCommittedWork = nodes.some(
    (n) =>
      n.lifecycle === "committed" &&
      n.nodeType !== "goal" &&
      n.buildState !== "built" &&
      !(n.nodeType === "checkpoint" && n.checkpointMeta?.userVerified)
  );
  const defaultPhaseMode: PhaseMode = hasUnbuiltCommittedWork
    ? "build_maintenance"
    : "planning";

  return {
    ...raw,
    obsidianVaultRelPath:
      raw.obsidianVaultRelPath !== undefined ? raw.obsidianVaultRelPath : null,
    platformConstraints:
      raw.platformConstraints !== undefined ? raw.platformConstraints : null,
    enforcementMode:
      raw.enforcementMode === "quick_edit" ? "quick_edit" : "strict_gate",
    phaseMode:
      raw.phaseMode === "planning" || raw.phaseMode === "build_maintenance"
        ? raw.phaseMode
        : defaultPhaseMode,
    approvalPolicy:
      raw.approvalPolicy === "hands_on" ||
      raw.approvalPolicy === "balanced" ||
      raw.approvalPolicy === "fast_prototype"
        ? raw.approvalPolicy
        : "balanced",
    nodes,
    edges,
    fieldNotes,
  };
}

export function createEmptyGraph(
  projectName: string,
  projectGoal = ""
): RoadmapGraph {
  return {
    schemaVersion: 1,
    projectName,
    projectGoal,
    obsidianVaultRelPath: null,
    platformConstraints: null,
    enforcementMode: "strict_gate",
    phaseMode: "planning",
    approvalPolicy: "balanced",
    nodes: [],
    edges: [],
    positions: {},
    parkingLot: [],
    fieldNotes: [],
    updatedAt: new Date().toISOString(),
  };
}
