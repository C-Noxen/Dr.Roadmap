import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { startStdioServer } from "../../dist/server/index.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const defaultRepoWorkspace = path.resolve(__dirname, "..", "..", "..");

startStdioServer({
  defaultWorkspacePath: process.env.DR_ROADMAP_DEFAULT_WORKSPACE || defaultRepoWorkspace,
}).catch((err) => {
  console.error("[dr-roadmap plugin] Startup error:", err);
  process.exit(1);
});
