import * as path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRootUri = pathToFileURL(path.resolve(__dirname, "..", "..")).href;

const addr = process.env.ANTIGRAVITY_LS_ADDRESS || "localhost:5387";
const token = process.env.ANTIGRAVITY_CSRF_TOKEN || "";

async function lsrpc(method, body) {
  const res = await fetch(
    `http://${addr}/exa.language_server_pb.LanguageServerService/${method}`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-codeium-csrf-token": token,
      },
      body: JSON.stringify(body),
    }
  );
  if (!res.ok) {
    throw new Error(`${method} HTTP ${res.status}: ${await res.text()}`);
  }
  return res.json();
}

const data = await lsrpc("GetAllPlugins", {
  workspaceUris: [repoRootUri],
});

const summary = (data.plugins || [])
  .filter((p) => (p.name || "").includes("roadmap") || (p.path || "").includes("dr-roadmap"))
  .map((p) => ({
    name: p.name,
    dir: (p.path || "").replace(/\\/g, "/").split("/").filter(Boolean).pop(),
    disabled: Boolean(p.disabled),
    skills: (p.skills || []).map((s) => s.name),
    mcp: (p.mcpServers || []).map((m) => m.name),
  }));

console.log("Discovered plugin summary:", JSON.stringify(summary, null, 2));

if (summary.length > 0 && !summary[0].disabled) {
  const refreshRes = await lsrpc("RefreshMcpServers", {
    serverName: "dr-roadmap_roadmap",
  });
  console.log("RefreshMcpServers response:", JSON.stringify(refreshRes));
}
