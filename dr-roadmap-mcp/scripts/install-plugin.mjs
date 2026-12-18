import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const pkgRoot = path.resolve(__dirname, "..");
const repoRoot = path.resolve(pkgRoot, "..");
const srcDir = path.join(pkgRoot, "plugin-bundle");
const destDir = path.join(os.homedir(), ".gemini", "config", "plugins", "dr-roadmap");

const serverEntryUrl = pathToFileURL(
  path.join(pkgRoot, "dist", "server", "index.js")
).href;

await fs.mkdir(destDir, { recursive: true });
await fs.cp(srcDir, destDir, { recursive: true, force: true });

// Generate machine-local entrypoint pointing to this checkout's compiled server
const generatedEntry = [
  `import { startStdioServer } from ${JSON.stringify(serverEntryUrl)};`,
  "",
  "startStdioServer({",
  `  defaultWorkspacePath: process.env.DR_ROADMAP_DEFAULT_WORKSPACE || ${JSON.stringify(repoRoot)},`,
  "}).catch((err) => {",
  '  console.error("[dr-roadmap plugin] Startup error:", err);',
  "  process.exit(1);",
  "});",
  "",
].join("\n");

await fs.writeFile(
  path.join(destDir, "bin", "mcp_entry.mjs"),
  generatedEntry,
  "utf8"
);

console.log(`Installed dr-roadmap plugin bundle to: ${destDir}`);
