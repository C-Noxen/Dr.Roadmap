/**
 * Fast (<15ms) Antigravity lifecycle hook runner for Dr. Roadmap (Decisions 11, 12 & 13).
 *
 * - Exits immediately with zero overhead when the active workspace does not contain `.dr-roadmap/graph.json`.
 * - PreInvocation (`invocationNum === 0`): Injects concise live phaseMode, enforcementMode, building spotlight,
 *   and flagged Field Note reminder at the start of each user turn.
 * - PreToolUse:
 *   1. Always blocks raw file-tool tampering with `.dr-roadmap/` internal files.
 *   2. When `enforcementMode === "strict_gate"`, blocks product code file edits unless a roadmap node is `"building"`
 *      (allowing Antigravity artifact/scratch paths and `.obsidian` vault Markdown notes).
 * - Stop (`!continuationActive && fullyIdle && terminationReason === "NO_TOOL_CALL"`):
 *   Prompts the agent to sync `update_node_build_state` if workspace product files were modified during the turn
 *   without updating `.dr-roadmap/graph.json` afterward.
 */

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

function readStdinSync() {
  try {
    return fs.readFileSync(0, "utf8");
  } catch {
    return "";
  }
}

function findProjectRootWithRoadmap(candidates) {
  for (const raw of candidates) {
    if (!raw || typeof raw !== "string") continue;
    let cur = path.resolve(raw);
    for (let depth = 0; depth < 6; depth++) {
      const gPath = path.join(cur, ".dr-roadmap", "graph.json");
      if (fs.existsSync(gPath)) {
        return { projectRoot: cur, graphPath: gPath };
      }
      const parent = path.dirname(cur);
      if (parent === cur) break;
      cur = parent;
    }
  }
  return null;
}

function extractTargetFilePath(args) {
  if (!args || typeof args !== "object") return null;
  for (const key of ["Path", "TargetFile", "path", "filePath", "file_path"]) {
    if (typeof args[key] === "string" && args[key].trim()) {
      return args[key].trim();
    }
  }
  return null;
}

function isSubPath(parentDir, candidatePath) {
  const rel = path.relative(path.resolve(parentDir), path.resolve(candidatePath));
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

function isInsideObsidianVaultMarkdown(projectRoot, targetAbsPath, graph) {
  if (!targetAbsPath.toLowerCase().endsWith(".md")) return false;
  if (graph?.obsidianVaultRelPath && graph.obsidianVaultRelPath !== ".") {
    const vaultAbs = path.resolve(projectRoot, graph.obsidianVaultRelPath);
    if (isSubPath(vaultAbs, targetAbsPath)) return true;
  }
  // Walk up from target file to projectRoot checking for `.obsidian` folder
  let dir = path.dirname(targetAbsPath);
  const rootResolved = path.resolve(projectRoot);
  while (isSubPath(rootResolved, dir)) {
    if (dir !== rootResolved && fs.existsSync(path.join(dir, ".obsidian"))) {
      return true;
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return false;
}

function getTurnTrackerPath(conversationId) {
  const safeId = String(conversationId || "default").replace(/[^a-zA-Z0-9._-]/g, "_");
  return path.join(os.tmpdir(), `dr-roadmap-hook-${safeId}.json`);
}

function emitJson(obj) {
  process.stdout.write(JSON.stringify(obj));
}

const HUMAN_APPROVAL_MCP_TOOLS = new Set([
  "verify_and_archive_checkpoint",
  "confirm_yellow_resolution",
  "approve_creative_assumption",
  "apply_reviewed_layer1_edit",
]);

function extractApprovalToolName(toolName, args) {
  const lower = String(toolName || "").toLowerCase();
  if (lower === "call_mcp_tool") {
    const inner = String(args?.ToolName || args?.toolName || "").toLowerCase();
    return HUMAN_APPROVAL_MCP_TOOLS.has(inner) ? inner : null;
  }
  for (const protectedTool of HUMAN_APPROVAL_MCP_TOOLS) {
    if (lower === protectedTool || lower.endsWith(`_${protectedTool}`)) {
      return protectedTool;
    }
  }
  return null;
}

export function evaluateHookPayload(payload) {
  const event = payload?.hookEventName || "";
  const mcpWorkspaceArg =
    payload?.toolCall?.args?.Arguments?.workspacePath ||
    payload?.toolCall?.args?.workspacePath;
  const candidates = [
    mcpWorkspaceArg,
    payload?.cwd,
    ...(Array.isArray(payload?.workspacePaths) ? payload.workspacePaths : []),
  ];

  const found = findProjectRootWithRoadmap(candidates);
  if (!found) {
    return event === "Stop" ? { decision: "allow" } : {};
  }

  let graph;
  try {
    graph = JSON.parse(fs.readFileSync(found.graphPath, "utf8"));
  } catch {
    return event === "Stop" ? { decision: "allow" } : {};
  }

  const enforcementMode =
    graph.enforcementMode === "quick_edit" ? "quick_edit" : "strict_gate";
  const nodes = Array.isArray(graph.nodes) ? graph.nodes : [];
  const hasUnbuiltWork = nodes.some(
    (n) =>
      n.lifecycle === "committed" &&
      n.nodeType !== "goal" &&
      n.buildState !== "built" &&
      !(n.nodeType === "checkpoint" && n.checkpointMeta?.userVerified)
  );
  const phaseMode =
    graph.phaseMode === "planning" || graph.phaseMode === "build_maintenance"
      ? graph.phaseMode
      : hasUnbuiltWork
        ? "build_maintenance"
        : "planning";

  const buildingNodes = nodes.filter((n) => n.buildState === "building");
  const awaitingTestNodes = nodes.filter(
    (n) => n.buildState === "ready_for_test" || n.buildState === "needs_retest"
  );
  const flaggedNotes = (Array.isArray(graph.fieldNotes) ? graph.fieldNotes : []).filter(
    (fn) => fn.status !== "resolved" && fn.flaggedForNextTurn
  );

  // 1. PreInvocation: Inject concise turn-start state snapshot once per user turn (invocationNum === 0)
  if (event === "PreInvocation") {
    if (payload?.invocationNum !== 0) {
      return {};
    }
    const trackerPath = getTurnTrackerPath(payload?.conversationId);
    try {
      fs.rmSync(trackerPath, { force: true });
    } catch {
      // Ignore
    }

    const modeSummary = `[Dr. Roadmap Active (${found.projectRoot}) — Phase: ${
      phaseMode === "planning" ? "PLANNING" : "BUILD/MAINTENANCE"
    } | Gate: ${
      enforcementMode === "strict_gate" ? "STRICT" : "QUICK_EDIT"
    } | Building: ${
      buildingNodes.map((n) => n.id).join(", ") || "None"
    } | Awaiting Test: ${
      awaitingTestNodes.map((n) => n.id).join(", ") || "None"
    } | Flagged Notes: ${flaggedNotes.length}]`;

    const guidance =
      phaseMode === "planning"
        ? "Phase is PLANNING: discuss ONE issue at a time with why it exists + 2-3 options before approval, and stage new candidate features as Ghost cards (submit_ghost_concept). If the user is asking for non-planning maintenance work instead, remind them to flip the toolbar switch to Build/Maintenance."
        : "Phase is BUILD/MAINTENANCE: keep node buildState & owned files[] synced via update_node_build_state. If the user starts brainstorming new multi-feature scope, remind them to flip the toolbar switch to Planning so ideas are staged visually.";

    const flagNotice =
      flaggedNotes.length > 0
        ? ` URGENT: ${flaggedNotes.length} flagged Field Note(s) awaiting inspection—call get_roadmap_state and read_file on attached screenshot paths first!`
        : "";

    return {
      injectSteps: [
        {
          systemMessage: {
            systemMessage: `${modeSummary}\n${guidance}${flagNotice}`,
          },
        },
      ],
      terminationBehavior: "",
    };
  }

  // 2. PreToolUse: Protect .dr-roadmap/ tampering + enforce Strict Gate on workspace file edits
  if (event === "PreToolUse") {
    const toolName = String(payload?.toolCall?.name || "").toLowerCase();
    const args = payload?.toolCall?.args || {};

    // Decision 13: Require explicit human permission (force_ask) when AI invokes approval tools in Strict Gate mode
    const approvalTool = extractApprovalToolName(toolName, args);
    if (approvalTool && enforcementMode === "strict_gate") {
      return {
        decision: "force_ask",
        reason: `Dr. Roadmap Strict Gate: Confirm human sign-off before AI executes "${approvalTool}" (clicking Verify/Approve directly inside the Dr. Roadmap UI runs in 1 click without this prompt).`,
      };
    }

    if (toolName === "run_command") {
      const cmd = String(args.CommandLine || args.command || "");
      const mentionsGraphJson =
        /\.dr-roadmap[\\/]+graph\.json/i.test(cmd);
      const looksMutating =
        /(Set-Content|Out-File|Add-Content|Copy-Item|Move-Item|Remove-Item|writeFile|>\s*["']?[^|]*graph\.json)/i.test(
          cmd
        );
      if (mentionsGraphJson && looksMutating) {
        return {
          decision: "deny",
          reason:
            "Dr. Roadmap Integrity Guard: Do not mutate .dr-roadmap/graph.json via shell commands. Use dr-roadmap_roadmap MCP tools (or ask the user to toggle Quick Edit in the UI).",
        };
      }
      return { decision: "allow" };
    }

    if (
      toolName === "write_file" ||
      toolName === "edit_file" ||
      toolName.includes("replace_file")
    ) {
      const rawPath = extractTargetFilePath(args);
      if (!rawPath) {
        return { decision: "allow" };
      }

      const targetAbs = path.isAbsolute(rawPath)
        ? path.resolve(rawPath)
        : path.resolve(payload?.cwd || found.projectRoot, rawPath);

      // Always protect .dr-roadmap/ internal managed files from direct file-tool edits
      const roadmapInternalDir = path.join(found.projectRoot, ".dr-roadmap");
      if (isSubPath(roadmapInternalDir, targetAbs)) {
        return {
          decision: "deny",
          reason:
            "Dr. Roadmap Integrity Guard: Direct file edits inside .dr-roadmap/ are blocked. Use dr-roadmap_roadmap MCP tools to update roadmap state.",
        };
      }

      // Allow edits outside this project workspace (e.g. Antigravity brain/artifacts/scratch)
      if (!isSubPath(found.projectRoot, targetAbs)) {
        return { decision: "allow" };
      }
      if (
        payload?.artifactDirectoryPath &&
        isSubPath(payload.artifactDirectoryPath, targetAbs)
      ) {
        return { decision: "allow" };
      }

      // Allow Obsidian design-vault Markdown notes during planning discussions
      if (isInsideObsidianVaultMarkdown(found.projectRoot, targetAbs, graph)) {
        return { decision: "allow" };
      }

      if (enforcementMode === "strict_gate" && buildingNodes.length === 0) {
        return {
          decision: "deny",
          reason:
            "Dr. Roadmap Strict Gate is ON: No roadmap card is currently in 'building' state. Discuss the issue & options with the user first and activate a 'building' card via start_milestone_build / update_node_build_state — or ask the user to toggle 'Quick Edit' in the Dr. Roadmap toolbar for fast ad-hoc edits.",
        };
      }

      // Record product file edit timestamp so Stop hook can verify roadmap state sync
      const trackerPath = getTurnTrackerPath(payload?.conversationId);
      try {
        fs.writeFileSync(
          trackerPath,
          JSON.stringify({
            projectRoot: found.projectRoot,
            lastEditAtMs: Date.now(),
            lastEditedFile: path.relative(found.projectRoot, targetAbs),
          }),
          "utf8"
        );
      } catch {
        // Ignore temp write errors
      }

      return { decision: "allow" };
    }

    return { decision: "allow" };
  }

  // 3. Stop: Verify roadmap state was synced after editing workspace product files
  if (event === "Stop") {
    if (
      payload?.continuationActive ||
      payload?.fullyIdle === false ||
      payload?.terminationReason !== "NO_TOOL_CALL"
    ) {
      return { decision: "allow" };
    }

    const trackerPath = getTurnTrackerPath(payload?.conversationId);
    if (!fs.existsSync(trackerPath)) {
      return { decision: "allow" };
    }

    let tracker;
    try {
      tracker = JSON.parse(fs.readFileSync(trackerPath, "utf8"));
      fs.rmSync(trackerPath, { force: true });
    } catch {
      return { decision: "allow" };
    }

    const graphUpdatedMs = Date.parse(graph.updatedAt || "") || 0;
    if (tracker?.lastEditAtMs && tracker.lastEditAtMs > graphUpdatedMs + 50) {
      return {
        decision: "continue",
        reason: `Dr. Roadmap Turn-End Sync Check: Product file "${tracker.lastEditedFile}" was modified during this turn, but .dr-roadmap/graph.json has not been updated since that edit. If a 'building' node finished, call update_node_build_state (with owned files[]); otherwise verify roadmap state is in sync before concluding.`,
      };
    }

    return { decision: "allow" };
  }

  return {};
}

const isMain =
  process.argv[1] &&
  path.resolve(process.argv[1]).toLowerCase().endsWith("hook_runner.mjs");

if (isMain) {
  const raw = readStdinSync();
  if (!raw.trim()) {
    emitJson({});
    process.exit(0);
  }
  try {
    const parsed = JSON.parse(raw);
    emitJson(evaluateHookPayload(parsed));
  } catch {
    emitJson({});
  }
}
