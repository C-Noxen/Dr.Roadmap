import {
  registerAppResource,
  registerAppTool,
  RESOURCE_MIME_TYPE,
} from "@modelcontextprotocol/ext-apps/server";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { buildHandoffPacket } from "../core/index.js";
import {
  formatPayloadSummaryForModel,
  WorkspaceStateManager,
} from "./workspaceState.js";

export const DR_ROADMAP_APP_URI = "ui://dr-roadmap/app.html";

const PANE_UI_META = {
  ui: {
    resourceUri: DR_ROADMAP_APP_URI,
    visibility: ["model", "app"] as Array<"model" | "app">,
  },
  "com.google.antigravity/ui": {
    entrypoints: [
      { type: "aux_pane", title: "Dr. Roadmap" },
      { type: "global", title: "Dr. Roadmap" },
    ],
  },
};

const MODEL_AND_APP_META = {
  ui: {
    visibility: ["model", "app"] as Array<"model" | "app">,
  },
};

const APP_ONLY_META = {
  ui: {
    visibility: ["app"] as Array<"model" | "app">,
  },
};

const MODEL_ONLY_META = {
  ui: {
    visibility: ["model"] as Array<"model" | "app">,
  },
};

const ProposedOptionSchema = z.object({
  id: z.string(),
  title: z.string(),
  summary: z.string(),
  pros: z.array(z.string()).default([]),
  cons: z.array(z.string()).default([]),
  compromises: z.array(z.string()).default([]),
});

const TechnicalSpecSchema = z.object({
  architecture: z.string(),
  interfaces: z.string(),
  files: z.array(z.string()).default([]),
  fileOwnership: z.record(z.string(), z.array(z.string())).optional(),
  sanityCheck: z.string().optional(),
});

const CheckpointMetaSchema = z.object({
  clusterNodeIds: z.array(z.string()),
  acceptanceCriteria: z.string(),
  userVerified: z.boolean().default(false),
  collapsed: z.boolean().default(false),
  milestoneSummary: z.string().optional(),
});

const BuildStateSchema = z.enum([
  "not_built",
  "building",
  "built",
  "ready_for_test",
  "needs_retest",
]);

const CreativeAssumptionSchema = z.object({
  id: z.string(),
  summary: z.string(),
  proposedDefault: z.string(),
  impact: z.enum(["core", "minor_reversible"]).optional(),
  approved: z.boolean().default(false),
});

const BrainstormSectionSchema = z.object({
  heading: z.string(),
  content: z.string(),
  isProposedDefault: z.boolean().optional(),
});

async function trySyncClientRoots(
  server: McpServer,
  stateManager: WorkspaceStateManager,
  extraMeta?: Record<string, unknown>
): Promise<string | undefined> {
  // Check if host passed workspace metadata on the tool call request itself
  if (extraMeta) {
    for (const val of Object.values(extraMeta)) {
      if (typeof val === "string" && val.startsWith("file://")) {
        try {
          return fileURLToPath(val);
        } catch {
          // Ignore
        }
      }
    }
  }

  try {
    // Attempt listRoots() even if client did not explicitly advertise caps.roots
    const res = await Promise.race([
      server.server.listRoots(),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 450)),
    ]);
    if (!res?.roots) return undefined;

    const fsPaths: string[] = [];
    for (const r of res.roots) {
      if (typeof r.uri === "string" && r.uri.startsWith("file://")) {
        try {
          fsPaths.push(fileURLToPath(r.uri));
        } catch {
          // Ignore malformed file URI
        }
      }
    }
    if (fsPaths.length > 0) {
      await stateManager.adoptIdeRootsIfNew(fsPaths);
      if (fsPaths.length === 1) {
        return fsPaths[0];
      }
    }
  } catch {
    // Host does not support roots/list — non-fatal
  }
  return undefined;
}

export function registerRoadmapToolsAndResources(
  server: McpServer,
  stateManager: WorkspaceStateManager,
  resolveAppHtmlPath: () => string
): void {
  // 1. UI HTML Resource
  registerAppResource(
    server,
    "Dr. Roadmap Interactive DAG",
    DR_ROADMAP_APP_URI,
    {
      description: "Interactive multi-branch converging DAG roadmap viewer and product editor",
      mimeType: RESOURCE_MIME_TYPE,
      _meta: {
        ui: {
          prefersBorder: false,
        },
      },
    },
    async () => {
      const htmlPath = resolveAppHtmlPath();
      const html = await fs.readFile(htmlPath, "utf8");
      return {
        contents: [
          {
            uri: DR_ROADMAP_APP_URI,
            mimeType: RESOURCE_MIME_TYPE,
            text: html,
            _meta: {
              ui: {
                prefersBorder: false,
              },
            },
          },
        ],
      };
    }
  );

  // 2. Main entrypoint tool (aux_pane + global; `{}` launches auto-detect new IDE workspace roots)
  registerAppTool(
    server,
    "open_roadmap",
    {
      title: "Dr. Roadmap",
      description:
        "Open or refresh the interactive Dr. Roadmap DAG in the side pane or full-page view, optionally switching active project workspacePath.",
      inputSchema: {
        workspacePath: z
          .string()
          .optional()
          .describe("Optional project folder path containing .dr-roadmap/"),
        projectName: z.string().optional(),
        projectGoal: z.string().optional(),
      },
      _meta: PANE_UI_META,
    },
    async (args, extra) => {
      let resolvedPath = args.workspacePath;
      let launchedWithoutWorkspaceArg = false;

      if (!resolvedPath) {
        const inferred = await trySyncClientRoots(
          server,
          stateManager,
          extra?._meta as Record<string, unknown> | undefined
        );
        if (inferred) {
          resolvedPath = inferred;
        } else {
          launchedWithoutWorkspaceArg = true;
        }
      }

      const payload = await stateManager.buildPayload(resolvedPath, {
        projectName: args.projectName,
        projectGoal: args.projectGoal,
        launchedWithoutWorkspaceArg,
      });
      return {
        content: [{ type: "text", text: formatPayloadSummaryForModel(payload) }],
        structuredContent: payload,
      };
    }
  );

  // 3. Switch active project workspace or Obsidian vault
  server.registerTool(
    "switch_workspace",
    {
      title: "Switch Project Workspace",
      description:
        "Switch Dr. Roadmap's active project folder (and optionally select which .obsidian vault inside it to mirror).",
      inputSchema: {
        workspacePath: z.string(),
        obsidianVaultRelPath: z.string().nullable().optional(),
      },
      _meta: MODEL_AND_APP_META,
    },
    async (args) => {
      const { store, workspacePath } = await stateManager.getStore(
        args.workspacePath
      );
      await store.loadOrCreate();
      if (args.obsidianVaultRelPath !== undefined) {
        await store.setObsidianVault(args.obsidianVaultRelPath);
      }
      const payload = await stateManager.buildPayload(workspacePath);
      return {
        content: [
          {
            type: "text",
            text: `Switched active Dr. Roadmap workspace to ${workspacePath}.\n${formatPayloadSummaryForModel(payload)}`,
          },
        ],
        structuredContent: payload,
      };
    }
  );

  // 4. Scan freeform Obsidian notes (non-destructive Phase 0 discovery)
  server.registerTool(
    "scan_obsidian_notes",
    {
      title: "Scan Freeform Obsidian Notes",
      description:
        "Discover .obsidian vaults and read user-authored freeform Markdown brainstorm notes without modifying them.",
      inputSchema: {
        workspacePath: z.string().optional(),
        includeFullText: z.boolean().default(true),
      },
      _meta: MODEL_AND_APP_META,
    },
    async (args) => {
      const { store, workspacePath } = await stateManager.getStore(
        args.workspacePath
      );
      const scan = await store.scanObsidian();
      const blocks: string[] = [
        `Obsidian Scan for ${workspacePath}`,
        `Detected Vaults: ${scan.obsidianVaultRelPaths.join(", ") || "None"}`,
        `Recommended Active Vault: ${scan.recommendedVaultRelPath ?? "None"}`,
        `User Brainstorm Notes Found: ${scan.userNotes.length}`,
      ];

      if (args.includeFullText && scan.userNotes.length > 0) {
        for (const note of scan.userNotes) {
          const abs = path.join(workspacePath, note.relPath);
          const body = await fs.readFile(abs, "utf8").catch(() => "");
          blocks.push(
            `\n--- FILE: ${note.relPath} ([[${note.wikiTitle}]]) ---\n${body}`
          );
        }
      }

      const payload = await stateManager.buildPayload(workspacePath);
      return {
        content: [{ type: "text", text: blocks.join("\n") }],
        structuredContent: payload,
      };
    }
  );

  // 5. Save verified target-platform constraints (Target-Platform Research Gate)
  server.registerTool(
    "save_platform_constraints",
    {
      title: "Save Target-Platform Constraints",
      description:
        "Save verified target-platform capabilities, hard engine/API limits, and doc citations to graph.json and mirror Platform Constraints.md into Obsidian.",
      inputSchema: {
        workspacePath: z.string().optional(),
        targetPlatform: z.string(),
        verifiedFacts: z.array(z.string()),
        hardLimits: z.array(z.string()),
        citations: z.array(z.string()).default([]),
        obsidianVaultRelPath: z.string().nullable().optional(),
      },
      _meta: MODEL_ONLY_META,
    },
    async (args) => {
      const { store, workspacePath } = await stateManager.getStore(
        args.workspacePath
      );
      const { constraints } = await store.savePlatformConstraints(args);
      const payload = await stateManager.buildPayload(workspacePath);
      return {
        content: [
          {
            type: "text",
            text: `Saved Platform Constraints for "${constraints.targetPlatform}" (${constraints.hardLimits.length} hard limits recorded & mirrored to Platform Constraints.md).`,
          },
        ],
        structuredContent: payload,
      };
    }
  );

  // 6. Read current state
  server.registerTool(
    "get_roadmap_state",
    {
      title: "Get Dr. Roadmap State",
      description:
        "Read the current roadmap DAG, Red/Yellow/Green blockers, spotlight build states, Ghost concepts, and nodes queued for review.",
      inputSchema: {
        workspacePath: z.string().optional(),
      },
      _meta: MODEL_AND_APP_META,
    },
    async (args) => {
      if (!args.workspacePath) {
        await trySyncClientRoots(server, stateManager);
      }
      const payload = await stateManager.buildPayload(args.workspacePath);
      return {
        content: [
          {
            type: "text",
            text:
              formatPayloadSummaryForModel(payload) +
              "\n\nFull Graph JSON:\n" +
              JSON.stringify(payload.graph, null, 2),
          },
        ],
        structuredContent: payload,
      };
    }
  );

  // 7. Submit a new Ghost concept
  server.registerTool(
    "submit_ghost_concept",
    {
      title: "Submit Ghost Concept",
      description:
        "Save a new unreviewed user concept as a dashed Ghost node on disk pending AI practicality & compatibility review.",
      inputSchema: {
        workspacePath: z.string().optional(),
        id: z.string().optional(),
        title: z.string(),
        plainSummary: z.string(),
        position: z.object({ x: z.number(), y: z.number() }).optional(),
      },
      _meta: MODEL_AND_APP_META,
    },
    async (args) => {
      const { store, workspacePath } = await stateManager.getStore(
        args.workspacePath
      );
      const { node } = await store.submitGhostConcept({
        id: args.id,
        title: args.title,
        plainSummary: args.plainSummary,
        position: args.position,
        queuedForReview: true,
      });
      const payload = await stateManager.buildPayload(workspacePath);
      return {
        content: [
          {
            type: "text",
            text: `Saved Ghost node "${node.title}" (${node.id}) for AI practicality review.\n${formatPayloadSummaryForModel(payload)}`,
          },
        ],
        structuredContent: payload,
      };
    }
  );

  // 8. Commit or update a vetted node
  server.registerTool(
    "upsert_committed_node",
    {
      title: "Upsert Committed Roadmap Node",
      description:
        "Create or update a committed roadmap task, checkpoint, patch, or final goal node, assign optional parallel systemGroup branches and creativeAssumptions, and wire validated DAG dependencies.",
      inputSchema: {
        workspacePath: z.string().optional(),
        id: z.string(),
        title: z.string(),
        nodeType: z.enum(["task", "checkpoint", "patch", "goal"]).optional(),
        status: z.enum(["red", "yellow", "green"]),
        stage: z.enum(["mvp", "later"]),
        buildState: BuildStateSchema.optional(),
        plainSummary: z.string(),
        blockerReason: z.string().nullable().optional(),
        blockingQuestion: z.string().nullable().optional(),
        proposedOptions: z.array(ProposedOptionSchema).optional(),
        selectedOptionId: z.string().nullable().optional(),
        technicalSpec: TechnicalSpecSchema.nullable().optional(),
        checkpointMeta: CheckpointMetaSchema.nullable().optional(),
        systemGroup: z.string().nullable().optional(),
        creativeAssumptions: z.array(CreativeAssumptionSchema).optional(),
        position: z.object({ x: z.number(), y: z.number() }).optional(),
        upstreamIds: z.array(z.string()).optional(),
      },
      _meta: MODEL_AND_APP_META,
    },
    async (args) => {
      const { store, workspacePath } = await stateManager.getStore(
        args.workspacePath
      );
      const { node } = await store.upsertCommittedNode(args);
      const payload = await stateManager.buildPayload(workspacePath);
      return {
        content: [
          {
            type: "text",
            text: `Upserted committed node "${node.title}" (${node.id}) [${node.status.toUpperCase()} • ${node.buildState}${node.systemGroup ? ` • ${node.systemGroup}` : ""}].\n${formatPayloadSummaryForModel(payload)}`,
          },
        ],
        structuredContent: payload,
      };
    }
  );

  // 8b. Create or resolve a dashed cross-branch interaction tension line
  server.registerTool(
    "upsert_interaction_edge",
    {
      title: "Upsert Cross-Branch Interaction Line",
      description:
        "Create or resolve a dashed cross-branch 'Affects Each Other' interaction line (A <--⚡--> B) between parallel systems without causing a topological build cycle.",
      inputSchema: {
        workspacePath: z.string().optional(),
        id: z.string().optional(),
        source: z.string(),
        target: z.string(),
        label: z.string().optional(),
        interactionQuestion: z.string(),
        resolved: z.boolean().optional(),
        resolutionSummary: z.string().optional(),
      },
      _meta: MODEL_AND_APP_META,
    },
    async (args) => {
      const { store, workspacePath } = await stateManager.getStore(
        args.workspacePath
      );
      const { edge } = await store.upsertInteractionEdge(args);
      const payload = await stateManager.buildPayload(workspacePath);
      return {
        content: [
          {
            type: "text",
            text: `Upserted cross-branch interaction line "${edge.id}" (${edge.source} <--⚡--> ${edge.target}) [${edge.resolved ? "RESOLVED" : "OPEN"}].\n${formatPayloadSummaryForModel(payload)}`,
          },
        ],
        structuredContent: payload,
      };
    }
  );

  // 8c. Attach `[Proposed Default — Approve or Tweak]` creative assumptions to a node
  server.registerTool(
    "set_creative_assumptions",
    {
      title: "Set Creative Assumptions on Node",
      description:
        "Record explicit '[Proposed Default — Approve or Tweak]' creative/design choices on a node so AI never takes silent creative liberties; keeps node status Yellow until user approves.",
      inputSchema: {
        workspacePath: z.string().optional(),
        nodeId: z.string(),
        assumptions: z.array(
          z.object({
            id: z.string().optional(),
            summary: z.string(),
            proposedDefault: z.string(),
            impact: z.enum(["core", "minor_reversible"]).optional(),
            approved: z.boolean().optional(),
          })
        ),
      },
      _meta: MODEL_ONLY_META,
    },
    async (args) => {
      const { store, workspacePath } = await stateManager.getStore(
        args.workspacePath
      );
      const { node } = await store.setCreativeAssumptions(
        args.nodeId,
        args.assumptions
      );
      const payload = await stateManager.buildPayload(workspacePath);
      return {
        content: [
          {
            type: "text",
            text: `Recorded ${(node.creativeAssumptions ?? []).length} creative assumption(s) on "${node.title}" (${node.id}) -> status ${node.status.toUpperCase()}.`,
          },
        ],
        structuredContent: payload,
      };
    }
  );

  // 8d. Approve or tweak a `[Proposed Default — Approve or Tweak]` creative assumption
  server.registerTool(
    "approve_creative_assumption",
    {
      title: "Approve or Tweak Creative Assumption",
      description:
        "Approve, unapprove, or replace a '[Proposed Default — Approve or Tweak]' creative assumption after explicit user sign-off.",
      inputSchema: {
        workspacePath: z.string().optional(),
        nodeId: z.string(),
        assumptionId: z.string(),
        approved: z.boolean(),
        updatedChoice: z.string().optional(),
        promoteToGreenIfClear: z.boolean().optional(),
      },
      _meta: MODEL_AND_APP_META,
    },
    async (args) => {
      const { store, workspacePath } = await stateManager.getStore(
        args.workspacePath
      );
      const { node, assumption } =
        await store.approveCreativeAssumption(args);
      const payload = await stateManager.buildPayload(workspacePath);
      return {
        content: [
          {
            type: "text",
            text: `${assumption.approved ? "Approved" : "Marked unapproved"} creative assumption "${assumption.summary}" (${assumption.id}) on "${node.title}" -> "${assumption.proposedDefault}" [node status: ${node.status.toUpperCase()}].`,
          },
        ],
        structuredContent: payload,
      };
    }
  );

  // 8e. Write non-destructive AI-assisted Brainstorm Draft inside project's Obsidian vault
  server.registerTool(
    "write_brainstorm_draft",
    {
      title: "Write Obsidian Brainstorm Draft",
      description:
        "Write or update a non-destructive 'Brainstorm - <Topic>.md' draft inside the project's active .obsidian vault with '[Proposed Default — Approve or Tweak]' callouts and link it in Roadmap Index.md.",
      inputSchema: {
        workspacePath: z.string().optional(),
        topic: z.string(),
        systemGroup: z.string().nullable().optional(),
        overview: z.string(),
        sections: z.array(BrainstormSectionSchema),
        proposedDefaults: z
          .array(
            z.object({
              summary: z.string(),
              proposedDefault: z.string(),
            })
          )
          .optional(),
      },
      _meta: MODEL_ONLY_META,
    },
    async (args) => {
      const { store, workspacePath } = await stateManager.getStore(
        args.workspacePath
      );
      const draft = await store.writeBrainstormDraft(args);
      const payload = await stateManager.buildPayload(workspacePath);
      return {
        content: [
          {
            type: "text",
            text: `Wrote Obsidian brainstorm draft [[${draft.wikiTitle}]] at ${draft.relPath} (linked in Roadmap Index.md).`,
          },
        ],
        structuredContent: payload,
      };
    }
  );

  // 9. Create a Bug / Patch node from a plain-English symptom report
  server.registerTool(
    "create_bug_patch_node",
    {
      title: "Create Bug / Patch Node from Symptom",
      description:
        "Attach a Bug/Patch node branching off a culprit feature node, auto-expand any collapsed parent milestone, and ripple downstream Checkpoints to needs_retest.",
      inputSchema: {
        workspacePath: z.string().optional(),
        id: z.string().optional(),
        title: z.string(),
        observedBehavior: z.string(),
        crashOrLogSnippet: z.string().optional(),
        culpritNodeId: z.string(),
        rootCauseSummary: z.string().optional(),
        plainSummary: z.string(),
        status: z.enum(["red", "yellow", "green"]).optional(),
        blockerReason: z.string().nullable().optional(),
        proposedOptions: z.array(ProposedOptionSchema).optional(),
        technicalSpec: TechnicalSpecSchema.nullable().optional(),
        position: z.object({ x: z.number(), y: z.number() }).optional(),
      },
      _meta: MODEL_AND_APP_META,
    },
    async (args) => {
      const { store, workspacePath } = await stateManager.getStore(
        args.workspacePath
      );
      const { patchNode, retestCheckpointIds } =
        await store.createBugPatchNode(args);
      const payload = await stateManager.buildPayload(workspacePath);
      return {
        content: [
          {
            type: "text",
            text: `Created Bug/Patch node "${patchNode.title}" (${patchNode.id}) attached to culprit "${args.culpritNodeId}". Checkpoints flagged for re-test: ${retestCheckpointIds.join(", ") || "None"}.`,
          },
        ],
        structuredContent: payload,
      };
    }
  );

  // 10. Dual-trigger Milestone Build Starter (UI button + chat command)
  server.registerTool(
    "start_milestone_build",
    {
      title: "Start Milestone Build",
      description:
        "Validate zero Red/Ghost blockers and zero unverified upstream Checkpoints, activate the pulsing-blue 'building' spotlight on the first unbuilt node, and return ordered build/patch handoff packets.",
      inputSchema: {
        workspacePath: z.string().optional(),
        checkpointId: z.string(),
        allowUnverifiedUpstream: z.boolean().optional(),
      },
      _meta: MODEL_AND_APP_META,
    },
    async (args) => {
      const { store, workspacePath } = await stateManager.getStore(
        args.workspacePath
      );
      const { plan } = await store.startMilestoneBuild(args.checkpointId, {
        allowUnverifiedUpstream: args.allowUnverifiedUpstream,
      });
      const payload = await stateManager.buildPayload(workspacePath);
      return {
        content: [
          {
            type: "text",
            text:
              `Started Milestone Build for "${plan.checkpointTitle}" (${plan.checkpointId}). Active building node: ${plan.activeBuildingNodeId ?? "None (Ready for user test)"}.\n\nOrdered Handoff Packets:\n` +
              JSON.stringify(plan.packets, null, 2),
          },
        ],
        structuredContent: {
          ...payload,
          milestoneBuildPlan: plan,
        },
      };
    }
  );

  // 11. Update Node Build State Spotlight
  server.registerTool(
    "update_node_build_state",
    {
      title: "Update Node Build State",
      description:
        "Update a node's buildState spotlight ('not_built' | 'building' | 'built' | 'ready_for_test' | 'needs_retest'). Requires files[] (and optional fileOwnership symbol map for shared files) when marking task/patch nodes 'built'.",
      inputSchema: {
        workspacePath: z.string().optional(),
        nodeId: z.string(),
        buildState: BuildStateSchema,
        files: z.array(z.string()).optional(),
        fileOwnership: z.record(z.string(), z.array(z.string())).optional(),
        architecture: z.string().optional(),
        interfaces: z.string().optional(),
        sanityCheck: z.string().optional(),
      },
      _meta: MODEL_AND_APP_META,
    },
    async (args) => {
      const { store, workspacePath } = await stateManager.getStore(
        args.workspacePath
      );
      const { node } = await store.updateNodeBuildState(args);
      const payload = await stateManager.buildPayload(workspacePath);
      return {
        content: [
          {
            type: "text",
            text: `Updated "${node.title}" (${node.id}) buildState -> ${node.buildState}.`,
          },
        ],
        structuredContent: payload,
      };
    }
  );

  // 12. Select an architectural option on a node
  server.registerTool(
    "select_node_option",
    {
      title: "Select Node Option",
      description:
        "Select one of the proposed architectural options on a node and update its status flag.",
      inputSchema: {
        workspacePath: z.string().optional(),
        nodeId: z.string(),
        optionId: z.string(),
        newStatus: z.enum(["red", "yellow", "green"]).optional(),
        blockerReason: z.string().nullable().optional(),
      },
      _meta: MODEL_AND_APP_META,
    },
    async (args) => {
      const { store, workspacePath } = await stateManager.getStore(
        args.workspacePath
      );
      const { node } = await store.selectOption(
        args.nodeId,
        args.optionId,
        args.newStatus ?? "green",
        args.blockerReason ?? null
      );
      const payload = await stateManager.buildPayload(workspacePath);
      return {
        content: [
          {
            type: "text",
            text: `Selected option "${args.optionId}" on "${node.title}" (${node.id}) -> ${node.status.toUpperCase()}.`,
          },
        ],
        structuredContent: payload,
      };
    }
  );

  // 13. Propose Layer 1 plain-English edit
  server.registerTool(
    "propose_layer1_edit",
    {
      title: "Propose Layer 1 Edit",
      description:
        "Submit a plain-English Layer 1 edit on a node; for committed nodes, stages pendingEdit for AI review before changing Layer 2.",
      inputSchema: {
        workspacePath: z.string().optional(),
        nodeId: z.string(),
        newPlainSummary: z.string(),
      },
      _meta: MODEL_AND_APP_META,
    },
    async (args) => {
      const { store, workspacePath } = await stateManager.getStore(
        args.workspacePath
      );
      const { node } = await store.proposeLayer1Edit(
        args.nodeId,
        args.newPlainSummary
      );
      const payload = await stateManager.buildPayload(workspacePath);
      return {
        content: [
          {
            type: "text",
            text:
              node.lifecycle === "ghost"
                ? `Updated Ghost node "${node.title}" summary.`
                : `Staged Layer 1 pendingEdit on "${node.title}" (${node.id}) for AI practicality review.`,
          },
        ],
        structuredContent: payload,
      };
    }
  );

  // 14. Apply reviewed Layer 1 edit
  server.registerTool(
    "apply_reviewed_layer1_edit",
    {
      title: "Apply Reviewed Layer 1 Edit",
      description:
        "Approve or reject a staged pendingEdit after AI impact review with the user.",
      inputSchema: {
        workspacePath: z.string().optional(),
        nodeId: z.string(),
        approved: z.boolean(),
        updatedTechnicalSpec: TechnicalSpecSchema.nullable().optional(),
        newStatus: z.enum(["red", "yellow", "green"]).optional(),
        blockerReason: z.string().nullable().optional(),
      },
      _meta: MODEL_ONLY_META,
    },
    async (args) => {
      const { store, workspacePath } = await stateManager.getStore(
        args.workspacePath
      );
      const { node, retestCheckpointIds } =
        await store.applyReviewedLayer1Edit(args);
      const payload = await stateManager.buildPayload(workspacePath);
      return {
        content: [
          {
            type: "text",
            text: `${args.approved ? "Approved" : "Discarded"} Layer 1 edit on "${node.title}" (${node.id}).${
              retestCheckpointIds.length > 0
                ? ` Flagged checkpoints for re-test: ${retestCheckpointIds.join(", ")}.`
                : ""
            }`,
          },
        ],
        structuredContent: payload,
      };
    }
  );

  // 15. Suggest Yellow-flag resolution
  server.registerTool(
    "suggest_yellow_resolution",
    {
      title: "Suggest Yellow-Flag Resolution",
      description:
        "Attach an AI-suggested resolution to a Yellow-flagged node awaiting explicit user confirmation (never flips status to Green automatically).",
      inputSchema: {
        workspacePath: z.string().optional(),
        nodeId: z.string(),
        summary: z.string(),
        rationale: z.string(),
      },
      _meta: MODEL_ONLY_META,
    },
    async (args) => {
      const { store, workspacePath } = await stateManager.getStore(
        args.workspacePath
      );
      const { node } = await store.suggestYellowResolution(
        args.nodeId,
        args.summary,
        args.rationale
      );
      const payload = await stateManager.buildPayload(workspacePath);
      return {
        content: [
          {
            type: "text",
            text: `Suggested Yellow resolution on "${node.title}" (${node.id}) — status remains YELLOW until user confirms.`,
          },
        ],
        structuredContent: payload,
      };
    }
  );

  // 16. Confirm or reject Yellow-flag resolution
  server.registerTool(
    "confirm_yellow_resolution",
    {
      title: "Confirm Yellow-Flag Resolution",
      description:
        "Confirm (flip Yellow -> Green) or reject (keep Yellow) a pending suggested resolution on a node.",
      inputSchema: {
        workspacePath: z.string().optional(),
        nodeId: z.string(),
        approved: z.boolean(),
      },
      _meta: MODEL_AND_APP_META,
    },
    async (args) => {
      const { store, workspacePath } = await stateManager.getStore(
        args.workspacePath
      );
      const { node } = await store.confirmYellowResolution(
        args.nodeId,
        args.approved
      );
      const payload = await stateManager.buildPayload(workspacePath);
      return {
        content: [
          {
            type: "text",
            text: args.approved
              ? `Confirmed resolution on "${node.title}" (${node.id}) -> GREEN.`
              : `Kept "${node.title}" (${node.id}) as YELLOW.`,
          },
        ],
        structuredContent: payload,
      };
    }
  );

  // 17. Clear / discard / park node
  server.registerTool(
    "clear_roadmap_node",
    {
      title: "Clear or Park Roadmap Node",
      description:
        "Clear unreviewed Ghost nodes immediately, or delete/park committed nodes with downstream dependency safety checks.",
      inputSchema: {
        workspacePath: z.string().optional(),
        nodeId: z.string(),
        forceAction: z.enum(["park", "delete_with_edges"]).optional(),
        parkReason: z.string().optional(),
      },
      _meta: MODEL_AND_APP_META,
    },
    async (args) => {
      const { store, workspacePath } = await stateManager.getStore(
        args.workspacePath
      );
      const result = await store.clearNode(args.nodeId, {
        forceAction: args.forceAction,
        parkReason: args.parkReason,
      });
      const payload = await stateManager.buildPayload(workspacePath);
      return {
        content: [{ type: "text", text: result.message }],
        structuredContent: {
          ...payload,
          clearResult: result,
        },
      };
    }
  );

  // 17b. Promote an idea from Scope Parking Lot back onto the roadmap (preventing stale duplicates)
  server.registerTool(
    "promote_parked_idea",
    {
      title: "Promote Idea from Scope Parking Lot",
      description:
        "Promote a parked idea out of parkingLot onto the active roadmap (as a Ghost node for review or directly as a Committed node) and remove the parked duplicate.",
      inputSchema: {
        workspacePath: z.string().optional(),
        parkedIdOrTitle: z.string(),
        targetLifecycle: z.enum(["ghost", "committed"]).optional(),
        newNodeId: z.string().optional(),
        stage: z.enum(["mvp", "later"]).optional(),
        status: z.enum(["red", "yellow", "green"]).optional(),
        upstreamIds: z.array(z.string()).optional(),
      },
      _meta: MODEL_AND_APP_META,
    },
    async (args) => {
      const { store, workspacePath } = await stateManager.getStore(
        args.workspacePath
      );
      const { node } = await store.promoteFromParkingLot(args);
      const payload = await stateManager.buildPayload(workspacePath);
      return {
        content: [
          {
            type: "text",
            text: `Promoted "${node.title}" (${node.id}) from Scope Parking Lot as ${node.lifecycle} node and removed parked entry.`,
          },
        ],
        structuredContent: payload,
      };
    }
  );

  // 18. Collapse / expand Checkpoint cluster
  server.registerTool(
    "set_checkpoint_collapsed",
    {
      title: "Collapse or Expand Checkpoint",
      description:
        "Toggle whether a Checkpoint milestone cluster is collapsed into a single milestone card or expanded into individual nodes.",
      inputSchema: {
        workspacePath: z.string().optional(),
        checkpointId: z.string(),
        collapsed: z.boolean(),
      },
      _meta: MODEL_AND_APP_META,
    },
    async (args) => {
      const { store, workspacePath } = await stateManager.getStore(
        args.workspacePath
      );
      const { checkpoint } = await store.setCheckpointCollapsed(
        args.checkpointId,
        args.collapsed
      );
      const payload = await stateManager.buildPayload(workspacePath);
      return {
        content: [
          {
            type: "text",
            text: `${args.collapsed ? "Collapsed" : "Expanded"} checkpoint "${checkpoint.title}" (${checkpoint.id}).`,
          },
        ],
        structuredContent: payload,
      };
    }
  );

  // 19. Verify and archive Checkpoint milestone (+ verification receipt & automatic Git restore point)
  server.registerTool(
    "verify_and_archive_checkpoint",
    {
      title: "Verify and Archive Checkpoint",
      description:
        "Mark a Checkpoint verified by the user, record a test/playtest verificationReceipt, move detailed working notes to .dr-roadmap/archive/, collapse the cluster, and save an automatic Git restore point.",
      inputSchema: {
        workspacePath: z.string().optional(),
        checkpointId: z.string(),
        milestoneSummary: z.string().optional(),
        verificationMethod: z
          .enum(["automated_test", "manual_playtest"])
          .optional(),
        verificationNote: z.string().optional(),
      },
      _meta: MODEL_AND_APP_META,
    },
    async (args) => {
      const { store, workspacePath } = await stateManager.getStore(
        args.workspacePath
      );
      const {
        checkpoint,
        archivedFiles,
        gitTagName,
        verificationReceipt,
      } = await store.verifyAndArchiveCheckpoint(
        args.checkpointId,
        args.milestoneSummary,
        {
          verificationMethod: args.verificationMethod,
          verificationNote: args.verificationNote,
        }
      );
      const payload = await stateManager.buildPayload(workspacePath);
      return {
        content: [
          {
            type: "text",
            text: `Verified & archived "${checkpoint.title}" (${archivedFiles.length} files moved to archive, receipt: [${verificationReceipt.method}] ${verificationReceipt.commandOrNote}${
              gitTagName ? `, Git restore point saved at ${gitTagName}` : ""
            }) and collapsed cluster.`,
          },
        ],
        structuredContent: payload,
      };
    }
  );

  // 20. Roll back workspace files to a verified Checkpoint restore point
  server.registerTool(
    "rollback_to_checkpoint",
    {
      title: "Rollback Product Files to Checkpoint Restore Point",
      description:
        "Restore workspace product files to the automatic Git snapshot recorded at a verified Checkpoint while keeping the roadmap graph intact.",
      inputSchema: {
        workspacePath: z.string().optional(),
        checkpointId: z.string(),
      },
      _meta: MODEL_AND_APP_META,
    },
    async (args) => {
      const { store, workspacePath } = await stateManager.getStore(
        args.workspacePath
      );
      const { rollback } = await store.rollbackToCheckpoint(args.checkpointId);
      const payload = await stateManager.buildPayload(workspacePath);
      return {
        content: [
          {
            type: "text",
            text: `Rolled back product files to "${rollback.tagName}" (${rollback.restoredCommitHash.slice(0, 8)}). Pre-rollback state backed up at "${rollback.backupTagName}".`,
          },
        ],
        structuredContent: payload,
      };
    }
  );

  // 21. Generate context-hygienic Handoff Packet
  server.registerTool(
    "get_handoff_packet",
    {
      title: "Get Build or Patch Handoff Packet",
      description:
        "Generate a compact build_new or modify_existing handoff packet for a committed non-Red node.",
      inputSchema: {
        workspacePath: z.string().optional(),
        nodeId: z.string(),
      },
      _meta: MODEL_ONLY_META,
    },
    async (args) => {
      const { store } = await stateManager.getStore(args.workspacePath);
      const graph = await store.load();
      const packet = buildHandoffPacket(graph, args.nodeId);
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(packet, null, 2),
          },
        ],
        structuredContent: { packet },
      };
    }
  );

  // 22. Capture a project-isolated Field Note (with optional screenshot saved strictly under .dr-roadmap/field-notes/)
  server.registerTool(
    "add_field_note",
    {
      title: "Add Project Field Note & Screenshot",
      description:
        "Save an observation or playtest Field Note (and optional base64 screenshot imageDataUrl decoded strictly into <ProjectRoot>/.dr-roadmap/field-notes/ + Obsidian Attachments/), optionally flagging it quietly for the next AI prompt without interrupting.",
      inputSchema: {
        workspacePath: z.string().optional(),
        id: z.string().optional(),
        noteText: z.string(),
        pinnedNodeId: z.string().nullable().optional(),
        imageDataUrl: z
          .string()
          .nullable()
          .optional()
          .describe("Optional data:image/png;base64,... screenshot saved to disk and stripped from JSON"),
        flaggedForNextTurn: z.boolean().optional(),
      },
      _meta: MODEL_AND_APP_META,
    },
    async (args) => {
      const { store, workspacePath } = await stateManager.getStore(
        args.workspacePath
      );
      const { fieldNote, imageAbsPath } = await store.addFieldNote(args);
      const payload = await stateManager.buildPayload(workspacePath);
      return {
        content: [
          {
            type: "text",
            text: `Saved Field Note "${fieldNote.id}"${
              fieldNote.pinnedNodeId ? ` on card "${fieldNote.pinnedNodeId}"` : ""
            }${fieldNote.flaggedForNextTurn ? " [FLAGGED FOR NEXT AI PROMPT]" : ""}${
              imageAbsPath ? ` (Screenshot saved to ${imageAbsPath})` : ""
            }.\n${formatPayloadSummaryForModel(payload)}`,
          },
        ],
        structuredContent: {
          ...payload,
          createdFieldNote: fieldNote,
        },
      };
    }
  );

  // 23. Toggle Field Note next-turn flag, resolve, or promote in 1 click to Bug/Patch or Ghost
  server.registerTool(
    "update_field_note",
    {
      title: "Update or Promote Field Note",
      description:
        "Toggle a Field Note's flaggedForNextTurn marker, mark it resolved, edit its text/pinned card, or promote it directly into a Bug/Patch card ('to_bug_patch') or Ghost concept ('to_ghost').",
      inputSchema: {
        workspacePath: z.string().optional(),
        noteId: z.string(),
        noteText: z.string().optional(),
        pinnedNodeId: z.string().nullable().optional(),
        flaggedForNextTurn: z.boolean().optional(),
        status: z.enum(["open", "resolved"]).optional(),
        promoteAction: z.enum(["to_bug_patch", "to_ghost"]).optional(),
        culpritNodeId: z.string().optional(),
        promotedTitle: z.string().optional(),
      },
      _meta: MODEL_AND_APP_META,
    },
    async (args) => {
      const { store, workspacePath } = await stateManager.getStore(
        args.workspacePath
      );
      const { fieldNote, promotedNode, retestCheckpointIds } =
        await store.updateFieldNote(args);
      const payload = await stateManager.buildPayload(workspacePath);
      const promoMsg = promotedNode
        ? ` Promoted to ${promotedNode.lifecycle === "ghost" ? "Ghost concept" : "Bug/Patch card"} "${promotedNode.title}" (${promotedNode.id})${
            retestCheckpointIds?.length
              ? ` [Checkpoints flagged for re-test: ${retestCheckpointIds.join(", ")}]`
              : ""
          }.`
        : "";
      return {
        content: [
          {
            type: "text",
            text: `Updated Field Note "${fieldNote.id}" [status=${fieldNote.status}, flagged=${fieldNote.flaggedForNextTurn}].${promoMsg}\n${formatPayloadSummaryForModel(payload)}`,
          },
        ],
        structuredContent: {
          ...payload,
          updatedFieldNote: fieldNote,
          ...(promotedNode ? { promotedNode } : {}),
        },
      };
    }
  );

  // 24. App-only helper: load screenshot preview data URL on demand (keeps open_roadmap < 1 MiB)
  server.registerTool(
    "app_get_field_note_image",
    {
      title: "Load Field Note Screenshot Preview",
      description:
        "Load the base64 image data URL for a saved Field Note screenshot from <ProjectRoot>/.dr-roadmap/field-notes/.",
      inputSchema: {
        workspacePath: z.string().optional(),
        noteId: z.string(),
      },
      _meta: APP_ONLY_META,
    },
    async (args) => {
      const { store } = await stateManager.getStore(args.workspacePath);
      const image = await store.readFieldNoteImage(args.noteId);
      return {
        content: [
          {
            type: "text",
            text: `Loaded screenshot preview for Field Note "${args.noteId}" (${image.mimeType}).`,
          },
        ],
        structuredContent: image,
      };
    }
  );

  // 25. App-only helper: queue a node for AI review
  server.registerTool(
    "app_queue_node_for_review",
    {
      title: "Queue Node for AI Review",
      description: "Mark or unmark a node as queuedForReview on disk.",
      inputSchema: {
        workspacePath: z.string().optional(),
        nodeId: z.string(),
        queued: z.boolean().default(true),
      },
      _meta: APP_ONLY_META,
    },
    async (args) => {
      const { store, workspacePath } = await stateManager.getStore(
        args.workspacePath
      );
      const graph = await store.load();
      const node = graph.nodes.find((n) => n.id === args.nodeId);
      if (!node) {
        throw new Error(`Node "${args.nodeId}" not found.`);
      }
      node.queuedForReview = args.queued;
      node.updatedAt = new Date().toISOString();
      await store.save(graph);
      const payload = await stateManager.buildPayload(workspacePath);
      return {
        content: [
          {
            type: "text",
            text: `Queued "${node.title}" (${node.id}) for review = ${args.queued}.`,
          },
        ],
        structuredContent: payload,
      };
    }
  );

  // 26. App-only helper: persist dragged node coordinates immediately
  server.registerTool(
    "app_save_positions",
    {
      title: "Save Node Positions",
      description: "Persist dragged xy coordinates to .dr-roadmap/graph.json.",
      inputSchema: {
        workspacePath: z.string().optional(),
        positions: z.record(
          z.string(),
          z.object({ x: z.number(), y: z.number() })
        ),
      },
      _meta: APP_ONLY_META,
    },
    async (args) => {
      const { store, workspacePath } = await stateManager.getStore(
        args.workspacePath
      );
      await store.updatePositions(args.positions);
      const payload = await stateManager.buildPayload(workspacePath);
      return {
        content: [{ type: "text", text: "Saved node positions." }],
        structuredContent: payload,
      };
    }
  );

  // 27. App-only human security switch: toggle Strict Gate vs. Quick Edit (AI model cannot see or invoke this tool!)
  server.registerTool(
    "app_set_enforcement_mode",
    {
      title: "Set Execution Enforcement Gate Mode",
      description:
        "Human-only UI toggle switching enforcementMode between 'strict_gate' and 'quick_edit'.",
      inputSchema: {
        workspacePath: z.string().optional(),
        enforcementMode: z.enum(["strict_gate", "quick_edit"]),
      },
      _meta: APP_ONLY_META,
    },
    async (args) => {
      const { store, workspacePath } = await stateManager.getStore(
        args.workspacePath
      );
      await store.setEnforcementMode(args.enforcementMode);
      const payload = await stateManager.buildPayload(workspacePath);
      return {
        content: [
          {
            type: "text",
            text: `Set enforcementMode -> ${args.enforcementMode}.`,
          },
        ],
        structuredContent: payload,
      };
    }
  );

  // 28. Switch explicit project phase between 'planning' and 'build_maintenance' (Decision 12)
  server.registerTool(
    "set_phase_mode",
    {
      title: "Set Project Phase Mode",
      description:
        "Switch Dr. Roadmap's explicit phaseMode between 'planning' (stage new ideas on Ghost lane) and 'build_maintenance' (active coding or repo maintenance).",
      inputSchema: {
        workspacePath: z.string().optional(),
        phaseMode: z.enum(["planning", "build_maintenance"]),
      },
      _meta: MODEL_AND_APP_META,
    },
    async (args) => {
      const { store, workspacePath } = await stateManager.getStore(
        args.workspacePath
      );
      await store.setPhaseMode(args.phaseMode);
      const payload = await stateManager.buildPayload(workspacePath);
      return {
        content: [
          {
            type: "text",
            text: `Switched phaseMode -> ${args.phaseMode.toUpperCase()}.\n${formatPayloadSummaryForModel(payload)}`,
          },
        ],
        structuredContent: payload,
      };
    }
  );

  // 29. App-only human Strictness Dial: switch approvalPolicy between 'hands_on', 'balanced', and 'fast_prototype' (Decision 14)
  server.registerTool(
    "app_set_approval_policy",
    {
      title: "Set Creative Approval Strictness Policy",
      description:
        "Human-only UI Strictness Dial setting approvalPolicy ('hands_on' | 'balanced' | 'fast_prototype').",
      inputSchema: {
        workspacePath: z.string().optional(),
        approvalPolicy: z.enum(["hands_on", "balanced", "fast_prototype"]),
      },
      _meta: APP_ONLY_META,
    },
    async (args) => {
      const { store, workspacePath } = await stateManager.getStore(
        args.workspacePath
      );
      await store.setApprovalPolicy(args.approvalPolicy);
      const payload = await stateManager.buildPayload(workspacePath);
      return {
        content: [
          {
            type: "text",
            text: `Set approvalPolicy -> ${args.approvalPolicy}.`,
          },
        ],
        structuredContent: payload,
      };
    }
  );
}
