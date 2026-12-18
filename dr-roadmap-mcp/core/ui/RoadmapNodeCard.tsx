import { Handle, Position, type Node, type NodeProps } from "@xyflow/react";
import React from "react";
import { getBlockingCreativeAssumptions } from "../dag.js";
import type { ApprovalPolicy, RoadmapNode } from "../schema.js";

export interface RoadmapCardData extends Record<string, unknown> {
  roadmapNode: RoadmapNode;
  approvalPolicy: ApprovalPolicy;
  isMvpRequired: boolean;
  isSelected: boolean;
  canBuildMilestone: boolean;
  pinnedFieldNoteCount: number;
  flaggedFieldNoteCount: number;
  onToggleCollapse: (checkpointId: string, nextCollapsed: boolean) => void;
  onQuickClearGhost: (nodeId: string) => void;
  onTriggerBuild: (checkpointId: string, checkpointTitle: string) => void;
  onVerifyCheckpoint: (checkpointId: string, checkpointTitle: string) => void;
  onOpenFieldNotes: (nodeId: string) => void;
}

export type RoadmapFlowNode = Node<RoadmapCardData, "roadmapCard">;

export function RoadmapNodeCard({ data }: NodeProps<RoadmapFlowNode>): React.ReactElement {
  const {
    roadmapNode: node,
    approvalPolicy,
    isMvpRequired,
    isSelected,
    canBuildMilestone,
    pinnedFieldNoteCount,
    flaggedFieldNoteCount,
    onToggleCollapse,
    onQuickClearGhost,
    onTriggerBuild,
    onVerifyCheckpoint,
    onOpenFieldNotes,
  } = data;

  const isGhost = node.lifecycle === "ghost";
  const isArchived = node.lifecycle === "archived";
  const isCheckpoint = node.nodeType === "checkpoint" && node.checkpointMeta !== null;
  const canVerifyMilestone =
    isCheckpoint &&
    !Boolean(node.checkpointMeta?.userVerified) &&
    (node.buildState === "ready_for_test" || node.buildState === "needs_retest");
  const isPatch = node.nodeType === "patch";
  const isGoal = node.nodeType === "goal";
  const isCollapsed = Boolean(node.checkpointMeta?.collapsed);
  const blockingCreativeCount = getBlockingCreativeAssumptions(
    node,
    approvalPolicy
  ).length;
  const nonBlockingUnapprovedCount =
    (node.creativeAssumptions ?? []).filter((a) => !a.approved).length -
    blockingCreativeCount;

  const statusClass = isGhost ? "status-ghost" : `status-${node.status}`;

  // Decision 8 Spotlight Highlight class (outer glow visible even when zoomed out)
  const spotlightClass =
    !isGhost && node.buildState === "building"
      ? "spotlight-building"
      : !isGhost &&
          (node.buildState === "ready_for_test" ||
            node.buildState === "needs_retest")
        ? "spotlight-test"
        : !isGhost && node.buildState === "built"
          ? "spotlight-built"
          : "";

  const statusLabel = isGhost
    ? "GHOST • PENDING REVIEW"
    : isGoal
      ? `🏆 FINAL GOAL • ${node.status.toUpperCase()}`
      : isPatch
        ? `PATCH • ${node.status.toUpperCase()}`
        : node.status === "green"
          ? node.checkpointMeta?.userVerified
            ? "VERIFIED MILESTONE"
            : "GREEN • RESOLVED"
          : node.status === "yellow"
            ? "YELLOW • ATTENTION"
            : "RED • HARD STOP";

  const summaryText =
    isCheckpoint && isCollapsed && node.checkpointMeta?.milestoneSummary
      ? node.checkpointMeta.milestoneSummary
      : node.plainSummary;

  return (
    <div
      className={[
        "dr-node-card",
        statusClass,
        spotlightClass,
        isMvpRequired && !isGhost ? "is-mvp" : "",
        isSelected ? "is-selected" : "",
        isArchived ? "is-archived" : "",
        isCheckpoint ? "is-checkpoint" : "",
        isPatch ? "is-patch" : "",
        isGoal ? "is-goal" : "",
      ]
        .filter(Boolean)
        .join(" ")}
    >
      {!isGhost && (
        <Handle
          type="target"
          position={Position.Left}
          className="dr-handle"
        />
      )}

      <div className="dr-node-header">
        <span className={`dr-status-pill ${statusClass}`}>
          <span className="dr-status-dot" />
          {statusLabel}
        </span>

        <div className="dr-node-badges">
          {!isGhost && (
            <span className={`dr-stage-pill ${isMvpRequired ? "mvp" : "later"}`}>
              {isMvpRequired ? "MVP" : "LATER"}
            </span>
          )}
          {isGhost && (
            <button
              type="button"
              className="dr-inline-btn danger"
              title="Clear unreviewed Ghost node"
              onClick={(e) => {
                e.stopPropagation();
                onQuickClearGhost(node.id);
              }}
            >
              ✕ Clear
            </button>
          )}
        </div>
      </div>

      {node.systemGroup && (
        <div className="dr-system-branch-tag" title={`Parallel System Branch: ${node.systemGroup}`}>
          ⑂ {node.systemGroup}
        </div>
      )}

      <div className="dr-node-title">
        {isGoal && <span className="dr-goal-icon">🏆 </span>}
        {isCheckpoint && <span className="dr-cp-icon">◆ </span>}
        {isPatch && <span className="dr-patch-icon">🔧 </span>}
        {node.title}
      </div>

      <div className="dr-node-summary" title={summaryText}>
        {summaryText}
      </div>

      <div className="dr-node-footer">
        <span className="dr-node-id">{node.id}</span>

        <div className="dr-node-signals">
          {node.buildState === "building" && (
            <span className="dr-signal-pill building">⚡ Building…</span>
          )}
          {node.buildState === "ready_for_test" && (
            <span className="dr-signal-pill test">★ Test Ready</span>
          )}
          {node.buildState === "needs_retest" && (
            <span className="dr-signal-pill test">↻ Re-Test</span>
          )}
          {blockingCreativeCount > 0 && (
            <span
              className="dr-signal-pill suggest"
              title="Blocking creative default(s) awaiting your sign-off under active Strictness Policy"
            >
              🎨 {blockingCreativeCount} Default?
            </span>
          )}
          {blockingCreativeCount === 0 && nonBlockingUnapprovedCount > 0 && (
            <span
              className="dr-signal-pill edit"
              title="Minor reversible default(s) logged visibly (non-blocking under current Strictness Policy)"
            >
              🎨 {nonBlockingUnapprovedCount} Minor
            </span>
          )}
          {node.suggestedResolution && (
            <span className="dr-signal-pill suggest" title="AI suggested resolution ready for review">
              ✦ Confirm?
            </span>
          )}
          {node.pendingEdit && (
            <span className="dr-signal-pill edit" title="Pending Layer 1 edit">
              ✎ Edit
            </span>
          )}
          {node.queuedForReview && !isGhost && (
            <span className="dr-signal-pill queue" title="Queued for AI chat review">
              ● Queued
            </span>
          )}
          {pinnedFieldNoteCount > 0 && (
            <button
              type="button"
              className={`dr-inline-btn ${flaggedFieldNoteCount > 0 ? "flag-active" : ""}`}
              title="Open Field Notes & Screenshots pinned to this card"
              onClick={(e) => {
                e.stopPropagation();
                onOpenFieldNotes(node.id);
              }}
            >
              📸 {pinnedFieldNoteCount}
              {flaggedFieldNoteCount > 0 ? " 🚩" : ""}
            </button>
          )}
          {isCheckpoint && canBuildMilestone && (
            <button
              type="button"
              className="dr-inline-btn build"
              title="Start building unbuilt tasks in this milestone"
              onClick={(e) => {
                e.stopPropagation();
                onTriggerBuild(node.id, node.title);
              }}
            >
              ▶ Build
            </button>
          )}
          {canVerifyMilestone && (
            <button
              type="button"
              className="dr-inline-btn build"
              title="Verify & archive this milestone, record receipt, and save Git restore point"
              onClick={(e) => {
                e.stopPropagation();
                onVerifyCheckpoint(node.id, node.title);
              }}
            >
              ✓ Verify &amp; Archive
            </button>
          )}
          {isCheckpoint && node.checkpointMeta && (
            <button
              type="button"
              className="dr-inline-btn"
              onClick={(e) => {
                e.stopPropagation();
                onToggleCollapse(node.id, !isCollapsed);
              }}
            >
              {isCollapsed
                ? `Expand (${node.checkpointMeta.clusterNodeIds.length}) ▾`
                : "Collapse ▴"}
            </button>
          )}
        </div>
      </div>

      {!isGhost && (
        <Handle
          type="source"
          position={Position.Right}
          className="dr-handle"
        />
      )}
    </div>
  );
}
