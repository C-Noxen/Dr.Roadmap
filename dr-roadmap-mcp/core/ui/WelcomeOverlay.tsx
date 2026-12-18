import React, { useState } from "react";
import type { ObsidianScanResult } from "../schema.js";

export interface WelcomeOverlayProps {
  workspacePath: string;
  projectName: string;
  obsidianScan?: ObsidianScanResult;
  activeVaultRelPath: string | null;
  canSendChatMessage: boolean;
  onSelectVault: (vaultRelPath: string) => Promise<void>;
  onStartDiscovery: (noteTitles: string[], vaultRelPath: string | null) => Promise<void>;
  onOpenManualConcept: () => void;
}

export function WelcomeOverlay({
  workspacePath,
  projectName,
  obsidianScan,
  activeVaultRelPath,
  canSendChatMessage,
  onSelectVault,
  onStartDiscovery,
  onOpenManualConcept,
}: WelcomeOverlayProps): React.ReactElement {
  const [busy, setBusy] = useState(false);
  const [fallbackPrompt, setFallbackPrompt] = useState<string | null>(null);

  const vaults = obsidianScan?.obsidianVaultRelPaths ?? [];
  const selectedVault =
    activeVaultRelPath ?? obsidianScan?.recommendedVaultRelPath ?? null;
  const notes = obsidianScan?.userNotes ?? [];

  return (
    <div className="dr-welcome-backdrop">
      <div className="dr-welcome-card">
        <div className="dr-welcome-badge">NEW PROJECT ONBOARDING</div>
        <h1 className="dr-welcome-title">Welcome to Dr. Roadmap — {projectName}</h1>
        <p className="dr-muted">
          Folder: <code>{workspacePath}</code>
        </p>

        {vaults.length > 1 && (
          <div className="dr-welcome-vault-picker">
            <span className="dr-chip-heading">
              Multiple Obsidian Vault Copies Found — Choose Active Mirror:
            </span>
            <div className="dr-chip-list">
              {vaults.map((v) => (
                <button
                  key={v}
                  type="button"
                  disabled={busy}
                  className={`dr-dep-chip ${selectedVault === v ? "active" : ""}`}
                  onClick={async () => {
                    setBusy(true);
                    try {
                      await onSelectVault(v);
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  {selectedVault === v ? "✓ " : ""}
                  {v}
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="dr-welcome-notes-box">
          <div className="dr-chip-heading">
            {notes.length > 0
              ? `Discovered ${notes.length} Freeform Obsidian / Markdown Note${notes.length === 1 ? "" : "s"} (Read-Only Safe)`
              : "No Obsidian Markdown Notes Found in This Folder Yet"}
          </div>

          {notes.length > 0 ? (
            <div className="dr-welcome-notes-list">
              {notes.map((n) => (
                <div key={n.relPath} className="dr-welcome-note-item">
                  <div className="dr-welcome-note-top">
                    <strong>[[{n.wikiTitle}]]</strong>
                    <span className="dr-node-id">{n.relPath}</span>
                  </div>
                  {n.excerpt && <p className="dr-muted">{n.excerpt}</p>}
                </div>
              ))}
            </div>
          ) : (
            <p className="dr-muted">
              You can drop a copy of an Obsidian vault into this folder and click
              Refresh, or start adding concepts right here.
            </p>
          )}
        </div>

        <div className="dr-welcome-steps">
          <div>
            <strong>What happens next:</strong> The AI reads your rough notes,
            checks the target platform&apos;s real technical limits (saving{" "}
            <code>Platform Constraints.md</code>), and asks you{" "}
            <strong>one question at a time</strong> before populating your roadmap
            and live Obsidian mirror.
          </div>
        </div>

        <div className="dr-row-actions">
          <button
            type="button"
            className="dr-btn primary"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await onStartDiscovery(
                  notes.map((n) => n.wikiTitle),
                  selectedVault
                );
                if (!canSendChatMessage) {
                  setFallbackPrompt(
                    `Open Dr. Roadmap for "${workspacePath}", scan my Obsidian notes, verify target-platform constraints, and start our one-question-at-a-time Q&A.`
                  );
                }
              } finally {
                setBusy(false);
              }
            }}
          >
            ✦{" "}
            {canSendChatMessage
              ? "Analyze Notes & Start Q&A"
              : "Prepare Q&A Prompt for Chat"}
          </button>

          <button
            type="button"
            className="dr-btn secondary"
            disabled={busy}
            onClick={onOpenManualConcept}
          >
            + Add First Ghost Concept Manually
          </button>
        </div>

        {fallbackPrompt && (
          <div className="dr-callout edit">
            <div className="dr-callout-title">
              Paste this into the Antigravity chat box on the left to start:
            </div>
            <input
              type="text"
              readOnly
              value={fallbackPrompt}
              onFocus={(e) => e.currentTarget.select()}
            />
          </div>
        )}
      </div>
    </div>
  );
}
