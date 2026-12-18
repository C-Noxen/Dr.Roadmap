import "@xyflow/react/dist/style.css";
import "../core/ui/roadmap.css";
import React from "react";
import { createRoot } from "react-dom/client";
import { McpAppHostBridge } from "../bridge/mcpAppBridge.js";
import { RoadmapApp } from "../core/ui/RoadmapApp.js";

const bridge = new McpAppHostBridge();
const container = document.getElementById("app")!;

createRoot(container).render(
  <React.StrictMode>
    <RoadmapApp bridge={bridge} />
  </React.StrictMode>
);
