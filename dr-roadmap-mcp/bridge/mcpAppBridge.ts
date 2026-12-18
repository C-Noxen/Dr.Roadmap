/**
 * Antigravity MCP App implementation of RoadmapHostBridge using @modelcontextprotocol/ext-apps.
 * Handles surface capability detection (aux_pane direct chat send vs. global full-page disk queue)
 * and direct file opening via `com.google.antigravity/toggle-aux-pane`.
 */

import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from "@modelcontextprotocol/ext-apps";
import { z } from "zod/v4";
import type {
  ApprovalPolicy,
  EnforcementMode,
  FieldNoteStatus,
  NodePosition,
  PhaseMode,
  RoadmapNode,
} from "../core/schema.js";
import type { ClearNodeResult } from "../core/store.js";
import type {
  BridgeEventHandlers,
  DiscussResult,
  OpenFileResult,
  RoadmapHostBridge,
  RoadmapViewPayload,
} from "./hostBridge.js";

function buildDiscussionPrompt(node: RoadmapNode, customQuestion?: string): string {
  const header = `[Dr. Roadmap — Node Review: "${node.title}" (${node.id}) | Status: ${node.status.toUpperCase()} | Build: ${node.buildState} | Lifecycle: ${node.lifecycle}]`;
  const summary = `Summary: ${node.plainSummary}`;
  const blocker = node.blockerReason ? `Flag Reason: ${node.blockerReason}` : "";
  const extra = customQuestion
    ? `User Question: ${customQuestion}`
    : node.lifecycle === "ghost"
      ? "Please run a Dr. Roadmap practicality & architectural compatibility check on this Ghost concept following our Rules of Engagement (one question at a time, explain roadblocks plainly, and suggest spirit-preserving alternatives if needed)."
      : "Let's review this node together following our Rules of Engagement (one question at a time).";

  return [header, summary, blocker, extra].filter(Boolean).join("\n");
}

function resolveToFileUri(
  workspacePath: string | undefined,
  relOrAbsPath: string
): { uri: string; fullPath: string } {
  const trimmed = relOrAbsPath.trim();
  const isWinAbs = /^[a-zA-Z]:[\\/]/.test(trimmed);
  const isPosixAbs = trimmed.startsWith("/");

  let fullPath = trimmed;
  if (!isWinAbs && !isPosixAbs && workspacePath) {
    const cleanBase = workspacePath.replace(/[\\/]+$/, "");
    const cleanRel = trimmed.replace(/^[\\/]+/, "");
    const sep = cleanBase.includes("\\") ? "\\" : "/";
    fullPath = `${cleanBase}${sep}${cleanRel.replace(/[\\/]/g, sep)}`;
  }

  const slashNormalized = fullPath.replace(/\\/g, "/");
  const withLeadingSlash = slashNormalized.startsWith("/")
    ? slashNormalized
    : `/${slashNormalized}`;
  const uri = `file://${encodeURI(withLeadingSlash)}`;

  return { uri, fullPath };
}

export class McpAppHostBridge implements RoadmapHostBridge {
  private readonly app: App;
  private handlers?: BridgeEventHandlers;
  private supportsMessage = false;
  private supportsModelContext = false;
  private lastSyncedContextSignature = "";
  private activeWorkspacePath?: string;

  constructor() {
    this.app = new App({ name: "Dr. Roadmap", version: "0.4.0" }, {});
  }

  private buildFlaggedContextText(payload: RoadmapViewPayload): string {
    const flaggedNotes = (payload.graph.fieldNotes ?? []).filter(
      (fn) => fn.status === "open" && fn.flaggedForNextTurn
    );
    const queuedNodes = payload.graph.nodes.filter((n) => n.queuedForReview);

    if (flaggedNotes.length === 0 && queuedNodes.length === 0) {
      return "";
    }

    const lines: string[] = [
      `[Dr. Roadmap — Non-Interrupting Flags Queued for Next Prompt in "${payload.workspacePath}"]`,
    ];

    if (flaggedNotes.length > 0) {
      lines.push(
        `Flagged Field Notes (${flaggedNotes.length} — inspect any attached screenshot file with read_file):`
      );
      for (const fn of flaggedNotes) {
        const absImg = fn.imageRelPath
          ? resolveToFileUri(payload.workspacePath, fn.imageRelPath).fullPath
          : null;
        lines.push(
          `- [${fn.id}]${fn.pinnedNodeId ? ` (card: ${fn.pinnedNodeId})` : ""}: "${fn.noteText}"${
            absImg ? ` | Screenshot File: ${absImg}` : ""
          }`
        );
      }
    }

    if (queuedNodes.length > 0) {
      lines.push(
        `Nodes Queued for Review: ${queuedNodes
          .map((n) => `${n.title} (${n.id})`)
          .join(", ")}`
      );
    }

    return lines.join("\n");
  }

  private async syncFlaggedContextToHost(
    payload: RoadmapViewPayload
  ): Promise<void> {
    if (!this.supportsModelContext) return;
    const text = this.buildFlaggedContextText(payload);
    if (text === this.lastSyncedContextSignature) return;

    this.lastSyncedContextSignature = text;
    try {
      await this.app.updateModelContext({
        content: text ? [{ type: "text", text }] : [],
      });
    } catch {
      // Host may decline updateModelContext when detached from an active chat turn
    }
  }

  async connect(handlers: BridgeEventHandlers): Promise<void> {
    this.handlers = handlers;
    let receivedInitialPayload = false;

    this.app.ontoolinput = () => {
      this.handlers?.onLoading?.();
    };

    this.app.ontoolresult = (result) => {
      const sc = result.structuredContent as RoadmapViewPayload | undefined;
      if (sc && sc.graph) {
        receivedInitialPayload = true;
        // Pin this window's view once explicitly targeted (so another window doesn't hijack it)
        if (!this.activeWorkspacePath || !sc.launchedWithoutWorkspaceArg) {
          this.activeWorkspacePath = sc.workspacePath;
        }
        this.handlers?.onPayload(sc);
        void this.syncFlaggedContextToHost(sc);
      }
    };

    this.app.onhostcontextchanged = (ctx) => {
      if (ctx.theme) applyDocumentTheme(ctx.theme);
      if (ctx.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
    };

    await this.app.connect();

    const ctx = this.app.getHostContext();
    if (ctx?.theme) applyDocumentTheme(ctx.theme);
    if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables);

    const caps = this.app.getHostCapabilities();
    this.supportsMessage = Boolean(caps && "message" in caps && caps.message);
    this.supportsModelContext = Boolean(
      caps && "updateModelContext" in caps && caps.updateModelContext
    );

    setTimeout(() => {
      if (!receivedInitialPayload) {
        this.refresh().catch((err: unknown) => {
          this.handlers?.onError?.(
            err instanceof Error ? err.message : String(err)
          );
        });
      }
    }, 250);
  }

  canSendChatMessage(): boolean {
    return this.supportsMessage;
  }

  private async invokePayloadTool(
    name: string,
    args: Record<string, unknown>
  ): Promise<RoadmapViewPayload> {
    const mergedArgs =
      this.activeWorkspacePath && args.workspacePath === undefined
        ? { workspacePath: this.activeWorkspacePath, ...args }
        : args;

    const res = await this.app.callServerTool({
      name,
      arguments: mergedArgs,
    });

    if (res.isError) {
      const errText =
        res.content
          ?.map((c) => ("text" in c ? c.text : ""))
          .filter(Boolean)
          .join("\n") || `Tool ${name} failed.`;
      throw new Error(errText);
    }

    const payload = res.structuredContent as unknown as RoadmapViewPayload;
    if (payload?.workspacePath) {
      this.activeWorkspacePath = payload.workspacePath;
    }
    if (payload?.graph) {
      this.handlers?.onPayload(payload);
      void this.syncFlaggedContextToHost(payload);
    }
    return payload;
  }

  private async sendOrCopyPrompt(
    promptText: string,
    fallbackQueueAction?: () => Promise<RoadmapViewPayload>
  ): Promise<DiscussResult> {
    if (this.supportsMessage) {
      await this.app.sendMessage({
        role: "user",
        content: [{ type: "text", text: promptText }],
      });
      return { mode: "sent_to_chat", promptText };
    }

    let payload: RoadmapViewPayload | undefined;
    if (fallbackQueueAction) {
      payload = await fallbackQueueAction();
    }
    try {
      await navigator.clipboard?.writeText(promptText);
    } catch {
      // Clipboard may be restricted in isolated iframe
    }
    return { mode: "queued_on_disk", promptText, payload };
  }

  async refresh(workspacePath?: string): Promise<RoadmapViewPayload> {
    return this.invokePayloadTool(
      "get_roadmap_state",
      workspacePath ? { workspacePath } : {}
    );
  }

  async switchWorkspace(
    workspacePath: string,
    obsidianVaultRelPath?: string | null
  ): Promise<RoadmapViewPayload> {
    return this.invokePayloadTool("switch_workspace", {
      workspacePath,
      ...(obsidianVaultRelPath !== undefined ? { obsidianVaultRelPath } : {}),
    });
  }

  async submitGhostConcept(
    title: string,
    plainSummary: string,
    position?: NodePosition
  ): Promise<RoadmapViewPayload> {
    return this.invokePayloadTool("submit_ghost_concept", {
      title,
      plainSummary,
      ...(position ? { position } : {}),
    });
  }

  async selectOption(
    nodeId: string,
    optionId: string
  ): Promise<RoadmapViewPayload> {
    return this.invokePayloadTool("select_node_option", {
      nodeId,
      optionId,
    });
  }

  async proposeLayer1Edit(
    nodeId: string,
    newPlainSummary: string
  ): Promise<RoadmapViewPayload> {
    return this.invokePayloadTool("propose_layer1_edit", {
      nodeId,
      newPlainSummary,
    });
  }

  async confirmYellowResolution(
    nodeId: string,
    approved: boolean
  ): Promise<RoadmapViewPayload> {
    return this.invokePayloadTool("confirm_yellow_resolution", {
      nodeId,
      approved,
    });
  }

  async clearNode(
    nodeId: string,
    forceAction?: "park" | "delete_with_edges",
    parkReason?: string
  ): Promise<{ payload: RoadmapViewPayload; clearResult: ClearNodeResult }> {
    const res = await this.app.callServerTool({
      name: "clear_roadmap_node",
      arguments: {
        ...(this.activeWorkspacePath
          ? { workspacePath: this.activeWorkspacePath }
          : {}),
        nodeId,
        ...(forceAction ? { forceAction } : {}),
        ...(parkReason ? { parkReason } : {}),
      },
    });

    const raw = res.structuredContent as unknown as RoadmapViewPayload & {
      clearResult: ClearNodeResult;
    };
    if (raw?.graph) {
      this.handlers?.onPayload(raw);
    }
    return {
      payload: raw,
      clearResult: raw.clearResult,
    };
  }

  async promoteParkedIdea(
    parkedIdOrTitle: string
  ): Promise<RoadmapViewPayload> {
    return this.invokePayloadTool("promote_parked_idea", {
      parkedIdOrTitle,
      targetLifecycle: "ghost",
    });
  }

  async setCheckpointCollapsed(
    checkpointId: string,
    collapsed: boolean
  ): Promise<RoadmapViewPayload> {
    return this.invokePayloadTool("set_checkpoint_collapsed", {
      checkpointId,
      collapsed,
    });
  }

  async savePositions(
    positions: Record<string, NodePosition>
  ): Promise<RoadmapViewPayload> {
    return this.invokePayloadTool("app_save_positions", { positions });
  }

  async discussNodeWithAI(
    node: RoadmapNode,
    customQuestion?: string
  ): Promise<DiscussResult> {
    const promptText = buildDiscussionPrompt(node, customQuestion);
    return this.sendOrCopyPrompt(promptText, () =>
      this.invokePayloadTool("app_queue_node_for_review", {
        nodeId: node.id,
        queued: true,
      })
    );
  }

  async startOnboardingDiscovery(
    workspacePath: string,
    noteTitles: string[],
    vaultRelPath: string | null
  ): Promise<DiscussResult> {
    if (vaultRelPath !== null) {
      await this.switchWorkspace(workspacePath, vaultRelPath);
    }
    const promptText = [
      `[Dr. Roadmap — Phase 0 Project Discovery for "${workspacePath}"]`,
      vaultRelPath
        ? `Active Obsidian Vault: "${vaultRelPath}" (${noteTitles.length} notes: ${noteTitles.join(", ") || "none yet"}).`
        : `Found ${noteTitles.length} Markdown notes in workspace.`,
      "Please call `scan_obsidian_notes` to read my freeform notes, complete the Target-Platform Research Gate (`save_platform_constraints` with verified engine/platform capabilities & hard limits), and begin our one-question-at-a-time Q&A before populating the initial DAG roadmap.",
    ].join("\n");

    return this.sendOrCopyPrompt(promptText);
  }

  async triggerMilestoneBuild(
    checkpointId: string,
    checkpointTitle: string
  ): Promise<DiscussResult> {
    const payload = await this.invokePayloadTool("start_milestone_build", {
      checkpointId,
    });

    const promptText = [
      `[Dr. Roadmap — Start Milestone Build: "${checkpointTitle}" (${checkpointId})]`,
      `I triggered \`start_milestone_build\` for checkpoint \`${checkpointId}\` in "${payload.workspacePath}".`,
      "Please build the unbuilt task/patch nodes feeding this Checkpoint in topological order using their handoff packets, call `update_node_build_state` (including owned `files[]`) as each node finishes, and pause at the Checkpoint for my test!",
    ].join("\n");

    const res = await this.sendOrCopyPrompt(promptText);
    return { ...res, payload };
  }

  async verifyAndArchiveCheckpoint(
    checkpointId: string,
    milestoneSummary?: string,
    verificationNote?: string
  ): Promise<RoadmapViewPayload> {
    return this.invokePayloadTool("verify_and_archive_checkpoint", {
      checkpointId,
      ...(milestoneSummary?.trim()
        ? { milestoneSummary: milestoneSummary.trim() }
        : {}),
      ...(verificationNote?.trim()
        ? { verificationNote: verificationNote.trim() }
        : {}),
    });
  }

  async reportSymptomToAI(
    observedBehavior: string,
    crashOrLogSnippet?: string
  ): Promise<DiscussResult> {
    const promptText = [
      `[Dr. Roadmap — Symptom / Bug Report in "${this.activeWorkspacePath ?? "current project"}"]`,
      `Observed Behavior: ${observedBehavior.trim()}`,
      crashOrLogSnippet?.trim()
        ? `Crash / Error Log:\n${crashOrLogSnippet.trim()}`
        : "",
      "Please trace the roadmap nodes and their owned `technicalSpec.files[]` to identify the culprit card, call `create_bug_patch_node` to spotlight it and attach a Bug/Patch node (flagging affected downstream Checkpoints for re-test), and explain what is causing this in plain English before we patch it.",
    ]
      .filter(Boolean)
      .join("\n");

    return this.sendOrCopyPrompt(promptText);
  }

  async rollbackToCheckpoint(checkpointId: string): Promise<RoadmapViewPayload> {
    return this.invokePayloadTool("rollback_to_checkpoint", { checkpointId });
  }

  async openFileInEditor(relOrAbsFilePath: string): Promise<OpenFileResult> {
    const { uri, fullPath } = resolveToFileUri(
      this.activeWorkspacePath,
      relOrAbsFilePath
    );

    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const result = await (this.app as any).request(
        {
          method: "com.google.antigravity/toggle-aux-pane",
          params: { tabType: "fileView", uri },
        },
        z.object({ isError: z.boolean().optional() }).passthrough()
      );
      if (result && !result.isError) {
        return { openedInPane: true, fullPath };
      }
    } catch {
      // Fallback when host does not offer side-pane fileView (e.g. global full-page tab)
    }

    try {
      await navigator.clipboard?.writeText(fullPath);
    } catch {
      // Ignore clipboard permission errors
    }
    return { openedInPane: false, fullPath };
  }

  async approveCreativeAssumption(input: {
    nodeId: string;
    assumptionId: string;
    approved: boolean;
    updatedChoice?: string;
  }): Promise<RoadmapViewPayload> {
    return this.invokePayloadTool("approve_creative_assumption", {
      nodeId: input.nodeId,
      assumptionId: input.assumptionId,
      approved: input.approved,
      ...(input.updatedChoice !== undefined
        ? { updatedChoice: input.updatedChoice }
        : {}),
    });
  }

  async upsertInteractionEdge(input: {
    id?: string;
    source: string;
    target: string;
    label?: string;
    interactionQuestion: string;
    resolved?: boolean;
    resolutionSummary?: string;
  }): Promise<RoadmapViewPayload> {
    return this.invokePayloadTool("upsert_interaction_edge", {
      ...(input.id ? { id: input.id } : {}),
      source: input.source,
      target: input.target,
      ...(input.label !== undefined ? { label: input.label } : {}),
      interactionQuestion: input.interactionQuestion,
      ...(input.resolved !== undefined ? { resolved: input.resolved } : {}),
      ...(input.resolutionSummary !== undefined
        ? { resolutionSummary: input.resolutionSummary }
        : {}),
    });
  }

  async addFieldNote(input: {
    noteText: string;
    pinnedNodeId?: string | null;
    imageDataUrl?: string | null;
    flaggedForNextTurn?: boolean;
  }): Promise<RoadmapViewPayload> {
    return this.invokePayloadTool("add_field_note", {
      noteText: input.noteText,
      ...(input.pinnedNodeId !== undefined
        ? { pinnedNodeId: input.pinnedNodeId }
        : {}),
      ...(input.imageDataUrl ? { imageDataUrl: input.imageDataUrl } : {}),
      flaggedForNextTurn: input.flaggedForNextTurn ?? true,
    });
  }

  async updateFieldNote(input: {
    noteId: string;
    noteText?: string;
    pinnedNodeId?: string | null;
    flaggedForNextTurn?: boolean;
    status?: FieldNoteStatus;
    promoteAction?: "to_bug_patch" | "to_ghost";
    culpritNodeId?: string;
    promotedTitle?: string;
  }): Promise<RoadmapViewPayload> {
    return this.invokePayloadTool("update_field_note", {
      noteId: input.noteId,
      ...(input.noteText !== undefined ? { noteText: input.noteText } : {}),
      ...(input.pinnedNodeId !== undefined
        ? { pinnedNodeId: input.pinnedNodeId }
        : {}),
      ...(input.flaggedForNextTurn !== undefined
        ? { flaggedForNextTurn: input.flaggedForNextTurn }
        : {}),
      ...(input.status !== undefined ? { status: input.status } : {}),
      ...(input.promoteAction !== undefined
        ? { promoteAction: input.promoteAction }
        : {}),
      ...(input.culpritNodeId !== undefined
        ? { culpritNodeId: input.culpritNodeId }
        : {}),
      ...(input.promotedTitle !== undefined
        ? { promotedTitle: input.promotedTitle }
        : {}),
    });
  }

  async getFieldNoteImage(noteId: string): Promise<{
    noteId: string;
    dataUrl: string;
    absPath: string;
    mimeType: string;
  }> {
    const res = await this.app.callServerTool({
      name: "app_get_field_note_image",
      arguments: {
        ...(this.activeWorkspacePath
          ? { workspacePath: this.activeWorkspacePath }
          : {}),
        noteId,
      },
    });
    if (res.isError) {
      const errText =
        res.content
          ?.map((c) => ("text" in c ? c.text : ""))
          .filter(Boolean)
          .join("\n") || `Failed to load screenshot for ${noteId}.`;
      throw new Error(errText);
    }
    return res.structuredContent as {
      noteId: string;
      dataUrl: string;
      absPath: string;
      mimeType: string;
    };
  }

  async setEnforcementMode(mode: EnforcementMode): Promise<RoadmapViewPayload> {
    return this.invokePayloadTool("app_set_enforcement_mode", {
      enforcementMode: mode,
    });
  }

  async setPhaseMode(mode: PhaseMode): Promise<RoadmapViewPayload> {
    return this.invokePayloadTool("set_phase_mode", {
      phaseMode: mode,
    });
  }

  async setApprovalPolicy(policy: ApprovalPolicy): Promise<RoadmapViewPayload> {
    return this.invokePayloadTool("app_set_approval_policy", {
      approvalPolicy: policy,
    });
  }
}
