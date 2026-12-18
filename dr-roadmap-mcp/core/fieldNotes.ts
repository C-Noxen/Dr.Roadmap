/**
 * Per-project isolated screenshot Field Notes storage (`<ProjectRoot>/.dr-roadmap/field-notes/`)
 * and hard Tool-vs.-Project directory isolation guards.
 * Zero MCP or Antigravity imports.
 */

import * as fs from "node:fs/promises";
import * as path from "node:path";

const MAX_IMAGE_BYTES = 8 * 1024 * 1024; // 8 MiB per screenshot file on disk

const MIME_TO_EXT: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/jpg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
};

const EXT_TO_MIME: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
};

function sanitizeId(id: string): string {
  return id.replace(/[^a-zA-Z0-9._-]/g, "_");
}

/**
 * Enforces Strict Tool-vs.-Project Isolation:
 * Project `.dr-roadmap/` data and screenshots MUST live inside the target project's own folder
 * and NEVER inside `dr-roadmap-mcp` or `~/.gemini/config/plugins/dr-roadmap` / `plugin_data`.
 */
export function assertIsolatedProjectRoot(workspaceRoot: string): string {
  const resolved = path.resolve(workspaceRoot);
  const normalized = resolved.replace(/\\/g, "/");

  if (/(^|\/)dr-roadmap-mcp(\/|$)/i.test(normalized)) {
    throw new Error(
      `Tool-vs.-Project Isolation Guard: Refusing to store project roadmap or Field Notes inside Dr. Roadmap's own package folder ("${resolved}"). Point workspacePath to the target project root instead.`
    );
  }
  if (/\/\.gemini\/config\/(plugins|plugin_data)(\/|$)/i.test(normalized)) {
    throw new Error(
      `Tool-vs.-Project Isolation Guard: Refusing to store project roadmap or Field Notes inside global plugin directory ("${resolved}"). Each project must store its own .dr-roadmap/ data inside its project folder.`
    );
  }

  return resolved;
}

export function parseImageDataUrl(imageDataUrl: string): {
  buffer: Buffer;
  mimeType: string;
  ext: string;
} {
  const trimmed = imageDataUrl.trim();
  const match = /^data:(image\/[a-zA-Z0-9.+-]+);base64,([A-Za-z0-9+/=\r\n]+)$/.exec(
    trimmed
  );
  if (!match) {
    throw new Error(
      "Invalid screenshot format: expected a base64 image data URL (data:image/png;base64,...)."
    );
  }

  const mimeType = match[1].toLowerCase();
  const ext = MIME_TO_EXT[mimeType];
  if (!ext) {
    throw new Error(
      `Unsupported screenshot MIME type "${mimeType}". Supported formats: PNG, JPEG, WEBP, GIF.`
    );
  }

  const buffer = Buffer.from(match[2].replace(/\s+/g, ""), "base64");
  if (buffer.byteLength === 0) {
    throw new Error("Screenshot image data is empty.");
  }
  if (buffer.byteLength > MAX_IMAGE_BYTES) {
    throw new Error(
      `Screenshot exceeds 8 MiB limit (${(buffer.byteLength / (1024 * 1024)).toFixed(2)} MiB).`
    );
  }

  return { buffer, mimeType, ext };
}

export function resolveFieldNoteImageAbsPath(
  workspaceRoot: string,
  imageRelPath: string | null | undefined
): string | null {
  if (!imageRelPath || !imageRelPath.trim()) return null;
  const root = assertIsolatedProjectRoot(workspaceRoot);
  const fieldNotesDir = path.resolve(root, ".dr-roadmap", "field-notes");
  const candidate = path.resolve(root, imageRelPath);

  const dirPrefix =
    fieldNotesDir.toLowerCase() + path.sep;
  if (!candidate.toLowerCase().startsWith(dirPrefix)) {
    throw new Error(
      `Security Guard: Field Note image path "${imageRelPath}" resolves outside "${fieldNotesDir}".`
    );
  }
  return candidate;
}

export async function saveFieldNoteImage(
  workspaceRoot: string,
  noteId: string,
  imageDataUrl: string
): Promise<{
  imageRelPath: string;
  absPath: string;
  mimeType: string;
  fileName: string;
}> {
  const root = assertIsolatedProjectRoot(workspaceRoot);
  const { buffer, mimeType, ext } = parseImageDataUrl(imageDataUrl);
  const fileName = `${sanitizeId(noteId)}.${ext}`;
  const fieldNotesDir = path.join(root, ".dr-roadmap", "field-notes");
  await fs.mkdir(fieldNotesDir, { recursive: true });

  const absPath = path.join(fieldNotesDir, fileName);
  await fs.writeFile(absPath, buffer);

  return {
    imageRelPath: `.dr-roadmap/field-notes/${fileName}`,
    absPath,
    mimeType,
    fileName,
  };
}

export async function readFieldNoteImageAsDataUrl(
  workspaceRoot: string,
  imageRelPath: string,
  mimeType?: string | null
): Promise<{ dataUrl: string; absPath: string; mimeType: string }> {
  const absPath = resolveFieldNoteImageAbsPath(workspaceRoot, imageRelPath);
  if (!absPath) {
    throw new Error("Field Note has no attached screenshot.");
  }

  const buffer = await fs.readFile(absPath);
  const inferredMime =
    mimeType ||
    EXT_TO_MIME[path.extname(absPath).toLowerCase()] ||
    "image/png";

  return {
    dataUrl: `data:${inferredMime};base64,${buffer.toString("base64")}`,
    absPath,
    mimeType: inferredMime,
  };
}
