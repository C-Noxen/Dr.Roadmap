import React, { useCallback, useEffect, useMemo, useState } from "react";
import type {
  RoadmapHostBridge,
  RoadmapViewPayload,
} from "../../bridge/hostBridge.js";
import type {
  ApprovalPolicy,
  NodePosition,
  RoadmapEdge,
  RoadmapNode,
} from "../schema.js";
import { BriefingCard } from "./BriefingCard.js";
import { FieldNotesDrawer } from "./FieldNotesDrawer.js";
import { canTriggerCheckpointBuild, GraphCanvas } from "./GraphCanvas.js";
import { WelcomeOverlay } from "./WelcomeOverlay.js";

export interface RoadmapAppProps {
  bridge: RoadmapHostBridge;
}

type ActivePopover =
  | "none"
  | "intake"
  | "symptom"
  | "project"
  | "parking"
  | "constraints"
  | "linearity"
  | "interaction"
  | "policy";

export function RoadmapApp({ bridge }: RoadmapAppProps): React.ReactElement {
  const [payload, setPayload] = useState<RoadmapViewPayload | null>(null);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [activePopover, setActivePopover] = useState<ActivePopover>("none");
  const [dismissedWelcome, setDismissedWelcome] = useState(false);
  const [windowProjectConfirmed, setWindowProjectConfirmed] = useState(false);

  // Concept Intake inputs
  const [conceptTitle, setConceptTitle] = useState("");
  const [conceptSummary, setConceptSummary] = useState("");

  // Symptom / Bug Finder inputs
  const [symptomText, setSymptomText] = useState("");
  const [crashSnippet, setCrashSnippet] = useState("");

  // Project Switcher input
  const [customFolderInput, setCustomFolderInput] = useState("");

  // Field Notes drawer & Cross-Branch Interaction edge popover state
  const [fieldNotesDrawer, setFieldNotesDrawer] = useState<{
    open: boolean;
    pinnedNodeId: string | null;
  }>({ open: false, pinnedNodeId: null });
  const [selectedInteractionEdgeId, setSelectedInteractionEdgeId] = useState<
    string | null
  >(null);
  const [interactionResolutionDraft, setInteractionResolutionDraft] =
    useState("");

  const [banner, setBanner] = useState<string | null>(null);
  const [autoArrangeTrigger, setAutoArrangeTrigger] = useState(0);
  const [focusRequest, setFocusRequest] = useState<{
    nodeId: string;
    seq: number;
  } | null>(null);

  useEffect(() => {
    bridge
      .connect({
        onPayload(next) {
          setPayload((prev) => {
            // Avoid unnecessary React Flow re-renders during background polling when nothing changed
            if (
              prev &&
              prev.workspacePath === next.workspacePath &&
              prev.graph.updatedAt === next.graph.updatedAt &&
              prev.recentWorkspaces.length === next.recentWorkspaces.length
            ) {
              return prev;
            }
            return next;
          });
          if (!next.launchedWithoutWorkspaceArg) {
            setWindowProjectConfirmed(true);
          }
          if (next.graph.nodes.length > 0) {
            setDismissedWelcome(false);
          }
        },
        onError(msg) {
          setBanner(`Error: ${msg}`);
        },
      })
      .catch((err: unknown) => {
        setBanner(
          `Failed to connect bridge: ${
            err instanceof Error ? err.message : String(err)
          }`
        );
      });
  }, [bridge]);

  // Lightweight 2.5s auto-sync so live AI build spotlight transitions show up in real time without clicking Refresh
  useEffect(() => {
    if (!windowProjectConfirmed) return;
    const interval = setInterval(() => {
      void bridge.refresh().catch(() => undefined);
    }, 2500);
    return () => clearInterval(interval);
  }, [bridge, windowProjectConfirmed]);

  useEffect(() => {
    if (!banner || banner.startsWith("Error:")) return;
    const timer = setTimeout(() => setBanner(null), 5500);
    return () => clearTimeout(timer);
  }, [banner]);

  const selectedNode: RoadmapNode | null = useMemo(() => {
    if (!payload || !selectedNodeId) return null;
    return payload.graph.nodes.find((n) => n.id === selectedNodeId) ?? null;
  }, [payload, selectedNodeId]);

  const selectedInteractionEdge: RoadmapEdge | null = useMemo(() => {
    if (!payload || !selectedInteractionEdgeId) return null;
    return (
      payload.graph.edges.find((e) => e.id === selectedInteractionEdgeId) ??
      null
    );
  }, [payload, selectedInteractionEdgeId]);

  const handleOpenInteractionEdge = useCallback((edge: RoadmapEdge) => {
    setSelectedInteractionEdgeId(edge.id);
    setInteractionResolutionDraft(edge.resolutionSummary ?? "");
    setActivePopover("interaction");
  }, []);

  const handleOpenFieldNotes = useCallback((nodeId?: string | null) => {
    setSelectedNodeId(null);
    setFieldNotesDrawer({
      open: true,
      pinnedNodeId: nodeId ?? null,
    });
  }, []);

  const mvpSet = useMemo(
    () => new Set(payload?.mvpAnalysis.requiredNodeIds ?? []),
    [payload?.mvpAnalysis.requiredNodeIds]
  );

  const togglePopover = (target: ActivePopover): void => {
    setActivePopover((cur) => (cur === target ? "none" : target));
  };

  const handleSavePositions = useCallback(
    async (positions: Record<string, NodePosition>) => {
      await bridge.savePositions(positions);
    },
    [bridge]
  );

  const handleToggleCollapse = useCallback(
    async (checkpointId: string, nextCollapsed: boolean) => {
      await bridge.setCheckpointCollapsed(checkpointId, nextCollapsed);
      setBanner(
        `${nextCollapsed ? "Collapsed" : "Expanded"} milestone ${checkpointId}.`
      );
    },
    [bridge]
  );

  const handleQuickClearGhost = useCallback(
    async (nodeId: string) => {
      const res = await bridge.clearNode(nodeId);
      if (selectedNodeId === nodeId) setSelectedNodeId(null);
      setBanner(res.clearResult.message);
    },
    [bridge, selectedNodeId]
  );

  const handleTriggerBuild = useCallback(
    async (checkpointId: string, checkpointTitle: string) => {
      const res = await bridge.triggerMilestoneBuild(
        checkpointId,
        checkpointTitle
      );
      setBanner(
        res.mode === "sent_to_chat"
          ? `Started building "${checkpointTitle}" — watch the pulsing blue spotlight!`
          : `Activated build state for "${checkpointTitle}" and copied chat build prompt.`
      );
    },
    [bridge]
  );

  const handleVerifyCheckpoint = useCallback(
    async (
      checkpointId: string,
      checkpointTitle: string,
      verificationNote?: string
    ) => {
      await bridge.verifyAndArchiveCheckpoint(
        checkpointId,
        undefined,
        verificationNote
      );
      setBanner(
        `Verified & archived "${checkpointTitle}" (saved receipt + Git restore point)!`
      );
    },
    [bridge]
  );

  const handleOpenFile = useCallback(
    async (filePath: string) => {
      const res = await bridge.openFileInEditor(filePath);
      setBanner(
        res.openedInPane
          ? `Opened ${filePath} in Antigravity editor.`
          : `Copied file path to clipboard: ${res.fullPath}`
      );
    },
    [bridge]
  );

  const handleNavigateNode = useCallback(
    async (targetId: string) => {
      if (!payload) return;
      const parentCp = payload.graph.nodes.find(
        (n) =>
          n.nodeType === "checkpoint" &&
          n.checkpointMeta?.collapsed &&
          n.checkpointMeta.clusterNodeIds.includes(targetId)
      );
      if (parentCp) {
        await bridge.setCheckpointCollapsed(parentCp.id, false);
      }
      setSelectedNodeId(targetId);
    },
    [bridge, payload]
  );

  const handleSubmitConcept = async (andDiscuss: boolean): Promise<void> => {
    if (!conceptTitle.trim() || !conceptSummary.trim()) return;
    const title = conceptTitle.trim();
    const summary = conceptSummary.trim();
    setConceptTitle("");
    setConceptSummary("");
    setActivePopover("none");

    const nextPayload = await bridge.submitGhostConcept(title, summary);
    const created = nextPayload.graph.nodes.find(
      (n) => n.lifecycle === "ghost" && n.title === title
    );
    if (created) {
      setSelectedNodeId(created.id);
      if (andDiscuss) {
        const res = await bridge.discussNodeWithAI(created);
        setBanner(
          res.mode === "sent_to_chat"
            ? `Saved Ghost "${title}" and sent to AI chat for practicality review.`
            : `Saved Ghost "${title}" and queued for AI review on disk.`
        );
        return;
      }
    }
    setBanner(`Saved "${title}" as a dashed Ghost Node on the canvas.`);
  };

  const handleReportSymptom = async (): Promise<void> => {
    if (!symptomText.trim()) return;
    const symptom = symptomText.trim();
    const crash = crashSnippet.trim() || undefined;
    setSymptomText("");
    setCrashSnippet("");
    setActivePopover("none");

    const res = await bridge.reportSymptomToAI(symptom, crash);
    setBanner(
      res.mode === "sent_to_chat"
        ? "Sent symptom report to AI chat to trace the culprit card & branch a Patch node."
        : "Copied symptom diagnostic prompt — paste into your next Antigravity chat!"
    );
  };

  const handleSwitchWorkspace = async (
    targetPath: string,
    vaultRelPath?: string | null
  ): Promise<void> => {
    if (!targetPath.trim()) return;
    await bridge.switchWorkspace(targetPath.trim(), vaultRelPath);
    setWindowProjectConfirmed(true);
    setSelectedNodeId(null);
    setDismissedWelcome(false);
    setCustomFolderInput("");
    setActivePopover("none");
    setBanner(`Opened project folder: ${targetPath.trim()}`);
  };

  if (!payload) {
    return (
      <div className="dr-loading-screen">
        <div className="dr-spinner" />
        <div>Loading Dr. Roadmap from <code>.dr-roadmap/graph.json</code>…</div>
        {banner && <div className="dr-banner">{banner}</div>}
      </div>
    );
  }

  const ghostCount = payload.graph.nodes.filter(
    (n) => n.lifecycle === "ghost"
  ).length;
  const openFieldNotesCount = (payload.graph.fieldNotes ?? []).filter(
    (fn) => fn.status === "open"
  ).length;
  const flaggedFieldNotesCount = (payload.graph.fieldNotes ?? []).filter(
    (fn) => fn.status === "open" && fn.flaggedForNextTurn
  ).length;
  const canChat = bridge.canSendChatMessage();
  const enforcementMode = payload.graph.enforcementMode ?? "strict_gate";
  const phaseMode = payload.graph.phaseMode ?? "build_maintenance";
  const approvalPolicy = payload.graph.approvalPolicy ?? "balanced";
  const policyLabel =
    approvalPolicy === "hands_on"
      ? "Hands-On"
      : approvalPolicy === "fast_prototype"
        ? "Fast Proto"
        : "Balanced";
  const candidates = payload.candidateWorkspaces ?? [];
  const showWindowChooser =
    Boolean(payload.launchedWithoutWorkspaceArg) &&
    !windowProjectConfirmed &&
    candidates.length > 1;
  const showWelcome =
    !showWindowChooser && payload.graph.nodes.length === 0 && !dismissedWelcome;
  const pc = payload.graph.platformConstraints;

  return (
    <div className="dr-root">
      {/* TOP TOOLBAR */}
      <header className="dr-toolbar">
        <div className="dr-toolbar-left">
          <div className="dr-brand">
            <span className="dr-brand-dot" />
            <strong>{payload.graph.projectName}</strong>
            <button
              type="button"
              className="dr-btn secondary small"
              onClick={() => togglePopover("project")}
              title="Switch active Dev project folder or Obsidian mirror vault"
            >
              📁 Switch Project
            </button>
            {pc && (
              <button
                type="button"
                className="dr-btn secondary small"
                onClick={() => togglePopover("constraints")}
                title="View verified target-platform constraints"
              >
                🛡 {pc.targetPlatform}
              </button>
            )}
            <button
              type="button"
              className={`dr-btn small ${
                enforcementMode === "strict_gate"
                  ? "dr-gate-strict"
                  : "dr-gate-quick"
              }`}
              title={
                enforcementMode === "strict_gate"
                  ? "Strict Gate ON (blocks unapproved code edits unless a card is 'building'). Click to unlock Quick Edit."
                  : "Quick Edit UNLOCKED (ad-hoc code edits allowed). Click to lock Strict Gate back on."
              }
              onClick={async () => {
                const nextMode =
                  enforcementMode === "strict_gate"
                    ? "quick_edit"
                    : "strict_gate";
                await bridge.setEnforcementMode(nextMode);
                setBanner(
                  nextMode === "quick_edit"
                    ? "Unlocked Quick Edit mode — ad-hoc code edits allowed until you lock Strict Gate back on."
                    : "Locked Strict Gate — code edits now require an approved 'building' card."
                );
              }}
            >
              {enforcementMode === "strict_gate"
                ? "🔒 Gate: Strict"
                : "🔓 Quick Edit"}
            </button>
            <button
              type="button"
              className={`dr-btn small ${
                phaseMode === "planning"
                  ? "dr-phase-planning"
                  : "dr-phase-build"
              }`}
              title={
                phaseMode === "planning"
                  ? "Planning Phase (new feature ideas get staged on the visual Ghost lane). Click to switch to Build / Maintenance."
                  : "Build / Maintenance Phase (active coding or side repo chores without forced graphing). Click to switch to Planning."
              }
              onClick={async () => {
                const nextPhase =
                  phaseMode === "planning"
                    ? "build_maintenance"
                    : "planning";
                await bridge.setPhaseMode(nextPhase);
                setBanner(
                  nextPhase === "planning"
                    ? "Switched to 🧭 Planning Phase — new feature discussions will be staged on the visual graph."
                    : "Switched to ⚡ Build / Maintenance Phase — active coding & side chores without forced re-graphing."
                );
              }}
            >
              {phaseMode === "planning"
                ? "🧭 Phase: Planning"
                : "⚡ Phase: Build / Maint."}
            </button>
            <button
              type="button"
              className="dr-btn secondary small"
              onClick={() => togglePopover("policy")}
              title="3-Stop Creative Approval Strictness Dial (Hands-On / Balanced / Fast Prototype)"
            >
              ⚙ Policy: {policyLabel}
            </button>
          </div>
          <span className="dr-workspace-label" title={payload.workspacePath}>
            {payload.workspacePath} •{" "}
            {canChat ? "Live Chat Connected" : "Start a chat to connect live"}
          </span>
        </div>

        <div className="dr-toolbar-stats">
          <span className="dr-stat red" title="Red Hard-Stop Blockers on MVP path">
            Red: {payload.mvpAnalysis.hardBlockerIds.length}
          </span>
          <span className="dr-stat yellow" title="Yellow Attention Flags on MVP path">
            Yellow: {payload.mvpAnalysis.yellowAttentionIds.length}
          </span>
          {payload.mvpAnalysis.activelyBuildingIds.length > 0 && (() => {
            const activeId = payload.mvpAnalysis.activelyBuildingIds[0];
            const activeNode = payload.graph.nodes.find((n) => n.id === activeId);
            return (
              <button
                type="button"
                className="dr-stat building"
                style={{ cursor: "pointer" }}
                title="Click to jump straight to the card currently being built"
                onClick={() => {
                  void handleNavigateNode(activeId);
                  setFocusRequest((prev) => ({
                    nodeId: activeId,
                    seq: (prev?.seq ?? 0) + 1,
                  }));
                }}
              >
                📍 ⚡ Building: {activeNode ? activeNode.title : activeId} (Jump)
              </button>
            );
          })()}
          {payload.mvpAnalysis.awaitingUserTestIds.length > 0 && (() => {
            const testId = payload.mvpAnalysis.awaitingUserTestIds[0];
            const testNode = payload.graph.nodes.find((n) => n.id === testId);
            return (
              <button
                type="button"
                className="dr-stat test"
                style={{ cursor: "pointer" }}
                title="Click to jump straight to the Checkpoint waiting on your test"
                onClick={() => {
                  void handleNavigateNode(testId);
                  setFocusRequest((prev) => ({
                    nodeId: testId,
                    seq: (prev?.seq ?? 0) + 1,
                  }));
                }}
              >
                📍 ★ Test Ready: {testNode ? testNode.title : testId} (Jump)
              </button>
            );
          })()}
          <span className="dr-stat green" title="Committed Green nodes ready to build">
            Ready: {payload.mvpAnalysis.readyToBuildIds.length}
          </span>
          {ghostCount > 0 && (
            <span className="dr-stat ghost" title="Unreviewed Ghost Concepts">
              Ghost: {ghostCount}
            </span>
          )}
          {payload.mvpAnalysis.linearityWarning && (
            <button
              type="button"
              className="dr-stat yellow"
              style={{ cursor: "pointer" }}
              title={payload.mvpAnalysis.linearityWarning}
              onClick={() => togglePopover("linearity")}
            >
              ⚠ 1D Chain?
            </button>
          )}
          {payload.graph.parkingLot.length > 0 && (
            <button
              type="button"
              className="dr-btn secondary small"
              onClick={() => togglePopover("parking")}
            >
              Parked ({payload.graph.parkingLot.length})
            </button>
          )}
        </div>

        <div className="dr-toolbar-actions">
          <button
            type="button"
            className="dr-btn primary small"
            onClick={() => togglePopover("intake")}
          >
            + New Concept
          </button>
          <button
            type="button"
            className={`dr-btn secondary small ${flaggedFieldNotesCount > 0 ? "dr-btn-flagged" : ""}`}
            onClick={() =>
              setFieldNotesDrawer((prev) => ({
                open: !prev.open,
                pinnedNodeId: null,
              }))
            }
            title="Capture screenshots (Ctrl+V) & playtest Field Notes quietly without interrupting chat"
          >
            📸 Field Notes
            {openFieldNotesCount > 0 ? ` (${openFieldNotesCount})` : ""}
            {flaggedFieldNotesCount > 0 ? ` • 🚩 ${flaggedFieldNotesCount}` : ""}
          </button>
          <button
            type="button"
            className="dr-btn secondary small"
            onClick={() => togglePopover("symptom")}
            title="Describe a bug, crash, or behavior to trace the responsible card"
          >
            🔧 Report Bug / Find Feature
          </button>
          <button
            type="button"
            className="dr-btn secondary small"
            onClick={() => {
              setAutoArrangeTrigger((c) => c + 1);
              setBanner("Auto-arranged graph and saved positions.");
            }}
          >
            Auto-Arrange
          </button>
          <button
            type="button"
            className="dr-btn secondary small"
            onClick={() => void bridge.refresh()}
          >
            Refresh
          </button>
        </div>
      </header>

      {/* FLOATING BANNER */}
      {banner && (
        <div className="dr-floating-toast" role="status">
          <span>{banner}</span>
          <button
            type="button"
            className="dr-toast-close"
            onClick={() => setBanner(null)}
          >
            ✕
          </button>
        </div>
      )}

      {/* PROJECT SWITCHER POPOVER */}
      {activePopover === "project" && (
        <div className="dr-popover">
          <div className="dr-popover-header">
            <strong>Switch or Start New Project Folder</strong>
            <button
              type="button"
              className="dr-icon-close"
              onClick={() => setActivePopover("none")}
            >
              ✕
            </button>
          </div>
          <p className="dr-muted">
            Point Dr. Roadmap at any <code>Dev/&lt;Project&gt;</code> folder
            (e.g., containing your rough Obsidian vault notes).
          </p>
          <div className="dr-quick-reply">
            <input
              type="text"
              placeholder="C:\Dev\MyProject or ~/dev/my-project"
              value={customFolderInput}
              onChange={(e) => setCustomFolderInput(e.target.value)}
            />
            <button
              type="button"
              className="dr-btn primary small"
              disabled={!customFolderInput.trim()}
              onClick={() => void handleSwitchWorkspace(customFolderInput)}
            >
              Open
            </button>
          </div>

          {candidates.length > 0 ? (
            <div>
              <span className="dr-chip-heading">
                Discovered Project & Obsidian Folders (Newest First)
              </span>
              <div className="dr-parking-list">
                {candidates.map((cand) => {
                  const isCurrent =
                    cand.workspacePath.toLowerCase() ===
                    payload.workspacePath.toLowerCase();
                  return (
                    <button
                      key={cand.workspacePath}
                      type="button"
                      className={`dr-workspace-item ${isCurrent ? "active" : ""}`}
                      onClick={() =>
                        void handleSwitchWorkspace(cand.workspacePath)
                      }
                    >
                      <div
                        style={{
                          display: "flex",
                          justifyContent: "space-between",
                          gap: 8,
                          marginBottom: 2,
                        }}
                      >
                        <strong>
                          {isCurrent ? "✓ " : ""}
                          {cand.name}
                        </strong>
                        <span className="dr-muted">
                          {cand.hasRoadmap
                            ? "Existing Roadmap"
                            : `New • ${cand.noteCount} note${cand.noteCount === 1 ? "" : "s"}`}
                        </span>
                      </div>
                      <div className="dr-node-id">{cand.workspacePath}</div>
                    </button>
                  );
                })}
              </div>
            </div>
          ) : (
            payload.recentWorkspaces.length > 0 && (
              <div>
                <span className="dr-chip-heading">Recent Project Folders</span>
                <div className="dr-parking-list">
                  {payload.recentWorkspaces.map((ws) => {
                    const isCurrent =
                      ws.toLowerCase() === payload.workspacePath.toLowerCase();
                    return (
                      <button
                        key={ws}
                        type="button"
                        className={`dr-workspace-item ${isCurrent ? "active" : ""}`}
                        onClick={() => void handleSwitchWorkspace(ws)}
                      >
                        {isCurrent ? "✓ " : ""}
                        {ws}
                      </button>
                    );
                  })}
                </div>
              </div>
            )
          )}

          {(payload.obsidianScan?.obsidianVaultRelPaths.length ?? 0) > 1 && (
            <div>
              <span className="dr-chip-heading">Active Obsidian Mirror Vault</span>
              <div className="dr-chip-list">
                {payload.obsidianScan!.obsidianVaultRelPaths.map((v) => {
                  const activeVault =
                    payload.graph.obsidianVaultRelPath ??
                    payload.obsidianScan?.recommendedVaultRelPath;
                  return (
                    <button
                      key={v}
                      type="button"
                      className={`dr-dep-chip ${activeVault === v ? "active" : ""}`}
                      onClick={() =>
                        void handleSwitchWorkspace(payload.workspacePath, v)
                      }
                    >
                      {activeVault === v ? "✓ " : ""}
                      {v}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {/* PLATFORM CONSTRAINTS POPOVER */}
      {activePopover === "constraints" && pc && (
        <div className="dr-popover">
          <div className="dr-popover-header">
            <strong>🛡 Platform Reality Check: {pc.targetPlatform}</strong>
            <button
              type="button"
              className="dr-icon-close"
              onClick={() => setActivePopover("none")}
            >
              ✕
            </button>
          </div>
          <div className="dr-parking-list">
            <div className="dr-parking-item">
              <strong>Verified Capabilities</strong>
              {pc.verifiedFacts.map((f, i) => (
                <p key={i}>• {f}</p>
              ))}
            </div>
            <div className="dr-parking-item">
              <strong>Hard Engine / API Limits</strong>
              {pc.hardLimits.map((l, i) => (
                <p key={i}>• {l}</p>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* CONCEPT INTAKE POPOVER */}
      {activePopover === "intake" && (
        <div className="dr-popover">
          <div className="dr-popover-header">
            <strong>Submit New Concept (Ghost Staging)</strong>
            <button
              type="button"
              className="dr-icon-close"
              onClick={() => setActivePopover("none")}
            >
              ✕
            </button>
          </div>
          <p className="dr-muted">
            Saves immediately as an unlinked Ghost Node so the AI checks
            practicality and roadblocks before modifying the committed design.
          </p>
          <input
            type="text"
            placeholder="Short concept title…"
            value={conceptTitle}
            onChange={(e) => setConceptTitle(e.target.value)}
          />
          <textarea
            rows={3}
            placeholder="Describe what you want in plain English…"
            value={conceptSummary}
            onChange={(e) => setConceptSummary(e.target.value)}
          />
          <div className="dr-row-actions">
            <button
              type="button"
              className="dr-btn primary small"
              disabled={!conceptTitle.trim() || !conceptSummary.trim()}
              onClick={() => void handleSubmitConcept(true)}
            >
              ✦ Save & Review with AI
            </button>
            <button
              type="button"
              className="dr-btn secondary small"
              disabled={!conceptTitle.trim() || !conceptSummary.trim()}
              onClick={() => void handleSubmitConcept(false)}
            >
              Save Ghost Only
            </button>
          </div>
        </div>
      )}

      {/* SYMPTOM / BUG FINDER POPOVER */}
      {activePopover === "symptom" && (
        <div className="dr-popover">
          <div className="dr-popover-header">
            <strong>🔧 Report Bug or Find What to Edit</strong>
            <button
              type="button"
              className="dr-icon-close"
              onClick={() => setActivePopover("none")}
            >
              ✕
            </button>
          </div>
          <p className="dr-muted">
            Describe what&apos;s happening in plain English (no need to know file
            or card names). The AI will spotlight the culprit card, attach a
            Patch card, and flag downstream tests.
          </p>
          <textarea
            rows={3}
            placeholder='e.g. "When I order wood gathering, dwarves walk across the map instead of picking the closest tree"'
            value={symptomText}
            onChange={(e) => setSymptomText(e.target.value)}
          />
          <textarea
            rows={2}
            placeholder="Optional: paste any crash message or log snippet…"
            value={crashSnippet}
            onChange={(e) => setCrashSnippet(e.target.value)}
          />
          <div className="dr-row-actions">
            <button
              type="button"
              className="dr-btn primary small"
              disabled={!symptomText.trim()}
              onClick={() => void handleReportSymptom()}
            >
              ✦ Trace Culprit Card & Propose Fix
            </button>
          </div>
        </div>
      )}

      {/* SCOPE PARKING LOT POPOVER */}
      {activePopover === "parking" && (
        <div className="dr-popover">
          <div className="dr-popover-header">
            <strong>Scope Parking Lot ({payload.graph.parkingLot.length})</strong>
            <button
              type="button"
              className="dr-icon-close"
              onClick={() => setActivePopover("none")}
            >
              ✕
            </button>
          </div>
          <div className="dr-parking-list">
            {payload.graph.parkingLot.map((item) => (
              <div key={item.id} className="dr-parking-item">
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    gap: 8,
                  }}
                >
                  <strong>{item.title}</strong>
                  <button
                    type="button"
                    className="dr-btn secondary small"
                    onClick={async () => {
                      const next = await bridge.promoteParkedIdea(item.id);
                      const created =
                        next.graph.nodes[next.graph.nodes.length - 1];
                      setActivePopover("none");
                      if (created) {
                        setSelectedNodeId(created.id);
                        setFocusRequest((prev) => ({
                          nodeId: created.id,
                          seq: (prev?.seq ?? 0) + 1,
                        }));
                      }
                      setBanner(
                        `Promoted "${item.title}" from Parking Lot onto the canvas as a Ghost node!`
                      );
                    }}
                  >
                    ↑ Promote to Canvas
                  </button>
                </div>
                <p>{item.description}</p>
                <span className="dr-muted">{item.reasonParked}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 3-STOP STRICTNESS POLICY POPOVER (DECISION 14) */}
      {activePopover === "policy" && (
        <div className="dr-popover">
          <div className="dr-popover-header">
            <strong>⚙ Creative Approval Strictness Dial</strong>
            <button
              type="button"
              className="dr-icon-close"
              onClick={() => setActivePopover("none")}
            >
              ✕
            </button>
          </div>
          <p className="dr-muted">
            Controls which AI-proposed creative defaults hold cards at Yellow and
            block milestone builds (human-only setting):
          </p>
          <div className="dr-parking-list">
            {(
              [
                {
                  id: "hands_on" as ApprovalPolicy,
                  title: "Hands-On (Block All Defaults)",
                  desc: "Both CORE mechanics/architecture and MINOR reversible tuning numbers wait on your explicit approval.",
                },
                {
                  id: "balanced" as ApprovalPolicy,
                  title: "Balanced (Recommended Default)",
                  desc: "CORE mechanics & architecture block builds until approved; MINOR reversible defaults log visibly on cards without blocking.",
                },
                {
                  id: "fast_prototype" as ApprovalPolicy,
                  title: "Fast Prototype (Log Only)",
                  desc: "Logs every CORE & MINOR default visibly on cards for easy tweaking without blocking rapid throwaway experiments.",
                },
              ] as const
            ).map((opt) => {
              const isCurrent = approvalPolicy === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  className={`dr-workspace-item ${isCurrent ? "active" : ""}`}
                  onClick={async () => {
                    await bridge.setApprovalPolicy(opt.id);
                    setActivePopover("none");
                    setBanner(
                      `Set project Strictness Policy -> ${opt.title.split(" (")[0]}.`
                    );
                  }}
                >
                  <div style={{ marginBottom: 3 }}>
                    <strong>
                      {isCurrent ? "✓ " : ""}
                      {opt.title}
                    </strong>
                  </div>
                  <div className="dr-muted">{opt.desc}</div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* LINEARITY WARNING POPOVER */}
      {activePopover === "linearity" && payload.mvpAnalysis.linearityWarning && (
        <div className="dr-popover">
          <div className="dr-popover-header">
            <strong>⚠ Single-File Linear Chain Detected</strong>
            <button
              type="button"
              className="dr-icon-close"
              onClick={() => setActivePopover("none")}
            >
              ✕
            </button>
          </div>
          <p className="dr-muted">{payload.mvpAnalysis.linearityWarning}</p>
        </div>
      )}

      {/* CROSS-BRANCH INTERACTION EDGE POPOVER */}
      {activePopover === "interaction" && selectedInteractionEdge && (() => {
        const srcNode = payload.graph.nodes.find(
          (n) => n.id === selectedInteractionEdge.source
        );
        const tgtNode = payload.graph.nodes.find(
          (n) => n.id === selectedInteractionEdge.target
        );
        return (
          <div className="dr-popover">
            <div className="dr-popover-header">
              <strong>
                ⚡ Cross-Branch Interaction (
                {selectedInteractionEdge.resolved ? "Resolved" : "Open Tension"})
              </strong>
              <button
                type="button"
                className="dr-icon-close"
                onClick={() => setActivePopover("none")}
              >
                ✕
              </button>
            </div>

            <div className="dr-chip-list">
              <button
                type="button"
                className="dr-dep-chip"
                onClick={() => {
                  setActivePopover("none");
                  void handleNavigateNode(selectedInteractionEdge.source);
                }}
              >
                {srcNode?.title ?? selectedInteractionEdge.source}
              </button>
              <span className="dr-muted" style={{ alignSelf: "center" }}>
                &lt;--⚡--&gt;
              </span>
              <button
                type="button"
                className="dr-dep-chip"
                onClick={() => {
                  setActivePopover("none");
                  void handleNavigateNode(selectedInteractionEdge.target);
                }}
              >
                {tgtNode?.title ?? selectedInteractionEdge.target}
              </button>
            </div>

            <div className={`dr-callout ${selectedInteractionEdge.resolved ? "green" : "yellow"}`}>
              <strong>Design Question:</strong>{" "}
              {selectedInteractionEdge.interactionQuestion ??
                "How do these two parallel branches affect each other?"}
            </div>

            <div>
              <label className="dr-chip-heading" htmlFor="ix-res-input">
                Agreed Cross-Branch Rule / Resolution:
              </label>
              <textarea
                id="ix-res-input"
                rows={2}
                value={interactionResolutionDraft}
                onChange={(e) => setInteractionResolutionDraft(e.target.value)}
                placeholder="Record how these two systems interact…"
              />
            </div>

            <div className="dr-row-actions">
              <button
                type="button"
                className="dr-btn success small"
                onClick={async () => {
                  await bridge.upsertInteractionEdge({
                    id: selectedInteractionEdge.id,
                    source: selectedInteractionEdge.source,
                    target: selectedInteractionEdge.target,
                    label: selectedInteractionEdge.label,
                    interactionQuestion:
                      selectedInteractionEdge.interactionQuestion ??
                      "Cross-branch interaction",
                    resolved: true,
                    resolutionSummary:
                      interactionResolutionDraft.trim() ||
                      selectedInteractionEdge.resolutionSummary,
                  });
                  setActivePopover("none");
                  setBanner("Resolved cross-branch interaction rule!");
                }}
              >
                ✓ Save & Mark Resolved
              </button>
              {selectedInteractionEdge.resolved && (
                <button
                  type="button"
                  className="dr-btn secondary small"
                  onClick={async () => {
                    await bridge.upsertInteractionEdge({
                      id: selectedInteractionEdge.id,
                      source: selectedInteractionEdge.source,
                      target: selectedInteractionEdge.target,
                      label: selectedInteractionEdge.label,
                      interactionQuestion:
                        selectedInteractionEdge.interactionQuestion ??
                        "Cross-branch interaction",
                      resolved: false,
                      resolutionSummary: interactionResolutionDraft.trim(),
                    });
                    setBanner("Reopened cross-branch design tension.");
                  }}
                >
                  ↺ Reopen Tension
                </button>
              )}
              {srcNode && (
                <button
                  type="button"
                  className="dr-btn secondary small"
                  onClick={async () => {
                    const res = await bridge.discussNodeWithAI(
                      srcNode,
                      `Let's resolve the cross-branch interaction between "${srcNode.title}" and "${tgtNode?.title ?? selectedInteractionEdge.target}": ${selectedInteractionEdge.interactionQuestion ?? ""}`
                    );
                    setActivePopover("none");
                    setBanner(
                      res.mode === "sent_to_chat"
                        ? "Sent cross-branch interaction question to AI chat."
                        : "Queued card for AI review on disk."
                    );
                  }}
                >
                  ✦ Discuss with AI
                </button>
              )}
            </div>
          </div>
        );
      })()}

      {/* MAIN WORKSPACE: CANVAS + WELCOME OVERLAY + BRIEFING CARD / FIELD NOTES DRAWER */}
      <div className="dr-workspace">
        <GraphCanvas
          payload={payload}
          selectedNodeId={selectedNodeId}
          focusRequest={focusRequest}
          onSelectNode={(id) => {
            if (id) {
              setFieldNotesDrawer({ open: false, pinnedNodeId: null });
            }
            setSelectedNodeId(id);
          }}
          onSelectInteractionEdge={handleOpenInteractionEdge}
          onOpenFieldNotes={handleOpenFieldNotes}
          onSavePositions={handleSavePositions}
          onToggleCollapse={(cpId, next) => void handleToggleCollapse(cpId, next)}
          onQuickClearGhost={(id) => void handleQuickClearGhost(id)}
          onTriggerBuild={(cpId, title) => void handleTriggerBuild(cpId, title)}
          onVerifyCheckpoint={(cpId, title) =>
            void handleVerifyCheckpoint(cpId, title)
          }
          autoArrangeTrigger={autoArrangeTrigger}
        />

        {showWindowChooser && (
          <div className="dr-welcome-backdrop">
            <div className="dr-welcome-card">
              <div className="dr-welcome-badge">SELECT WINDOW PROJECT</div>
              <h1 className="dr-welcome-title">
                Which project folder is open in this window?
              </h1>
              <p className="dr-muted">
                When opened from the <code>+</code> menu before a chat starts,
                Antigravity doesn&apos;t pass the window&apos;s folder path.
                Click your project below (sorted most recently updated first) to
                pin this pane:
              </p>

              <div className="dr-parking-list">
                {candidates.map((cand) => (
                  <button
                    key={cand.workspacePath}
                    type="button"
                    className="dr-workspace-item"
                    onClick={() =>
                      void handleSwitchWorkspace(cand.workspacePath)
                    }
                  >
                    <div
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        gap: 8,
                        marginBottom: 3,
                      }}
                    >
                      <strong style={{ fontSize: 13.5 }}>{cand.name}</strong>
                      <span
                        className={`dr-stage-pill ${cand.hasRoadmap ? "later" : "mvp"}`}
                      >
                        {cand.hasRoadmap
                          ? "EXISTING ROADMAP"
                          : `NEW CONCEPT • ${cand.noteCount} NOTES`}
                      </span>
                    </div>
                    <div className="dr-node-id">{cand.workspacePath}</div>
                  </button>
                ))}
              </div>

              <div className="dr-quick-reply">
                <input
                  type="text"
                  placeholder="Or paste another project folder path…"
                  value={customFolderInput}
                  onChange={(e) => setCustomFolderInput(e.target.value)}
                />
                <button
                  type="button"
                  className="dr-btn primary small"
                  disabled={!customFolderInput.trim()}
                  onClick={() => void handleSwitchWorkspace(customFolderInput)}
                >
                  Open
                </button>
              </div>
            </div>
          </div>
        )}

        {showWelcome && (
          <WelcomeOverlay
            workspacePath={payload.workspacePath}
            projectName={payload.graph.projectName}
            obsidianScan={payload.obsidianScan}
            activeVaultRelPath={payload.graph.obsidianVaultRelPath ?? null}
            canSendChatMessage={canChat}
            onSelectVault={async (vaultRel) => {
              await bridge.switchWorkspace(payload.workspacePath, vaultRel);
              setBanner(`Selected "${vaultRel}" as active Obsidian mirror vault.`);
            }}
            onStartDiscovery={async (titles, vaultRel) => {
              const res = await bridge.startOnboardingDiscovery(
                payload.workspacePath,
                titles,
                vaultRel
              );
              setDismissedWelcome(true);
              setBanner(
                res.mode === "sent_to_chat"
                  ? "Sent Obsidian discovery & Platform Research request to your Antigravity chat!"
                  : "Copied kickoff prompt — paste into an Antigravity chat to begin Q&A!"
              );
            }}
            onOpenManualConcept={() => {
              setDismissedWelcome(true);
              setActivePopover("intake");
            }}
          />
        )}

        {fieldNotesDrawer.open && (
          <FieldNotesDrawer
            workspacePath={payload.workspacePath}
            graph={payload.graph}
            bridge={bridge}
            initialPinnedNodeId={fieldNotesDrawer.pinnedNodeId}
            onClose={() =>
              setFieldNotesDrawer({ open: false, pinnedNodeId: null })
            }
            onNavigateNode={(id) => {
              setFieldNotesDrawer({ open: false, pinnedNodeId: null });
              void handleNavigateNode(id);
            }}
            onBanner={setBanner}
          />
        )}

        {selectedNode && !fieldNotesDrawer.open && (
          <BriefingCard
            graph={payload.graph}
            node={selectedNode}
            isMvpRequired={mvpSet.has(selectedNode.id)}
            canBuildMilestone={canTriggerCheckpointBuild(
              payload.graph,
              selectedNode
            )}
            canSendChatMessage={canChat}
            onClose={() => setSelectedNodeId(null)}
            onNavigateNode={(id) => void handleNavigateNode(id)}
            onOpenFieldNotes={handleOpenFieldNotes}
            onSelectInteractionEdge={handleOpenInteractionEdge}
            onApproveCreativeAssumption={async (
              nodeId,
              assumptionId,
              approved,
              updatedChoice
            ) => {
              await bridge.approveCreativeAssumption({
                nodeId,
                assumptionId,
                approved,
                updatedChoice,
              });
              setBanner(
                approved
                  ? "Approved creative assumption and updated roadmap!"
                  : "Marked creative assumption as unapproved."
              );
            }}
            onDiscuss={async (node, customQ) => {
              const res = await bridge.discussNodeWithAI(node, customQ);
              setBanner(
                res.mode === "sent_to_chat"
                  ? `Sent "${node.title}" to your Antigravity chat.`
                  : `Queued "${node.title}" for AI review on disk (open Side Pane or chat to continue).`
              );
            }}
            onTriggerBuild={handleTriggerBuild}
            onVerifyCheckpoint={handleVerifyCheckpoint}
            onOpenFile={handleOpenFile}
            onRollbackCheckpoint={async (cpId) => {
              await bridge.rollbackToCheckpoint(cpId);
              setBanner(
                `Restored workspace product files to checkpoint ${cpId}!`
              );
            }}
            onSelectOption={async (nodeId, optId) => {
              await bridge.selectOption(nodeId, optId);
              setBanner(`Selected option "${optId}" and saved to disk.`);
            }}
            onProposeLayer1Edit={async (nodeId, summary) => {
              await bridge.proposeLayer1Edit(nodeId, summary);
              setBanner(
                selectedNode.lifecycle === "ghost"
                  ? "Updated Ghost summary."
                  : "Staged Layer 1 edit for AI practicality review."
              );
            }}
            onConfirmYellow={async (nodeId, approved) => {
              await bridge.confirmYellowResolution(nodeId, approved);
              setBanner(
                approved
                  ? "Confirmed resolution — flag flipped to GREEN!"
                  : "Kept flag as YELLOW."
              );
            }}
            onToggleCollapse={handleToggleCollapse}
            onClearNode={async (nodeId, forceAction, parkReason) => {
              const res = await bridge.clearNode(nodeId, forceAction, parkReason);
              setBanner(res.clearResult.message);
              return res.clearResult;
            }}
          />
        )}
      </div>
    </div>
  );
}
