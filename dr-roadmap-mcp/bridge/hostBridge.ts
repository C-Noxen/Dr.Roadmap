/**
 * Portable UI <-> Backend bridge contract (Step 1 + Step 2).
 * Core UI components depend ONLY on this interface (never on @modelcontextprotocol/ext-apps directly),
 * enabling a drop-in HTTP/WebSocket bridge later for Option B (standalone browser app).
 */

import type { MvpAnalysis } from "../core/dag.js";
import type {
  ApprovalPolicy,
  CandidateWorkspace,
  EnforcementMode,
  FieldNoteStatus,
  NodePosition,
  ObsidianScanResult,
  PhaseMode,
  RoadmapGraph,
  RoadmapNode,
} from "../core/schema.js";
import type { ClearNodeResult } from "../core/store.js";

export interface RoadmapViewPayload {
  workspacePath: string;
  recentWorkspaces: string[];
  candidateWorkspaces?: CandidateWorkspace[];
  launchedWithoutWorkspaceArg?: boolean;
  graph: RoadmapGraph;
  mvpAnalysis: MvpAnalysis;
  topologicalOrder: string[];
  queuedReviewNodeIds: string[];
  obsidianScan?: ObsidianScanResult;
}

export interface DiscussResult {
  mode: "sent_to_chat" | "queued_on_disk";
  promptText: string;
  payload?: RoadmapViewPayload;
}

export interface OpenFileResult {
  openedInPane: boolean;
  fullPath: string;
}

export interface BridgeEventHandlers {
  onPayload: (payload: RoadmapViewPayload) => void;
  onLoading?: () => void;
  onError?: (message: string) => void;
}

export interface RoadmapHostBridge {
  connect(handlers: BridgeEventHandlers): Promise<void>;
  /** True when running inside a conversation-attached surface (e.g. Antigravity aux_pane). */
  canSendChatMessage(): boolean;
  refresh(workspacePath?: string): Promise<RoadmapViewPayload>;
  switchWorkspace(
    workspacePath: string,
    obsidianVaultRelPath?: string | null
  ): Promise<RoadmapViewPayload>;
  submitGhostConcept(
    title: string,
    plainSummary: string,
    position?: NodePosition
  ): Promise<RoadmapViewPayload>;
  selectOption(nodeId: string, optionId: string): Promise<RoadmapViewPayload>;
  proposeLayer1Edit(
    nodeId: string,
    newPlainSummary: string
  ): Promise<RoadmapViewPayload>;
  confirmYellowResolution(
    nodeId: string,
    approved: boolean
  ): Promise<RoadmapViewPayload>;
  clearNode(
    nodeId: string,
    forceAction?: "park" | "delete_with_edges",
    parkReason?: string
  ): Promise<{ payload: RoadmapViewPayload; clearResult: ClearNodeResult }>;
  promoteParkedIdea(parkedIdOrTitle: string): Promise<RoadmapViewPayload>;
  setCheckpointCollapsed(
    checkpointId: string,
    collapsed: boolean
  ): Promise<RoadmapViewPayload>;
  savePositions(
    positions: Record<string, NodePosition>
  ): Promise<RoadmapViewPayload>;
  discussNodeWithAI(
    node: RoadmapNode,
    customQuestion?: string
  ): Promise<DiscussResult>;
  /** Phase 0 Welcome Screen: trigger Obsidian notes scan + Platform Research Gate + Q&A. */
  startOnboardingDiscovery(
    workspacePath: string,
    noteTitles: string[],
    vaultRelPath: string | null
  ): Promise<DiscussResult>;
  /** Dual-trigger Milestone Build (`▶ Build This Milestone` button). */
  triggerMilestoneBuild(
    checkpointId: string,
    checkpointTitle: string
  ): Promise<DiscussResult>;
  /** 1-click UI `✓ Verify & Archive` on Test-Ready / Re-Test Checkpoints (Decision 13). */
  verifyAndArchiveCheckpoint(
    checkpointId: string,
    milestoneSummary?: string,
    verificationNote?: string
  ): Promise<RoadmapViewPayload>;
  /** Plain-English Symptom / Bug Finder intake. */
  reportSymptomToAI(
    observedBehavior: string,
    crashOrLogSnippet?: string
  ): Promise<DiscussResult>;
  /** Roll back workspace product files to a verified Checkpoint's Git snapshot. */
  rollbackToCheckpoint(checkpointId: string): Promise<RoadmapViewPayload>;
  /** Open an owned product file directly inside Antigravity's editor pane. */
  openFileInEditor(relOrAbsFilePath: string): Promise<OpenFileResult>;
  /** Approve, unapprove, or tweak a `[Proposed Default — Approve or Tweak]` creative assumption. */
  approveCreativeAssumption(input: {
    nodeId: string;
    assumptionId: string;
    approved: boolean;
    updatedChoice?: string;
  }): Promise<RoadmapViewPayload>;
  /** Create or resolve a dashed cross-branch `"interaction"` line (`A <--⚡--> B`). */
  upsertInteractionEdge(input: {
    id?: string;
    source: string;
    target: string;
    label?: string;
    interactionQuestion: string;
    resolved?: boolean;
    resolutionSummary?: string;
  }): Promise<RoadmapViewPayload>;
  /** Save a project-isolated Field Note (with optional screenshot) without firing a chat turn. */
  addFieldNote(input: {
    noteText: string;
    pinnedNodeId?: string | null;
    imageDataUrl?: string | null;
    flaggedForNextTurn?: boolean;
  }): Promise<RoadmapViewPayload>;
  /** Toggle a Field Note's next-turn flag, resolve it, or promote it to a Bug/Patch or Ghost card. */
  updateFieldNote(input: {
    noteId: string;
    noteText?: string;
    pinnedNodeId?: string | null;
    flaggedForNextTurn?: boolean;
    status?: FieldNoteStatus;
    promoteAction?: "to_bug_patch" | "to_ghost";
    culpritNodeId?: string;
    promotedTitle?: string;
  }): Promise<RoadmapViewPayload>;
  /** Load a Field Note screenshot data URL on demand so main graph payloads stay tiny (< 1 MiB). */
  getFieldNoteImage(noteId: string): Promise<{
    noteId: string;
    dataUrl: string;
    absPath: string;
    mimeType: string;
  }>;
  /** Human-only UI toggle between `"strict_gate"` and `"quick_edit"` (Decision 11). */
  setEnforcementMode(mode: EnforcementMode): Promise<RoadmapViewPayload>;
  /** Switch explicit project phase between `"planning"` and `"build_maintenance"` (Decision 12). */
  setPhaseMode(mode: PhaseMode): Promise<RoadmapViewPayload>;
  /** Human-only 3-stop Strictness Dial (`"hands_on"` | `"balanced"` | `"fast_prototype"`) (Decision 14). */
  setApprovalPolicy(policy: ApprovalPolicy): Promise<RoadmapViewPayload>;
}
