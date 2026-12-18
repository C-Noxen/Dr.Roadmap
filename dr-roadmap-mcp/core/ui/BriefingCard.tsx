import React, { useEffect, useMemo, useState } from "react";
import {
  getDependencyImpact,
  isBlockingCreativeAssumption,
  isPrerequisiteEdge,
} from "../dag.js";
import type {
  BuildState,
  ProposedOption,
  RoadmapEdge,
  RoadmapGraph,
  RoadmapNode,
} from "../schema.js";

export interface BriefingCardProps {
  graph: RoadmapGraph;
  node: RoadmapNode;
  isMvpRequired: boolean;
  canBuildMilestone: boolean;
  canSendChatMessage: boolean;
  onClose: () => void;
  onNavigateNode: (nodeId: string) => void;
  onOpenFieldNotes: (nodeId: string) => void;
  onSelectInteractionEdge: (edge: RoadmapEdge) => void;
  onApproveCreativeAssumption: (
    nodeId: string,
    assumptionId: string,
    approved: boolean,
    updatedChoice?: string
  ) => Promise<void>;
  onDiscuss: (node: RoadmapNode, customQuestion?: string) => Promise<void>;
  onTriggerBuild: (checkpointId: string, checkpointTitle: string) => Promise<void>;
  onVerifyCheckpoint: (
    checkpointId: string,
    checkpointTitle: string,
    verificationNote?: string
  ) => Promise<void>;
  onOpenFile: (filePath: string) => Promise<void>;
  onRollbackCheckpoint: (checkpointId: string) => Promise<void>;
  onSelectOption: (nodeId: string, optionId: string) => Promise<void>;
  onProposeLayer1Edit: (nodeId: string, newSummary: string) => Promise<void>;
  onConfirmYellow: (nodeId: string, approved: boolean) => Promise<void>;
  onToggleCollapse: (checkpointId: string, nextCollapsed: boolean) => Promise<void>;
  onClearNode: (
    nodeId: string,
    forceAction?: "park" | "delete_with_edges",
    parkReason?: string
  ) => Promise<{
    requiresConfirmation?: boolean;
    affectedDownstreamIds?: string[];
    message: string;
  }>;
}

function describeBuildState(state: BuildState, isVerifiedCp: boolean): string {
  if (isVerifiedCp) return "✓ Built, Verified & Archived";
  switch (state) {
    case "building":
      return "⚡ Actively Being Coded by AI Right Now";
    case "ready_for_test":
      return "★ Code Built — Waiting on Your Test";
    case "needs_retest":
      return "↻ Needs Re-Test After Upstream Edit or Bug Fix";
    case "built":
      return "✓ Code Built on Disk";
    default:
      return "Planned Only (Not Built Yet)";
  }
}

export function BriefingCard({
  graph,
  node,
  isMvpRequired,
  canBuildMilestone,
  canSendChatMessage,
  onClose,
  onNavigateNode,
  onOpenFieldNotes,
  onSelectInteractionEdge,
  onApproveCreativeAssumption,
  onDiscuss,
  onTriggerBuild,
  onVerifyCheckpoint,
  onOpenFile,
  onRollbackCheckpoint,
  onSelectOption,
  onProposeLayer1Edit,
  onConfirmYellow,
  onToggleCollapse,
  onClearNode,
}: BriefingCardProps): React.ReactElement {
  const [layersOpen, setLayersOpen] = useState(false);
  const [showAllGreenOptions, setShowAllGreenOptions] = useState(false);
  const [draftSummary, setDraftSummary] = useState(
    node.pendingEdit?.plainSummary ?? node.plainSummary
  );
  const [quickAnswer, setQuickAnswer] = useState("");
  const [clearConfirmIds, setClearConfirmIds] = useState<string[] | null>(null);
  const [confirmingRollback, setConfirmingRollback] = useState(false);
  const [verificationNoteDraft, setVerificationNoteDraft] = useState("");
  const [creativeDrafts, setCreativeDrafts] = useState<Record<string, string>>(
    {}
  );
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setLayersOpen(false);
    setShowAllGreenOptions(false);
    setDraftSummary(node.pendingEdit?.plainSummary ?? node.plainSummary);
    setQuickAnswer("");
    setClearConfirmIds(null);
    setConfirmingRollback(false);
    setVerificationNoteDraft("");
    const nextDrafts: Record<string, string> = {};
    for (const item of node.creativeAssumptions ?? []) {
      nextDrafts[item.id] = item.proposedDefault;
    }
    setCreativeDrafts(nextDrafts);
  }, [node.id, node.plainSummary, node.pendingEdit?.plainSummary, node.creativeAssumptions]);

  const impact = useMemo(
    () => getDependencyImpact(graph, node.id),
    [graph, node.id]
  );

  const nodeTitleById = useMemo(() => {
    const map = new Map<string, string>();
    for (const n of graph.nodes) map.set(n.id, n.title);
    return map;
  }, [graph.nodes]);

  const isGhost = node.lifecycle === "ghost";
  const isCheckpoint = node.nodeType === "checkpoint" && node.checkpointMeta !== null;
  const canVerifyMilestone =
    isCheckpoint &&
    !Boolean(node.checkpointMeta?.userVerified) &&
    (node.buildState === "ready_for_test" || node.buildState === "needs_retest");
  const isPatch = node.nodeType === "patch";
  const isGoal = node.nodeType === "goal";
  const discussLabel = canSendChatMessage ? "Discuss with AI" : "Queue for AI Review";

  const pinnedNotes = useMemo(
    () => (graph.fieldNotes ?? []).filter((fn) => fn.pinnedNodeId === node.id),
    [graph.fieldNotes, node.id]
  );

  const interactionEdges = useMemo(
    () =>
      graph.edges.filter(
        (e) =>
          !isPrerequisiteEdge(e) &&
          (e.source === node.id || e.target === node.id)
      ),
    [graph.edges, node.id]
  );

  const selectedOption: ProposedOption | null =
    node.proposedOptions.find((o) => o.id === node.selectedOptionId) ?? null;

  async function runGuarded(fn: () => Promise<void>): Promise<void> {
    setBusy(true);
    try {
      await fn();
    } finally {
      setBusy(false);
    }
  }

  return (
    <aside className="dr-briefing-drawer" aria-label="Node Briefing Card">
      {/* 1. HEADER */}
      <div className="dr-bc-header">
        <div className="dr-bc-header-top">
          <div className="dr-bc-pills">
            <span
              className={`dr-status-pill ${isGhost ? "status-ghost" : `status-${node.status}`}`}
            >
              <span className="dr-status-dot" />
              {isGhost
                ? "GHOST • PENDING REVIEW"
                : isGoal
                  ? `🏆 FINAL GOAL • ${node.status.toUpperCase()}`
                  : isPatch
                    ? `PATCH • ${node.status.toUpperCase()}`
                    : node.status.toUpperCase()}
            </span>
            {node.systemGroup && (
              <span className="dr-stage-pill mvp">⑂ {node.systemGroup}</span>
            )}
            {!isGhost && (
              <span className={`dr-stage-pill ${isMvpRequired ? "mvp" : "later"}`}>
                {isMvpRequired ? "MVP REQUIRED" : "LATER STAGE"}
              </span>
            )}
            <span className="dr-node-id">{node.id}</span>
          </div>
          <button
            type="button"
            className="dr-icon-close"
            onClick={onClose}
            title="Close Briefing Card"
          >
            ✕
          </button>
        </div>

        <h2 className="dr-bc-title">
          {isGoal && "🏆 "}
          {isPatch && "🔧 "}
          {isCheckpoint && "◆ "}
          {node.title}
        </h2>

        {!isGhost && (
          <div className="dr-build-status-line">
            {describeBuildState(
              node.buildState,
              Boolean(node.checkpointMeta?.userVerified)
            )}
          </div>
        )}

        <div className="dr-bc-header-actions">
          {isCheckpoint && canBuildMilestone && (
            <button
              type="button"
              className="dr-btn success"
              disabled={busy}
              onClick={() =>
                runGuarded(() => onTriggerBuild(node.id, node.title))
              }
            >
              ▶ Build This Milestone
            </button>
          )}
          {canVerifyMilestone && (
            <button
              type="button"
              className="dr-btn success"
              disabled={busy}
              onClick={() =>
                runGuarded(() =>
                  onVerifyCheckpoint(
                    node.id,
                    node.title,
                    verificationNoteDraft.trim() || undefined
                  )
                )
              }
            >
              ✓ Verify &amp; Archive
            </button>
          )}
          <button
            type="button"
            className="dr-btn primary"
            disabled={busy}
            onClick={() => runGuarded(() => onDiscuss(node))}
          >
            ✦ {discussLabel}
          </button>
          <button
            type="button"
            className="dr-btn secondary"
            disabled={busy}
            onClick={() => onOpenFieldNotes(node.id)}
            title="Capture or view screenshots & playtest Field Notes pinned to this card"
          >
            📸 Notes ({pinnedNotes.length})
          </button>
          {isCheckpoint && node.checkpointMeta && (
            <button
              type="button"
              className="dr-btn secondary"
              disabled={busy}
              onClick={() =>
                runGuarded(() =>
                  onToggleCollapse(node.id, !node.checkpointMeta!.collapsed)
                )
              }
            >
              {node.checkpointMeta.collapsed ? "Expand Cluster ▾" : "Collapse Cluster ▴"}
            </button>
          )}
        </div>
      </div>

      <div className="dr-bc-body">
        {/* 2. STAKES & BLOCKERS (ALWAYS OPEN) */}
        <section className="dr-bc-section">
          <h3 className="dr-bc-section-label">Stakes & Blockers</h3>
          <p className="dr-bc-summary">{node.plainSummary}</p>

          {/* Bug / Patch Symptom Box */}
          {node.symptomReport && (
            <div className="dr-callout patch">
              <div className="dr-callout-title">🔧 Reported Symptom & Culprit</div>
              <p>
                <strong>What Happened:</strong>{" "}
                {node.symptomReport.observedBehavior}
              </p>
              {node.symptomReport.rootCauseSummary && (
                <p>
                  <strong>Root Cause:</strong>{" "}
                  {node.symptomReport.rootCauseSummary}
                </p>
              )}
              <div className="dr-row-actions" style={{ marginTop: 6 }}>
                <button
                  type="button"
                  className="dr-dep-chip"
                  onClick={() => onNavigateNode(node.symptomReport!.culpritNodeId)}
                >
                  ← Culprit:{" "}
                  {nodeTitleById.get(node.symptomReport.culpritNodeId) ??
                    node.symptomReport.culpritNodeId}
                </button>
                {(node.technicalSpec?.files ?? []).map((file) => (
                  <button
                    key={file}
                    type="button"
                    className="dr-file-chip"
                    onClick={() => void onOpenFile(file)}
                  >
                    📄 {file}
                  </button>
                ))}
              </div>
            </div>
          )}

          {node.blockerReason ? (
            <div className={`dr-callout ${node.status === "red" || isGhost ? "red" : "yellow"}`}>
              <strong>Why Flagged:</strong> {node.blockerReason}
            </div>
          ) : (
            <div className="dr-callout green">
              <strong>Decision Status:</strong> Resolved and compatible with current roadmap.
            </div>
          )}

          {/* Yellow-Flag AI Suggested Resolution Banner */}
          {node.status === "yellow" && node.suggestedResolution && (
            <div className="dr-callout suggest">
              <div className="dr-callout-title">
                ✦ AI Suggested Yellow-Flag Resolution
              </div>
              <p>{node.suggestedResolution.summary}</p>
              <p className="dr-muted">
                <em>Why:</em> {node.suggestedResolution.rationale}
              </p>
              <div className="dr-row-actions">
                <button
                  type="button"
                  className="dr-btn success"
                  disabled={busy}
                  onClick={() => runGuarded(() => onConfirmYellow(node.id, true))}
                >
                  ✓ Confirm & Flip to Green
                </button>
                <button
                  type="button"
                  className="dr-btn secondary"
                  disabled={busy}
                  onClick={() => runGuarded(() => onConfirmYellow(node.id, false))}
                >
                  Keep Yellow
                </button>
              </div>
            </div>
          )}

          {/* Pending Layer 1 Edit Banner */}
          {node.pendingEdit && (
            <div className="dr-callout edit">
              <div className="dr-callout-title">
                ✎ Staged Layer 1 Edit (Awaiting AI Practicality Check)
              </div>
              <p>{node.pendingEdit.plainSummary}</p>
              <button
                type="button"
                className="dr-btn secondary"
                disabled={busy}
                onClick={() =>
                  runGuarded(() =>
                    onDiscuss(
                      node,
                      `Please review my staged Layer 1 edit for practicality and downstream impact: "${node.pendingEdit!.plainSummary}"`
                    )
                  )
                }
              >
                Review Staged Edit with AI
              </button>
            </div>
          )}

          {/* Dependency Impact Chips */}
          {!isGhost && (
            <div className="dr-impact-grid">
              <div>
                <div className="dr-chip-heading">
                  Upstream Prerequisites ({impact.directUpstream.length})
                </div>
                <div className="dr-chip-list">
                  {impact.directUpstream.length === 0 ? (
                    <span className="dr-muted">None (Root step)</span>
                  ) : (
                    impact.directUpstream.map((upId) => (
                      <button
                        key={upId}
                        type="button"
                        className="dr-dep-chip"
                        onClick={() => onNavigateNode(upId)}
                      >
                        ← {nodeTitleById.get(upId) ?? upId}
                      </button>
                    ))
                  )}
                </div>
              </div>

              <div>
                <div className="dr-chip-heading">
                  Downstream Impact ({impact.allDownstream.length} total)
                </div>
                <div className="dr-chip-list">
                  {impact.directDownstream.length === 0 ? (
                    <span className="dr-muted">None</span>
                  ) : (
                    impact.directDownstream.map((downId) => (
                      <button
                        key={downId}
                        type="button"
                        className="dr-dep-chip"
                        onClick={() => onNavigateNode(downId)}
                      >
                        {nodeTitleById.get(downId) ?? downId} →
                      </button>
                    ))
                  )}
                </div>
              </div>

              {interactionEdges.length > 0 && (
                <div>
                  <div className="dr-chip-heading">
                    Cross-Branch Interactions ({interactionEdges.length})
                  </div>
                  <div className="dr-chip-list">
                    {interactionEdges.map((edge) => {
                      const peerId =
                        edge.source === node.id ? edge.target : edge.source;
                      return (
                        <button
                          key={edge.id}
                          type="button"
                          className={`dr-dep-chip ${edge.resolved ? "active" : ""}`}
                          onClick={() => onSelectInteractionEdge(edge)}
                        >
                          ⚡ {edge.resolved ? "✓" : "?"}{" "}
                          {nodeTitleById.get(peerId) ?? peerId}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Checkpoint Milestone Info + Automatic Restore Point */}
          {isCheckpoint && node.checkpointMeta && (
            <div className="dr-cp-box">
              <div className="dr-chip-heading">
                Milestone Cluster ({node.checkpointMeta.clusterNodeIds.length} nodes)
              </div>
              <p className="dr-muted">
                <strong>Acceptance Check:</strong>{" "}
                {node.checkpointMeta.acceptanceCriteria}
              </p>
              {node.checkpointMeta.milestoneSummary && (
                <p className="dr-muted" style={{ marginTop: 4 }}>
                  <strong>Archived Summary:</strong>{" "}
                  {node.checkpointMeta.milestoneSummary}
                </p>
              )}
              {node.checkpointMeta.verificationReceipt && (
                <p className="dr-muted" style={{ marginTop: 4 }}>
                  <strong>Verification Receipt:</strong>{" "}
                  <code>{node.checkpointMeta.verificationReceipt.method}</code> —{" "}
                  {node.checkpointMeta.verificationReceipt.commandOrNote}
                </p>
              )}
              {canVerifyMilestone && (
                <div style={{ marginTop: 8 }}>
                  <label className="dr-chip-heading" htmlFor="cp-verify-note">
                    Optional Playtest / Verification Note:
                  </label>
                  <input
                    id="cp-verify-note"
                    type="text"
                    placeholder="e.g. Manual playtest passed (leave blank to use default test receipt)"
                    value={verificationNoteDraft}
                    onChange={(e) => setVerificationNoteDraft(e.target.value)}
                  />
                </div>
              )}
              <div className="dr-chip-list" style={{ marginTop: 6 }}>
                {node.checkpointMeta.clusterNodeIds.map((mId) => (
                  <button
                    key={mId}
                    type="button"
                    className="dr-dep-chip"
                    onClick={() => onNavigateNode(mId)}
                  >
                    {nodeTitleById.get(mId) ?? mId}
                  </button>
                ))}
              </div>

              {node.checkpointMeta.gitTagName && (
                <div className="dr-restore-box">
                  <div className="dr-chip-heading">
                    Safety Restore Point:{" "}
                    <code>{node.checkpointMeta.gitTagName}</code>
                  </div>
                  {!confirmingRollback ? (
                    <button
                      type="button"
                      className="dr-btn secondary small"
                      disabled={busy}
                      onClick={() => setConfirmingRollback(true)}
                    >
                      ↺ Restore Product Files to This Checkpoint
                    </button>
                  ) : (
                    <div className="dr-callout yellow" style={{ marginTop: 4 }}>
                      Revert workspace code files back to{" "}
                      <strong>{node.title}</strong>? (A pre-rollback backup tag is
                      saved automatically, and your roadmap stays intact.)
                      <div className="dr-row-actions" style={{ marginTop: 6 }}>
                        <button
                          type="button"
                          className="dr-btn danger small"
                          disabled={busy}
                          onClick={() =>
                            runGuarded(async () => {
                              await onRollbackCheckpoint(node.id);
                              setConfirmingRollback(false);
                            })
                          }
                        >
                          Confirm Rollback
                        </button>
                        <button
                          type="button"
                          className="dr-btn secondary small"
                          onClick={() => setConfirmingRollback(false)}
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </section>

        {/* 2B. CREATIVE ASSUMPTIONS ([PROPOSED DEFAULT — APPROVE OR TWEAK]) */}
        {(node.creativeAssumptions ?? []).length > 0 && (
          <section className="dr-bc-section">
            <h3 className="dr-bc-section-label">
              Creative Guardrails ([Proposed Default — Approve or Tweak] • Policy:{" "}
              {(graph.approvalPolicy ?? "balanced").replace("_", " ").toUpperCase()})
            </h3>
            <p className="dr-muted">
              AI-suggested defaults stay visible here so nothing is invented in
              secret. <strong>CORE</strong> choices block builds in Balanced /
              Hands-On mode; <strong>MINOR</strong> reversible tuning defaults
              stay tweakable without blocking Balanced builds.
            </p>
            <div className="dr-options-stack">
              {(node.creativeAssumptions ?? []).map((item) => {
                const draftVal = creativeDrafts[item.id] ?? item.proposedDefault;
                const isModified =
                  draftVal.trim() !== item.proposedDefault.trim();
                const isMinor = (item.impact ?? "core") === "minor_reversible";
                const blocksNow = isBlockingCreativeAssumption(
                  item,
                  graph.approvalPolicy ?? "balanced"
                );
                return (
                  <div
                    key={item.id}
                    className={`dr-option-card ${
                      item.approved
                        ? "selected"
                        : blocksNow
                          ? "dr-creative-card"
                          : ""
                    }`}
                  >
                    <div className="dr-option-top">
                      <strong>{item.summary}</strong>
                      <div className="dr-row-actions">
                        <span
                          className={`dr-stage-pill ${isMinor ? "later" : "mvp"}`}
                          title={
                            isMinor
                              ? "Minor reversible default (tuning number, label, styling)"
                              : "Core mechanic, schema, or hard-to-reverse architectural choice"
                          }
                        >
                          {isMinor ? "MINOR" : "CORE"}
                        </span>
                        <span
                          className={`dr-stage-pill ${item.approved ? "mvp" : "later"}`}
                        >
                          {item.approved
                            ? "✓ APPROVED"
                            : blocksNow
                              ? "BLOCKS BUILD"
                              : "LOGGED DEFAULT"}
                        </span>
                      </div>
                    </div>
                    <input
                      type="text"
                      value={draftVal}
                      onChange={(e) =>
                        setCreativeDrafts((prev) => ({
                          ...prev,
                          [item.id]: e.target.value,
                        }))
                      }
                      aria-label={`Creative choice for ${item.summary}`}
                    />
                    <div className="dr-row-actions">
                      <button
                        type="button"
                        className="dr-btn success small"
                        disabled={
                          busy ||
                          !draftVal.trim() ||
                          (item.approved && !isModified)
                        }
                        onClick={() =>
                          runGuarded(() =>
                            onApproveCreativeAssumption(
                              node.id,
                              item.id,
                              true,
                              isModified ? draftVal.trim() : undefined
                            )
                          )
                        }
                      >
                        {isModified
                          ? "✓ Save Tweak & Approve"
                          : item.approved
                            ? "✓ Approved"
                            : "✓ Approve Default"}
                      </button>
                      {item.approved && (
                        <button
                          type="button"
                          className="dr-btn secondary small"
                          disabled={busy}
                          onClick={() =>
                            runGuarded(() =>
                              onApproveCreativeAssumption(
                                node.id,
                                item.id,
                                false
                              )
                            )
                          }
                        >
                          Unapprove
                        </button>
                      )}
                      <button
                        type="button"
                        className="dr-btn secondary small"
                        disabled={busy}
                        onClick={() =>
                          runGuarded(() =>
                            onDiscuss(
                              node,
                              `Let's discuss alternatives for the creative assumption "${item.summary}" (proposed default: "${item.proposedDefault}").`
                            )
                          )
                        }
                      >
                        Discuss with AI
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {/* 3. PROPOSED OPTIONS / BLOCKING QUESTION (DIRECTLY UNDERNEATH) */}
        <section className="dr-bc-section">
          <h3 className="dr-bc-section-label">
            {isGhost
              ? "Concept Review Gate"
              : node.proposedOptions.length > 0
                ? "Proposed Solutions & Trade-Offs"
                : "Decision Status"}
          </h3>

          {isGhost ? (
            <div className="dr-ghost-gate">
              <p className="dr-muted">
                This idea is saved safely as a dashed <strong>Ghost Node</strong>{" "}
                and cannot affect the build until the AI checks it for future
                roadblocks.
              </p>
              <div className="dr-row-actions">
                <button
                  type="button"
                  className="dr-btn primary"
                  disabled={busy}
                  onClick={() => runGuarded(() => onDiscuss(node))}
                >
                  ✦ Run AI Practicality Check
                </button>
                <button
                  type="button"
                  className="dr-btn danger"
                  disabled={busy}
                  onClick={() =>
                    runGuarded(async () => {
                      await onClearNode(node.id);
                      onClose();
                    })
                  }
                >
                  ✕ Clear Ghost Node
                </button>
              </div>
            </div>
          ) : node.proposedOptions.length > 0 ? (
            <div className="dr-options-stack">
              {node.status === "green" && selectedOption && !showAllGreenOptions ? (
                <div className="dr-option-card selected">
                  <div className="dr-option-top">
                    <strong>✓ Chosen: {selectedOption.title}</strong>
                  </div>
                  <p>{selectedOption.summary}</p>
                  <button
                    type="button"
                    className="dr-btn secondary small"
                    onClick={() => setShowAllGreenOptions(true)}
                  >
                    Review All Options / Change Decision ▾
                  </button>
                </div>
              ) : (
                node.proposedOptions.map((opt) => {
                  const isChosen = opt.id === node.selectedOptionId;
                  return (
                    <div
                      key={opt.id}
                      className={`dr-option-card ${isChosen ? "selected" : ""}`}
                    >
                      <div className="dr-option-top">
                        <strong>
                          {isChosen ? "✓ " : ""}
                          {opt.title}
                        </strong>
                        {isChosen && <span className="dr-chosen-tag">Selected</span>}
                      </div>
                      <p>{opt.summary}</p>

                      {opt.pros.length > 0 && (
                        <div className="dr-tradeoff pros">
                          <strong>Pros:</strong> {opt.pros.join(" • ")}
                        </div>
                      )}
                      {opt.cons.length > 0 && (
                        <div className="dr-tradeoff cons">
                          <strong>Cons:</strong> {opt.cons.join(" • ")}
                        </div>
                      )}
                      {opt.compromises.length > 0 && (
                        <div className="dr-tradeoff comp">
                          <strong>Compromises:</strong> {opt.compromises.join(" • ")}
                        </div>
                      )}

                      <div className="dr-row-actions">
                        <button
                          type="button"
                          className="dr-btn primary small"
                          disabled={busy || isChosen}
                          onClick={() =>
                            runGuarded(() => onSelectOption(node.id, opt.id))
                          }
                        >
                          {isChosen ? "Selected" : "Select Option"}
                        </button>
                        <button
                          type="button"
                          className="dr-btn secondary small"
                          disabled={busy}
                          onClick={() =>
                            runGuarded(() =>
                              onDiscuss(
                                node,
                                `Can you explain the trade-offs of option "${opt.title}" in more depth before I choose?`
                              )
                            )
                          }
                        >
                          Ask AI
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          ) : node.status === "red" ? (
            <div className="dr-blocking-q">
              <p>
                <strong>Open Question:</strong>{" "}
                {node.blockingQuestion ??
                  "More context is needed before proposing architectural options."}
              </p>
              <div className="dr-quick-reply">
                <input
                  type="text"
                  value={quickAnswer}
                  onChange={(e) => setQuickAnswer(e.target.value)}
                  placeholder="Type your answer or thought to discuss…"
                />
                <button
                  type="button"
                  className="dr-btn primary small"
                  disabled={busy}
                  onClick={() =>
                    runGuarded(async () => {
                      await onDiscuss(node, quickAnswer.trim() || undefined);
                      setQuickAnswer("");
                    })
                  }
                >
                  Send
                </button>
              </div>
            </div>
          ) : (
            <p className="dr-muted">
              No pending option choices required for this node right now.
            </p>
          )}
        </section>

        {/* 4. EDIT & TECHNICAL LAYERS (COLLAPSED BY DEFAULT) */}
        <section className="dr-bc-section">
          <button
            type="button"
            className="dr-accordion-toggle"
            onClick={() => setLayersOpen((v) => !v)}
            aria-expanded={layersOpen}
          >
            <span>{layersOpen ? "▾" : "▸"} Edit & Technical Layers</span>
            <span className="dr-muted">
              Layer 1 & Direct Code ({node.technicalSpec?.files.length ?? 0} files)
            </span>
          </button>

          {layersOpen && (
            <div className="dr-layers-panel">
              <div className="dr-layer-block">
                <label className="dr-chip-heading" htmlFor="layer1-editor">
                  Layer 1 — Plain English Goal (Safe Review Gate)
                </label>
                <textarea
                  id="layer1-editor"
                  rows={3}
                  value={draftSummary}
                  onChange={(e) => setDraftSummary(e.target.value)}
                />
                <div className="dr-row-actions">
                  <button
                    type="button"
                    className="dr-btn secondary small"
                    disabled={
                      busy ||
                      !draftSummary.trim() ||
                      draftSummary.trim() === node.plainSummary.trim()
                    }
                    onClick={() =>
                      runGuarded(() =>
                        onProposeLayer1Edit(node.id, draftSummary.trim())
                      )
                    }
                  >
                    {isGhost
                      ? "Save Ghost Summary"
                      : "Stage Layer 1 Edit for AI Review"}
                  </button>
                </div>
              </div>

              <div className="dr-layer-block">
                <div className="dr-chip-heading">
                  Layer 2 — Technical Spec & Direct Code File Access
                </div>
                {node.technicalSpec ? (
                  <div className="dr-tech-spec">
                    <div>
                      <strong>Architecture:</strong> {node.technicalSpec.architecture}
                    </div>
                    <div>
                      <strong>Interfaces:</strong> {node.technicalSpec.interfaces}
                    </div>
                    {node.technicalSpec.sanityCheck && (
                      <div>
                        <strong>Sanity Check:</strong>{" "}
                        <code>{node.technicalSpec.sanityCheck}</code>
                      </div>
                    )}
                    <div style={{ marginTop: 4 }}>
                      <strong>Owned Product Files (Click to Open in Editor):</strong>
                      {node.technicalSpec.files.length > 0 ? (
                        <div className="dr-chip-list" style={{ marginTop: 5 }}>
                          {node.technicalSpec.files.map((file) => {
                            const ownedSyms =
                              node.technicalSpec?.fileOwnership?.[file];
                            return (
                              <button
                                key={file}
                                type="button"
                                className="dr-file-chip"
                                title={`Open ${file} in Antigravity editor`}
                                onClick={() => void onOpenFile(file)}
                              >
                                📄 {file}
                                {ownedSyms && ownedSyms.length > 0
                                  ? ` (${ownedSyms.join(", ")})`
                                  : ""}
                              </button>
                            );
                          })}
                        </div>
                      ) : (
                        <span className="dr-muted"> TBD (recorded on build)</span>
                      )}
                    </div>
                  </div>
                ) : (
                  <p className="dr-muted">
                    Technical specification and owned file links will populate as
                    decisions lock in and code is built.
                  </p>
                )}
              </div>

              {/* Node Clear / Parking Lot Safety Gate */}
              <div className="dr-layer-block dr-danger-zone">
                <div className="dr-chip-heading">Node Cleanup & Scope Parking</div>
                {!clearConfirmIds ? (
                  <div className="dr-row-actions">
                    {!isGhost && (
                      <button
                        type="button"
                        className="dr-btn secondary small"
                        disabled={busy}
                        onClick={() =>
                          runGuarded(async () => {
                            await onClearNode(
                              node.id,
                              "park",
                              "Parked by user from Briefing Card."
                            );
                            onClose();
                          })
                        }
                      >
                        Move to Scope Parking Lot
                      </button>
                    )}
                    <button
                      type="button"
                      className="dr-btn danger small"
                      disabled={busy}
                      onClick={() =>
                        runGuarded(async () => {
                          const res = await onClearNode(node.id);
                          if (res.requiresConfirmation) {
                            setClearConfirmIds(res.affectedDownstreamIds ?? []);
                          } else {
                            onClose();
                          }
                        })
                      }
                    >
                      Clear / Delete Node
                    </button>
                  </div>
                ) : (
                  <div className="dr-callout red">
                    <strong>Downstream Dependency Warning:</strong>{" "}
                    {clearConfirmIds.length} node(s) depend on this (
                    {clearConfirmIds.join(", ")}).
                    <div className="dr-row-actions" style={{ marginTop: 8 }}>
                      <button
                        type="button"
                        className="dr-btn secondary small"
                        disabled={busy}
                        onClick={() =>
                          runGuarded(async () => {
                            await onClearNode(
                              node.id,
                              "park",
                              "Moved to Scope Parking Lot after dependency warning."
                            );
                            onClose();
                          })
                        }
                      >
                        Park in Parking Lot (Safer)
                      </button>
                      <button
                        type="button"
                        className="dr-btn danger small"
                        disabled={busy}
                        onClick={() =>
                          runGuarded(async () => {
                            await onClearNode(node.id, "delete_with_edges");
                            onClose();
                          })
                        }
                      >
                        Delete Anyway
                      </button>
                      <button
                        type="button"
                        className="dr-btn secondary small"
                        onClick={() => setClearConfirmIds(null)}
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}
        </section>
      </div>
    </aside>
  );
}
