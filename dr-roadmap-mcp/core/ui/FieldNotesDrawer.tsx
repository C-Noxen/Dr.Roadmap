import React, { useCallback, useEffect, useMemo, useState } from "react";
import type { RoadmapHostBridge } from "../../bridge/hostBridge.js";
import type { FieldNote, RoadmapGraph } from "../schema.js";

export interface FieldNotesDrawerProps {
  workspacePath: string;
  graph: RoadmapGraph;
  bridge: RoadmapHostBridge;
  initialPinnedNodeId?: string | null;
  onClose: () => void;
  onNavigateNode: (nodeId: string) => void;
  onBanner: (msg: string) => void;
}

function readBlobAsDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        resolve(reader.result);
      } else {
        reject(new Error("Could not decode image file."));
      }
    };
    reader.onerror = () => reject(new Error("Failed reading pasted image."));
    reader.readAsDataURL(blob);
  });
}

export function FieldNotesDrawer({
  workspacePath,
  graph,
  bridge,
  initialPinnedNodeId,
  onClose,
  onNavigateNode,
  onBanner,
}: FieldNotesDrawerProps): React.ReactElement {
  const [noteText, setNoteText] = useState("");
  const [pinnedNodeId, setPinnedNodeId] = useState<string>(
    initialPinnedNodeId ?? ""
  );
  const [flaggedForNextTurn, setFlaggedForNextTurn] = useState(true);
  const [pastedImageDataUrl, setPastedImageDataUrl] = useState<string | null>(
    null
  );
  const [filterTab, setFilterTab] = useState<"open" | "all">("open");
  const [busy, setBusy] = useState(false);

  // Cache loaded screenshot thumbnails by noteId
  const [loadedImages, setLoadedImages] = useState<Record<string, string>>({});
  const [expandedImageNoteId, setExpandedImageNoteId] = useState<string | null>(
    null
  );
  const [selectingCulpritForNoteId, setSelectingCulpritForNoteId] = useState<
    string | null
  >(null);
  const [manualCulpritId, setManualCulpritId] = useState<string>("");

  useEffect(() => {
    if (initialPinnedNodeId !== undefined) {
      setPinnedNodeId(initialPinnedNodeId ?? "");
    }
  }, [initialPinnedNodeId]);

  const handleImageFile = useCallback(
    async (file: File | Blob) => {
      if (!file.type.startsWith("image/")) {
        onBanner("Only image files (PNG, JPEG, WEBP, GIF) can be attached.");
        return;
      }
      try {
        const dataUrl = await readBlobAsDataUrl(file);
        setPastedImageDataUrl(dataUrl);
        onBanner("Screenshot attached from clipboard — ready to save!");
      } catch (err: unknown) {
        onBanner(
          `Error reading image: ${err instanceof Error ? err.message : String(err)}`
        );
      }
    },
    [onBanner]
  );

  // Global Ctrl+V screenshot paste listener while Field Notes drawer is open
  useEffect(() => {
    const onWindowPaste = (e: ClipboardEvent): void => {
      const items = e.clipboardData?.items;
      if (!items) return;
      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        if (item.type.startsWith("image/")) {
          const blob = item.getAsFile();
          if (blob) {
            e.preventDefault();
            void handleImageFile(blob);
            return;
          }
        }
      }
    };
    window.addEventListener("paste", onWindowPaste);
    return () => window.removeEventListener("paste", onWindowPaste);
  }, [handleImageFile]);

  const fieldNotes = useMemo(() => {
    const list = [...(graph.fieldNotes ?? [])];
    list.sort(
      (a, b) =>
        new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
    return list;
  }, [graph.fieldNotes]);

  const visibleNotes = useMemo(
    () =>
      filterTab === "open"
        ? fieldNotes.filter((fn) => fn.status === "open")
        : fieldNotes,
    [fieldNotes, filterTab]
  );

  // Lazy-fetch thumbnails for visible notes that have an imageRelPath
  useEffect(() => {
    let cancelled = false;
    for (const fn of visibleNotes) {
      if (!fn.imageRelPath || loadedImages[fn.id]) continue;
      void bridge
        .getFieldNoteImage(fn.id)
        .then((res) => {
          if (cancelled) return;
          setLoadedImages((prev) => ({ ...prev, [fn.id]: res.dataUrl }));
        })
        .catch(() => undefined);
    }
    return () => {
      cancelled = true;
    };
  }, [visibleNotes, loadedImages, bridge]);

  const nodeTitleById = useMemo(() => {
    const map = new Map<string, string>();
    for (const n of graph.nodes) {
      map.set(n.id, n.title);
    }
    return map;
  }, [graph.nodes]);

  const committedNodes = useMemo(
    () => graph.nodes.filter((n) => n.lifecycle !== "ghost"),
    [graph.nodes]
  );

  const handleSaveNote = async (): Promise<void> => {
    if (!noteText.trim()) return;
    setBusy(true);
    try {
      await bridge.addFieldNote({
        noteText: noteText.trim(),
        pinnedNodeId: pinnedNodeId || null,
        imageDataUrl: pastedImageDataUrl,
        flaggedForNextTurn,
      });
      setNoteText("");
      setPastedImageDataUrl(null);
      onBanner(
        flaggedForNextTurn
          ? "Saved Field Note & flagged quietly for your next AI prompt (zero interruption)."
          : "Saved Field Note to this project's .dr-roadmap/field-notes/ folder."
      );
    } catch (err: unknown) {
      onBanner(
        `Error: ${err instanceof Error ? err.message : String(err)}`
      );
    } finally {
      setBusy(false);
    }
  };

  const handleToggleFlag = async (fn: FieldNote): Promise<void> => {
    setBusy(true);
    try {
      const nextFlag = !fn.flaggedForNextTurn;
      await bridge.updateFieldNote({
        noteId: fn.id,
        flaggedForNextTurn: nextFlag,
      });
      onBanner(
        nextFlag
          ? `Flagged "${fn.id}" — AI will read this note & screenshot on your next prompt.`
          : `Unflagged "${fn.id}".`
      );
    } finally {
      setBusy(false);
    }
  };

  const handleToggleStatus = async (fn: FieldNote): Promise<void> => {
    setBusy(true);
    try {
      const nextStatus = fn.status === "open" ? "resolved" : "open";
      await bridge.updateFieldNote({
        noteId: fn.id,
        status: nextStatus,
      });
      onBanner(
        nextStatus === "resolved"
          ? `Marked Field Note "${fn.id}" resolved.`
          : `Reopened Field Note "${fn.id}".`
      );
    } finally {
      setBusy(false);
    }
  };

  const handlePromoteGhost = async (fn: FieldNote): Promise<void> => {
    setBusy(true);
    try {
      const nextPayload = await bridge.updateFieldNote({
        noteId: fn.id,
        promoteAction: "to_ghost",
      });
      const updated = (nextPayload.graph.fieldNotes ?? []).find(
        (x) => x.id === fn.id
      );
      if (updated?.promotedToNodeId) {
        onNavigateNode(updated.promotedToNodeId);
      }
      onBanner("Promoted Field Note into a dashed Ghost concept card!");
    } finally {
      setBusy(false);
    }
  };

  const handlePromoteBugPatch = async (
    fn: FieldNote,
    overrideCulpritId?: string
  ): Promise<void> => {
    const culpritId = overrideCulpritId || fn.pinnedNodeId;
    if (!culpritId) {
      setSelectingCulpritForNoteId(fn.id);
      setManualCulpritId(committedNodes[0]?.id ?? "");
      return;
    }

    setBusy(true);
    try {
      const nextPayload = await bridge.updateFieldNote({
        noteId: fn.id,
        promoteAction: "to_bug_patch",
        culpritNodeId: culpritId,
      });
      setSelectingCulpritForNoteId(null);
      const updated = (nextPayload.graph.fieldNotes ?? []).find(
        (x) => x.id === fn.id
      );
      if (updated?.promotedToNodeId) {
        onNavigateNode(updated.promotedToNodeId);
      }
      onBanner(
        `Promoted Field Note to a Bug/Patch card on "${nodeTitleById.get(culpritId) ?? culpritId}"!`
      );
    } catch (err: unknown) {
      onBanner(
        `Error: ${err instanceof Error ? err.message : String(err)}`
      );
    } finally {
      setBusy(false);
    }
  };

  const openCount = fieldNotes.filter((f) => f.status === "open").length;
  const flaggedCount = fieldNotes.filter(
    (f) => f.status === "open" && f.flaggedForNextTurn
  ).length;

  return (
    <aside className="dr-briefing-drawer dr-fieldnotes-drawer" aria-label="Project Field Notes & Screenshots">
      <div className="dr-bc-header">
        <div className="dr-bc-header-top">
          <div className="dr-bc-pills">
            <span className="dr-status-pill status-yellow">
              📸 PROJECT FIELD NOTES
            </span>
            {flaggedCount > 0 && (
              <span className="dr-stage-pill mvp">
                🚩 {flaggedCount} FLAGGED FOR NEXT PROMPT
              </span>
            )}
          </div>
          <button
            type="button"
            className="dr-icon-close"
            onClick={onClose}
            title="Close Field Notes Drawer"
          >
            ✕
          </button>
        </div>

        <h2 className="dr-bc-title">Screenshots & Playtest Notes</h2>
        <p className="dr-muted" style={{ fontSize: 11.5 }}>
          Stored strictly inside <code>{workspacePath}\.dr-roadmap\field-notes\</code>{" "}
          (and mirrored to Obsidian <code>Attachments/</code>) so projects never mix.
        </p>
      </div>

      <div className="dr-bc-body">
        {/* 1. CAPTURE BOX WITH CTRL+V PASTE */}
        <section className="dr-bc-section">
          <h3 className="dr-bc-section-label">Capture Observation or Screenshot</h3>

          <div
            className={`dr-paste-dropzone ${pastedImageDataUrl ? "has-image" : ""}`}
            onDragOver={(e) => {
              e.preventDefault();
            }}
            onDrop={(e) => {
              e.preventDefault();
              const file = e.dataTransfer.files?.[0];
              if (file) void handleImageFile(file);
            }}
          >
            {pastedImageDataUrl ? (
              <div className="dr-paste-preview-wrap">
                <img
                  src={pastedImageDataUrl}
                  alt="Pasted screenshot preview"
                  className="dr-paste-preview-img"
                />
                <button
                  type="button"
                  className="dr-btn danger small"
                  onClick={() => setPastedImageDataUrl(null)}
                >
                  ✕ Remove Screenshot
                </button>
              </div>
            ) : (
              <div className="dr-paste-instructions">
                <div>
                  <strong>Press <code>Ctrl + V</code></strong> to paste a{" "}
                  <code>Win + Shift + S</code> screenshot, drag an image here, or:
                </div>
                <label className="dr-btn secondary small" style={{ display: "inline-block", marginTop: 6 }}>
                  Choose Image File…
                  <input
                    type="file"
                    accept="image/*"
                    style={{ display: "none" }}
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) void handleImageFile(file);
                      e.currentTarget.value = "";
                    }}
                  />
                </label>
              </div>
            )}
          </div>

          <textarea
            rows={3}
            value={noteText}
            onChange={(e) => setNoteText(e.target.value)}
            placeholder='Jot down what you noticed (e.g. "Build button on CP1 stayed visible after build finished")…'
          />

          <div className="dr-fn-controls">
            <label className="dr-chip-heading" htmlFor="fn-pin-select">
              Pin to Card (Optional):
            </label>
            <select
              id="fn-pin-select"
              className="dr-select"
              value={pinnedNodeId}
              onChange={(e) => setPinnedNodeId(e.target.value)}
            >
              <option value="">General Project Note (Unpinned)</option>
              {graph.nodes.map((n) => (
                <option key={n.id} value={n.id}>
                  [{n.id}] {n.title}
                </option>
              ))}
            </select>
          </div>

          <label className="dr-checkbox-row">
            <input
              type="checkbox"
              checked={flaggedForNextTurn}
              onChange={(e) => setFlaggedForNextTurn(e.target.checked)}
            />
            <span>
              <strong>🚩 Flag for Next AI Prompt</strong>{" "}
              <span className="dr-muted">
                (saves quietly without interrupting chat; AI inspects note &amp;
                screenshot on your next message)
              </span>
            </span>
          </label>

          <button
            type="button"
            className="dr-btn primary"
            disabled={busy || !noteText.trim()}
            onClick={() => void handleSaveNote()}
          >
            📸 Save Field Note
          </button>
        </section>

        {/* 2. SAVED NOTES LIST */}
        <section className="dr-bc-section">
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 8,
            }}
          >
            <h3 className="dr-bc-section-label">
              Saved Notes ({openCount} Open / {fieldNotes.length} Total)
            </h3>
            <div className="dr-row-actions">
              <button
                type="button"
                className={`dr-inline-btn ${filterTab === "open" ? "build" : ""}`}
                onClick={() => setFilterTab("open")}
              >
                Open ({openCount})
              </button>
              <button
                type="button"
                className={`dr-inline-btn ${filterTab === "all" ? "build" : ""}`}
                onClick={() => setFilterTab("all")}
              >
                All ({fieldNotes.length})
              </button>
            </div>
          </div>

          {visibleNotes.length === 0 ? (
            <p className="dr-muted">
              {filterTab === "open"
                ? "No open Field Notes right now. Press Win+Shift+S then Ctrl+V above anytime you spot something during a test!"
                : "No Field Notes captured for this project yet."}
            </p>
          ) : (
            <div className="dr-options-stack">
              {visibleNotes.map((fn) => {
                const imgSrc = loadedImages[fn.id];
                const isExpanded = expandedImageNoteId === fn.id;
                return (
                  <div
                    key={fn.id}
                    className={`dr-option-card ${fn.flaggedForNextTurn && fn.status === "open" ? "dr-fn-card-flagged" : ""}`}
                  >
                    <div className="dr-option-top">
                      <span className="dr-node-id">
                        {fn.id} • {new Date(fn.createdAt).toLocaleTimeString()}
                      </span>
                      <div className="dr-row-actions">
                        {fn.status === "open" && (
                          <button
                            type="button"
                            className={`dr-inline-btn ${fn.flaggedForNextTurn ? "flag-active" : ""}`}
                            disabled={busy}
                            onClick={() => void handleToggleFlag(fn)}
                            title="Toggle whether AI reads this note automatically on your next chat prompt"
                          >
                            {fn.flaggedForNextTurn
                              ? "🚩 Flagged for Next Prompt"
                              : "🏳 Flag for AI"}
                          </button>
                        )}
                        <span
                          className={`dr-stage-pill ${fn.status === "open" ? "mvp" : "later"}`}
                        >
                          {fn.status.toUpperCase()}
                        </span>
                      </div>
                    </div>

                    <p style={{ whiteSpace: "pre-wrap" }}>{fn.noteText}</p>

                    {(fn.pinnedNodeId || fn.promotedToNodeId) && (
                      <div className="dr-chip-list">
                        {fn.pinnedNodeId && (
                          <button
                            type="button"
                            className="dr-dep-chip"
                            onClick={() => onNavigateNode(fn.pinnedNodeId!)}
                          >
                            📌 Card:{" "}
                            {nodeTitleById.get(fn.pinnedNodeId) ?? fn.pinnedNodeId}
                          </button>
                        )}
                        {fn.promotedToNodeId && (
                          <button
                            type="button"
                            className="dr-dep-chip active"
                            onClick={() => onNavigateNode(fn.promotedToNodeId!)}
                          >
                            ↗ Promoted:{" "}
                            {nodeTitleById.get(fn.promotedToNodeId) ??
                              fn.promotedToNodeId}
                          </button>
                        )}
                      </div>
                    )}

                    {fn.imageRelPath && (
                      <div className="dr-fn-thumb-box">
                        {imgSrc ? (
                          <img
                            src={imgSrc}
                            alt={`Screenshot for ${fn.id}`}
                            className={`dr-fn-thumb ${isExpanded ? "expanded" : ""}`}
                            onClick={() =>
                              setExpandedImageNoteId(isExpanded ? null : fn.id)
                            }
                            title="Click to toggle zoom"
                          />
                        ) : (
                          <span className="dr-muted">
                            Loading screenshot <code>{fn.imageRelPath}</code>…
                          </span>
                        )}
                      </div>
                    )}

                    {selectingCulpritForNoteId === fn.id && (
                      <div className="dr-callout yellow">
                        <div className="dr-chip-heading">
                          Which feature card should this Bug/Patch attach to?
                        </div>
                        <select
                          className="dr-select"
                          value={manualCulpritId}
                          onChange={(e) => setManualCulpritId(e.target.value)}
                        >
                          {committedNodes.map((n) => (
                            <option key={n.id} value={n.id}>
                              [{n.id}] {n.title}
                            </option>
                          ))}
                        </select>
                        <div className="dr-row-actions" style={{ marginTop: 6 }}>
                          <button
                            type="button"
                            className="dr-btn primary small"
                            disabled={busy || !manualCulpritId}
                            onClick={() =>
                              void handlePromoteBugPatch(fn, manualCulpritId)
                            }
                          >
                            Attach Patch Card
                          </button>
                          <button
                            type="button"
                            className="dr-btn secondary small"
                            onClick={() => setSelectingCulpritForNoteId(null)}
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    )}

                    <div className="dr-row-actions">
                      {!fn.promotedToNodeId && (
                        <>
                          <button
                            type="button"
                            className="dr-btn secondary small"
                            disabled={busy || committedNodes.length === 0}
                            onClick={() => void handlePromoteBugPatch(fn)}
                          >
                            🔧 Promote → Bug/Patch
                          </button>
                          <button
                            type="button"
                            className="dr-btn secondary small"
                            disabled={busy}
                            onClick={() => void handlePromoteGhost(fn)}
                          >
                            👻 Promote → Ghost Idea
                          </button>
                        </>
                      )}
                      <button
                        type="button"
                        className="dr-btn secondary small"
                        disabled={busy}
                        onClick={() => void handleToggleStatus(fn)}
                      >
                        {fn.status === "open" ? "✓ Mark Resolved" : "↺ Reopen"}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </aside>
  );
}
