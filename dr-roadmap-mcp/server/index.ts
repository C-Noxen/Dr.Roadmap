import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { registerRoadmapToolsAndResources } from "./tools.js";
import { WorkspaceStateManager } from "./workspaceState.js";

function parseCliArg(flagName: string): string | undefined {
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === flagName && argv[i + 1]) {
      return argv[i + 1];
    }
    if (arg.startsWith(`${flagName}=`)) {
      return arg.slice(flagName.length + 1);
    }
  }
  return undefined;
}

export function createRoadmapMcpServer(options?: {
  dataDir?: string;
  defaultWorkspacePath?: string;
  appHtmlPath?: string;
}): {
  server: McpServer;
  stateManager: WorkspaceStateManager;
} {
  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  // dist/server/index.js -> ../../dist-ui/index.html
  const defaultHtmlPath = path.resolve(__dirname, "..", "..", "dist-ui", "index.html");

  const stateManager = new WorkspaceStateManager({
    dataDir: options?.dataDir ?? parseCliArg("--data-dir"),
    defaultWorkspacePath:
      options?.defaultWorkspacePath ?? parseCliArg("--default-workspace"),
  });

  const server = new McpServer(
    {
      name: "dr_roadmap",
      version: "0.4.0",
    },
    {
      capabilities: {
        resources: {},
        tools: {},
      },
    }
  );

  registerRoadmapToolsAndResources(
    server,
    stateManager,
    () =>
      options?.appHtmlPath ??
      process.env.DR_ROADMAP_APP_HTML ??
      defaultHtmlPath
  );

  return { server, stateManager };
}

export async function startStdioServer(options?: {
  dataDir?: string;
  defaultWorkspacePath?: string;
  appHtmlPath?: string;
}): Promise<void> {
  const { server } = createRoadmapMcpServer(options);
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

// Auto-start when invoked directly as CLI entry
const isMain =
  process.argv[1] &&
  path.resolve(process.argv[1]).toLowerCase() ===
    path.resolve(fileURLToPath(import.meta.url)).toLowerCase();

if (isMain) {
  startStdioServer().catch((err) => {
    console.error("[dr-roadmap-mcp] Fatal startup error:", err);
    process.exit(1);
  });
}
