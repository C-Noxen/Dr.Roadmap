/**
 * Quiet background Git restore-point snapshots & rollback for verified Checkpoints (`T4.3`).
 * Zero MCP or Antigravity imports; uses `execFile("git", ...)` with array arguments (no shell injection).
 */

import { execFile } from "node:child_process";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export interface CheckpointSnapshotResult {
  commitHash: string;
  tagName: string;
}

export interface CheckpointRollbackResult {
  restoredCommitHash: string;
  tagName: string;
  backupTagName: string;
}

function sanitizeGitTagSegment(id: string): string {
  return id.replace(/[^a-zA-Z0-9._-]/g, "_");
}

export function getCheckpointGitTag(checkpointId: string): string {
  return `dr-roadmap/cp/${sanitizeGitTagSegment(checkpointId)}`;
}

async function runGit(
  workspaceRoot: string,
  args: string[]
): Promise<{ stdout: string; stderr: string }> {
  const { stdout, stderr } = await execFileAsync("git", args, {
    cwd: workspaceRoot,
    windowsHide: true,
    maxBuffer: 10 * 1024 * 1024,
  });
  return {
    stdout: stdout.trim(),
    stderr: stderr.trim(),
  };
}

async function ensureLocalGitRepo(workspaceRoot: string): Promise<void> {
  const root = path.resolve(workspaceRoot);
  const gitDir = path.join(root, ".git");

  let hasGitDir = false;
  try {
    await fs.access(gitDir);
    hasGitDir = true;
  } catch {
    hasGitDir = false;
  }

  if (!hasGitDir) {
    await runGit(root, ["init"]);
    // Preserve exact byte-for-byte line endings on Windows during snapshot & rollback
    await runGit(root, ["config", "core.autocrlf", "false"]);
  }

  // Ensure a sensible default .gitignore if none exists so snapshots never swallow node_modules
  const gitignorePath = path.join(root, ".gitignore");
  try {
    await fs.access(gitignorePath);
  } catch {
    await fs.writeFile(
      gitignorePath,
      ["node_modules/", "**/node_modules/", "*.tmp", ""].join("\n"),
      "utf8"
    );
  }

  // Ensure local author identity exists so commits never fail on fresh machines
  try {
    const { stdout } = await runGit(root, ["config", "--get", "user.email"]);
    if (!stdout) {
      await runGit(root, ["config", "user.name", "Dr. Roadmap"]);
      await runGit(root, ["config", "user.email", "checkpoint@dr-roadmap.local"]);
    }
  } catch {
    await runGit(root, ["config", "user.name", "Dr. Roadmap"]);
    await runGit(root, ["config", "user.email", "checkpoint@dr-roadmap.local"]);
  }
}

async function hasAnyCommit(workspaceRoot: string): Promise<boolean> {
  try {
    await runGit(workspaceRoot, ["rev-parse", "--verify", "HEAD"]);
    return true;
  } catch {
    return false;
  }
}

/**
 * Creates or updates a local Git restore-point tag (`dr-roadmap/cp/<checkpointId>`)
 * capturing the current workspace state.
 */
export async function createCheckpointSnapshot(
  workspaceRoot: string,
  checkpointId: string,
  summary: string
): Promise<CheckpointSnapshotResult> {
  const root = path.resolve(workspaceRoot);
  await ensureLocalGitRepo(root);

  await runGit(root, ["add", "-A"]);
  const { stdout: statusOut } = await runGit(root, ["status", "--porcelain"]);
  const repoHasCommit = await hasAnyCommit(root);

  if (statusOut.length > 0 || !repoHasCommit) {
    const args = [
      "commit",
      "--no-gpg-sign",
      ...(statusOut.length === 0 ? ["--allow-empty"] : []),
      "-m",
      `[Dr. Roadmap Checkpoint ${checkpointId}] ${summary}`,
    ];
    await runGit(root, args);
  }

  const { stdout: commitHash } = await runGit(root, ["rev-parse", "HEAD"]);
  const tagName = getCheckpointGitTag(checkpointId);
  await runGit(root, ["tag", "-f", tagName, commitHash]);

  return {
    commitHash,
    tagName,
  };
}

/**
 * Restores workspace product files back to `dr-roadmap/cp/<checkpointId>`,
 * first saving an automatic backup tag of the pre-rollback state.
 * Note: Callers should re-save `.dr-roadmap/` afterwards so the roadmap graph
 * stays current while product files revert to the working checkpoint.
 */
export async function rollbackWorkspaceToCheckpoint(
  workspaceRoot: string,
  checkpointId: string
): Promise<CheckpointRollbackResult> {
  const root = path.resolve(workspaceRoot);
  const tagName = getCheckpointGitTag(checkpointId);

  let targetCommitHash: string;
  try {
    const res = await runGit(root, [
      "rev-parse",
      "--verify",
      `refs/tags/${tagName}`,
    ]);
    targetCommitHash = res.stdout;
  } catch {
    throw new Error(
      `No saved Git restore point found for checkpoint "${checkpointId}" (expected tag "${tagName}").`
    );
  }

  // Save pre-rollback state so nothing is permanently lost
  await runGit(root, ["add", "-A"]);
  const { stdout: dirty } = await runGit(root, ["status", "--porcelain"]);
  if (dirty.length > 0) {
    await runGit(root, [
      "commit",
      "--no-gpg-sign",
      "-m",
      `[Dr. Roadmap Pre-Rollback Backup before restoring ${checkpointId}]`,
    ]);
  }
  const { stdout: preHead } = await runGit(root, ["rev-parse", "HEAD"]);
  const backupTagName = `dr-roadmap/pre-rollback-${Date.now()}`;
  await runGit(root, ["tag", "-f", backupTagName, preHead]);

  // Restore files from target tag into working tree (and remove files added after the tag outside .dr-roadmap)
  const { stdout: currentTracked } = await runGit(root, ["ls-files"]);
  const { stdout: targetTracked } = await runGit(root, [
    "ls-tree",
    "-r",
    "--name-only",
    tagName,
  ]);
  const targetSet = new Set(
    targetTracked
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean)
  );

  for (const relFile of currentTracked.split(/\r?\n/).map((s) => s.trim()).filter(Boolean)) {
    if (relFile.startsWith(".dr-roadmap/")) continue;
    if (!targetSet.has(relFile)) {
      await fs.rm(path.join(root, relFile), { force: true }).catch(() => undefined);
    }
  }

  await runGit(root, ["checkout", tagName, "--", "."]);

  return {
    restoredCommitHash: targetCommitHash,
    tagName,
    backupTagName,
  };
}
