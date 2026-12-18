import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import {
  CandidateWorkspace,
  getMvpAnalysis,
  MIRROR_MARKER,
  MvpAnalysis,
  ObsidianScanResult,
  resolveFieldNoteImageAbsPath,
  RoadmapGraph,
  RoadmapStore,
  topologicalSort,
} from "../core/index.js";

export interface PersistedServerState {
  activeWorkspacePath: string;
  recentWorkspaces: string[];
  updatedAt: string;
}

export interface RoadmapAppPayload {
  [key: string]: unknown;
  workspacePath: string;
  recentWorkspaces: string[];
  candidateWorkspaces: CandidateWorkspace[];
  /** True when Antigravity opened the view from `+` menu / sidebar with `{}` (no window folder arg). */
  launchedWithoutWorkspaceArg: boolean;
  graph: RoadmapGraph;
  mvpAnalysis: MvpAnalysis;
  topologicalOrder: string[];
  queuedReviewNodeIds: string[];
  obsidianScan: ObsidianScanResult;
}

async function dirExists(p: string): Promise<boolean> {
  try {
    const st = await fs.stat(p);
    return st.isDirectory();
  } catch {
    return false;
  }
}

async function fileExists(p: string): Promise<boolean> {
  try {
    const st = await fs.stat(p);
    return st.isFile();
  } catch {
    return false;
  }
}

/**
 * Shallow, fast inspection (< 5ms per directory) checking if `dirPath` looks like an active
 * or brand-new Dr. Roadmap / Obsidian project folder (checks root + 1 child level for `.obsidian`).
 */
async function inspectCandidateDir(
  dirPath: string,
  alwaysInclude = false
): Promise<CandidateWorkspace | null> {
  const abs = path.resolve(dirPath);
  if (!(await dirExists(abs))) return null;

  const hasRoadmap = await fileExists(
    path.join(abs, ".dr-roadmap", "graph.json")
  );
  let hasObsidianVault = await dirExists(path.join(abs, ".obsidian"));
  let latestMtime = 0;
  let noteCount = 0;

  try {
    const rootStat = await fs.stat(abs);
    latestMtime = rootStat.mtimeMs;
    const entries = await fs.readdir(abs, { withFileTypes: true });

    for (const entry of entries) {
      if (
        entry.name === "node_modules" ||
        entry.name === ".git" ||
        entry.name === "dist" ||
        entry.name === "dist-ui"
      ) {
        continue;
      }
      const childPath = path.join(abs, entry.name);
      if (entry.isFile() && entry.name.toLowerCase().endsWith(".md")) {
        try {
          const head = await fs.readFile(childPath, "utf8");
          if (!head.trimStart().startsWith(MIRROR_MARKER)) {
            noteCount++;
          }
          const st = await fs.stat(childPath);
          if (st.mtimeMs > latestMtime) latestMtime = st.mtimeMs;
        } catch {
          // Ignore
        }
      } else if (entry.isDirectory() && entry.name !== ".obsidian" && entry.name !== ".dr-roadmap") {
        // Check 1 level down for a dropped Obsidian vault copy (e.g. `Auto Building Roadmap Vers_0.01/.obsidian`)
        if (await dirExists(path.join(childPath, ".obsidian"))) {
          hasObsidianVault = true;
          try {
            const subEntries = await fs.readdir(childPath, { withFileTypes: true });
            for (const sub of subEntries) {
              if (sub.isFile() && sub.name.toLowerCase().endsWith(".md")) {
                const subMd = path.join(childPath, sub.name);
                const head = await fs.readFile(subMd, "utf8");
                if (!head.trimStart().startsWith(MIRROR_MARKER)) {
                  noteCount++;
                }
                const st = await fs.stat(subMd);
                if (st.mtimeMs > latestMtime) latestMtime = st.mtimeMs;
              }
            }
          } catch {
            // Ignore
          }
        }
      }
    }

    if (hasRoadmap) {
      const gStat = await fs.stat(path.join(abs, ".dr-roadmap", "graph.json"));
      if (gStat.mtimeMs > latestMtime) latestMtime = gStat.mtimeMs;
    }
  } catch {
    return null;
  }

  if (!alwaysInclude && !hasRoadmap && !hasObsidianVault) {
    return null;
  }

  return {
    workspacePath: abs,
    name: path.basename(abs) || abs,
    hasRoadmap,
    hasObsidianVault,
    noteCount,
    lastModifiedAt: new Date(latestMtime || Date.now()).toISOString(),
  };
}

export class WorkspaceStateManager {
  readonly dataDir: string;
  readonly stateFilePath: string;
  readonly defaultWorkspacePath: string;

  constructor(options?: { dataDir?: string; defaultWorkspacePath?: string }) {
    const rawDataDir = options?.dataDir?.trim();
    const resolvedDataDir =
      rawDataDir && !rawDataDir.includes("${")
        ? path.resolve(rawDataDir)
        : path.join(os.homedir(), ".gemini", "config", "plugin_data", "dr-roadmap");

    this.dataDir = resolvedDataDir;
    this.stateFilePath = path.join(this.dataDir, "state.json");
    this.defaultWorkspacePath = path.resolve(
      options?.defaultWorkspacePath ??
        process.env.DR_ROADMAP_DEFAULT_WORKSPACE ??
        process.cwd()
    );
  }

  async readState(): Promise<PersistedServerState> {
    try {
      const raw = await fs.readFile(this.stateFilePath, "utf8");
      const parsed = JSON.parse(raw) as Partial<PersistedServerState>;
      if (parsed.activeWorkspacePath && typeof parsed.activeWorkspacePath === "string") {
        const rawActive = path.resolve(parsed.activeWorkspacePath);
        const rawRecent = Array.isArray(parsed.recentWorkspaces)
          ? parsed.recentWorkspaces.map((p) => path.resolve(p))
          : [rawActive];

        // Auto-prune any project folders that were deleted from disk so zero stale traces remain
        const survivingRecent: string[] = [];
        for (const candidate of rawRecent) {
          if (await dirExists(candidate)) {
            survivingRecent.push(candidate);
          }
        }

        const activeExists = await dirExists(rawActive);
        const nextActive = activeExists
          ? rawActive
          : survivingRecent[0] ?? this.defaultWorkspacePath;

        if (!survivingRecent.some((p) => p.toLowerCase() === nextActive.toLowerCase())) {
          if (await dirExists(nextActive)) {
            survivingRecent.unshift(nextActive);
          }
        }

        if (!activeExists || survivingRecent.length !== rawRecent.length) {
          const prunedState: PersistedServerState = {
            activeWorkspacePath: nextActive,
            recentWorkspaces: survivingRecent,
            updatedAt: new Date().toISOString(),
          };
          await fs.mkdir(this.dataDir, { recursive: true });
          await fs
            .writeFile(
              this.stateFilePath,
              JSON.stringify(prunedState, null, 2) + "\n",
              "utf8"
            )
            .catch(() => undefined);
          return prunedState;
        }

        return {
          activeWorkspacePath: nextActive,
          recentWorkspaces: survivingRecent,
          updatedAt: parsed.updatedAt ?? new Date().toISOString(),
        };
      }
    } catch {
      // Fall back to default state on first run
    }
    return {
      activeWorkspacePath: this.defaultWorkspacePath,
      recentWorkspaces: [this.defaultWorkspacePath],
      updatedAt: new Date().toISOString(),
    };
  }

  /**
   * Discovers all known recent projects PLUS sibling folders in parent `Dev` / `Desktop` / `Documents`
   * directories that contain `.dr-roadmap` or `.obsidian`, sorted most-recently-modified first!
   */
  async discoverCandidateWorkspaces(
    recentWorkspaces: string[]
  ): Promise<CandidateWorkspace[]> {
    const seenLower = new Map<string, boolean>(); // pathLower -> alwaysInclude
    for (const r of recentWorkspaces) {
      seenLower.set(path.resolve(r).toLowerCase(), true);
    }

    const parentRootsToScan = new Set<string>();
    for (const r of [this.defaultWorkspacePath, ...recentWorkspaces]) {
      parentRootsToScan.add(path.dirname(path.resolve(r)));
    }
    const home = os.homedir();
    parentRootsToScan.add(path.join(home, "Dev"));
    parentRootsToScan.add(path.join(home, "Desktop"));
    parentRootsToScan.add(path.join(home, "Documents"));

    const dirsToInspect: Array<{ fullPath: string; alwaysInclude: boolean }> =
      recentWorkspaces.map((p) => ({
        fullPath: path.resolve(p),
        alwaysInclude: true,
      }));

    for (const parentRoot of parentRootsToScan) {
      try {
        const entries = await fs.readdir(parentRoot, { withFileTypes: true });
        for (const entry of entries) {
          if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
          const candidatePath = path.resolve(parentRoot, entry.name);
          const key = candidatePath.toLowerCase();
          if (!seenLower.has(key)) {
            seenLower.set(key, false);
            dirsToInspect.push({
              fullPath: candidatePath,
              alwaysInclude: false,
            });
          }
        }
      } catch {
        // Parent root doesn't exist or isn't readable — skip cleanly
      }
    }

    const results: CandidateWorkspace[] = [];
    for (const item of dirsToInspect) {
      const info = await inspectCandidateDir(item.fullPath, item.alwaysInclude);
      if (info) {
        results.push(info);
      }
    }

    // Sort most recently modified first so a brand-new test concept folder sits at #1
    results.sort(
      (a, b) =>
        new Date(b.lastModifiedAt).getTime() -
        new Date(a.lastModifiedAt).getTime()
    );
    return results;
  }

  async adoptIdeRootsIfNew(ideRootPaths: string[]): Promise<void> {
    if (ideRootPaths.length === 0) return;
    const current = await this.readState();
    const knownLower = new Set(
      current.recentWorkspaces.map((p) => p.toLowerCase())
    );

    const resolvedRoots = ideRootPaths.map((p) => path.resolve(p));
    const brandNewRoot = resolvedRoots.find(
      (p) => !knownLower.has(p.toLowerCase())
    );

    if (brandNewRoot) {
      await this.resolveWorkspace(brandNewRoot);
      return;
    }

    let changed = false;
    const nextRecent = [...current.recentWorkspaces];
    for (const r of resolvedRoots) {
      if (!nextRecent.some((p) => p.toLowerCase() === r.toLowerCase())) {
        nextRecent.push(r);
        changed = true;
      }
    }
    if (changed) {
      await fs.mkdir(this.dataDir, { recursive: true });
      await fs.writeFile(
        this.stateFilePath,
        JSON.stringify(
          {
            activeWorkspacePath: current.activeWorkspacePath,
            recentWorkspaces: nextRecent.slice(0, 15),
            updatedAt: new Date().toISOString(),
          },
          null,
          2
        ) + "\n",
        "utf8"
      );
    }
  }

  async resolveWorkspace(requestedWorkspacePath?: string): Promise<{
    workspacePath: string;
    recentWorkspaces: string[];
  }> {
    const current = await this.readState();
    if (!requestedWorkspacePath || !requestedWorkspacePath.trim()) {
      return {
        workspacePath: current.activeWorkspacePath,
        recentWorkspaces: current.recentWorkspaces,
      };
    }

    const nextPath = path.resolve(requestedWorkspacePath.trim());
    const recent = [
      nextPath,
      ...current.recentWorkspaces.filter(
        (p) => p.toLowerCase() !== nextPath.toLowerCase()
      ),
    ].slice(0, 15);

    const nextState: PersistedServerState = {
      activeWorkspacePath: nextPath,
      recentWorkspaces: recent,
      updatedAt: new Date().toISOString(),
    };

    await fs.mkdir(this.dataDir, { recursive: true });
    await fs.writeFile(
      this.stateFilePath,
      JSON.stringify(nextState, null, 2) + "\n",
      "utf8"
    );

    return {
      workspacePath: nextPath,
      recentWorkspaces: recent,
    };
  }

  async getStore(requestedWorkspacePath?: string): Promise<{
    store: RoadmapStore;
    workspacePath: string;
    recentWorkspaces: string[];
  }> {
    const { workspacePath, recentWorkspaces } = await this.resolveWorkspace(
      requestedWorkspacePath
    );
    return {
      store: new RoadmapStore(workspacePath),
      workspacePath,
      recentWorkspaces,
    };
  }

  async buildPayload(
    requestedWorkspacePath?: string,
    initMeta?: {
      projectName?: string;
      projectGoal?: string;
      launchedWithoutWorkspaceArg?: boolean;
    }
  ): Promise<RoadmapAppPayload> {
    const { store, workspacePath, recentWorkspaces } = await this.getStore(
      requestedWorkspacePath
    );
    const graph = await store.loadOrCreate(
      initMeta?.projectName,
      initMeta?.projectGoal
    );
    const mvpAnalysis = getMvpAnalysis(graph);
    const topologicalOrder = topologicalSort(graph).map((n) => n.id);
    const queuedReviewNodeIds = graph.nodes
      .filter((n) => n.queuedForReview)
      .map((n) => n.id);
    const obsidianScan = await store.scanObsidian();
    const candidateWorkspaces =
      await this.discoverCandidateWorkspaces(recentWorkspaces);

    return {
      workspacePath,
      recentWorkspaces,
      candidateWorkspaces,
      launchedWithoutWorkspaceArg: Boolean(initMeta?.launchedWithoutWorkspaceArg),
      graph,
      mvpAnalysis,
      topologicalOrder,
      queuedReviewNodeIds,
      obsidianScan,
    };
  }
}

export function formatPayloadSummaryForModel(payload: RoadmapAppPayload): string {
  const { graph, workspacePath, mvpAnalysis, queuedReviewNodeIds, obsidianScan } =
    payload;
  const ghostCount = graph.nodes.filter((n) => n.lifecycle === "ghost").length;
  const committedCount = graph.nodes.filter(
    (n) => n.lifecycle === "committed"
  ).length;
  const archivedCount = graph.nodes.filter(
    (n) => n.lifecycle === "archived"
  ).length;
  const fieldNotes = graph.fieldNotes ?? [];
  const flaggedNotes = fieldNotes.filter(
    (fn) => fn.status === "open" && fn.flaggedForNextTurn
  );

  const flaggedLines: string[] = [];
  if (flaggedNotes.length > 0) {
    flaggedLines.push(
      `Flagged Field Notes for This Turn (${flaggedNotes.length} — inspect attached screenshot paths via read_file if present):`
    );
    for (const fn of flaggedNotes) {
      let absImg: string | null = null;
      try {
        absImg = resolveFieldNoteImageAbsPath(workspacePath, fn.imageRelPath);
      } catch {
        absImg = null;
      }
      flaggedLines.push(
        `  - [${fn.id}]${fn.pinnedNodeId ? ` (card: ${fn.pinnedNodeId})` : ""}: "${fn.noteText}"${
          absImg ? ` | Screenshot File: ${absImg}` : ""
        }`
      );
    }
  }

  return [
    `Dr. Roadmap — ${graph.projectName} (${workspacePath})`,
    `Phase Mode: ${(graph.phaseMode ?? "build_maintenance").toUpperCase()} | Execution Gate: ${(graph.enforcementMode ?? "strict_gate").toUpperCase()} | Strictness Policy: ${(graph.approvalPolicy ?? "balanced").toUpperCase()}`,
    `Obsidian Vault: ${graph.obsidianVaultRelPath ?? obsidianScan.recommendedVaultRelPath ?? "None"} (${obsidianScan.userNotes.length} user brainstorm notes)`,
    `Platform Constraints Verified: ${graph.platformConstraints ? graph.platformConstraints.targetPlatform : "Not yet recorded"}`,
    `Nodes: ${committedCount} committed, ${ghostCount} ghost (unreviewed), ${archivedCount} archived | Edges: ${graph.edges.length} | Field Notes: ${fieldNotes.length} (${flaggedNotes.length} flagged)`,
    `MVP Blockers (Red): ${mvpAnalysis.hardBlockerIds.join(", ") || "None"}`,
    `MVP Attention (Yellow): ${mvpAnalysis.yellowAttentionIds.join(", ") || "None"}`,
    `Unapproved Creative Defaults: ${mvpAnalysis.unapprovedCreativeNodeIds.join(", ") || "None"}`,
    `Unresolved Cross-Branch Interactions: ${mvpAnalysis.unresolvedInteractionEdgeIds.join(", ") || "None"}`,
    `Actively Building: ${mvpAnalysis.activelyBuildingIds.join(", ") || "None"}`,
    `Awaiting User Test: ${mvpAnalysis.awaitingUserTestIds.join(", ") || "None"}`,
    `Ready to Build (Green): ${mvpAnalysis.readyToBuildIds.join(", ") || "None"}`,
    `Queued for AI Review: ${queuedReviewNodeIds.join(", ") || "None"}`,
    ...(mvpAnalysis.linearityWarning
      ? [`Linearity Warning: ${mvpAnalysis.linearityWarning}`]
      : []),
    ...flaggedLines,
  ].join("\n");
}
