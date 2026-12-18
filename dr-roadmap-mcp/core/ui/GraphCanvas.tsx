import {
  Background,
  BackgroundVariant,
  Controls,
  MarkerType,
  MiniMap,
  ReactFlow,
  useEdgesState,
  useNodesState,
  type Edge,
  type NodeTypes,
  type OnNodeDrag,
  type ReactFlowInstance,
} from "@xyflow/react";
import React, { useCallback, useEffect, useMemo, useRef } from "react";
import type { RoadmapViewPayload } from "../../bridge/hostBridge.js";
import { canTriggerCheckpointBuild } from "../dag.js";
import type {
  NodePosition,
  RoadmapEdge,
  RoadmapGraph,
  RoadmapNode,
} from "../schema.js";

export { canTriggerCheckpointBuild };
import {
  buildFoldedGraphView,
  CARD_HEIGHT,
  CARD_WIDTH,
  computeDagrePositions,
} from "./layout.js";
import { RoadmapNodeCard, type RoadmapFlowNode } from "./RoadmapNodeCard.js";

const nodeTypes: NodeTypes = {
  roadmapCard: RoadmapNodeCard,
};

export interface GraphCanvasProps {
  payload: RoadmapViewPayload;
  selectedNodeId: string | null;
  focusRequest?: { nodeId: string; seq: number } | null;
  onSelectNode: (nodeId: string | null) => void;
  onSelectInteractionEdge: (edge: RoadmapEdge) => void;
  onOpenFieldNotes: (nodeId: string) => void;
  onSavePositions: (positions: Record<string, NodePosition>) => Promise<void>;
  onToggleCollapse: (checkpointId: string, nextCollapsed: boolean) => void;
  onQuickClearGhost: (nodeId: string) => void;
  onTriggerBuild: (checkpointId: string, checkpointTitle: string) => void;
  onVerifyCheckpoint: (checkpointId: string, checkpointTitle: string) => void;
  autoArrangeTrigger: number;
}

export function GraphCanvas({
  payload,
  selectedNodeId,
  focusRequest,
  onSelectNode,
  onSelectInteractionEdge,
  onOpenFieldNotes,
  onSavePositions,
  onToggleCollapse,
  onQuickClearGhost,
  onTriggerBuild,
  onVerifyCheckpoint,
  autoArrangeTrigger,
}: GraphCanvasProps): React.ReactElement {
  const rfRef = useRef<ReactFlowInstance<RoadmapFlowNode, Edge> | null>(null);
  const mvpSet = useMemo(
    () => new Set(payload.mvpAnalysis.requiredNodeIds),
    [payload.mvpAnalysis.requiredNodeIds]
  );

  const folded = useMemo(
    () => buildFoldedGraphView(payload.graph),
    [payload.graph]
  );

  const fieldNoteCounts = useMemo(() => {
    const totalByVisibleId = new Map<string, number>();
    const flaggedByVisibleId = new Map<string, number>();
    for (const fn of payload.graph.fieldNotes ?? []) {
      if (!fn.pinnedNodeId || fn.status === "resolved") continue;
      const visibleTarget =
        folded.hiddenMemberToCheckpoint.get(fn.pinnedNodeId) ?? fn.pinnedNodeId;
      totalByVisibleId.set(
        visibleTarget,
        (totalByVisibleId.get(visibleTarget) ?? 0) + 1
      );
      if (fn.flaggedForNextTurn) {
        flaggedByVisibleId.set(
          visibleTarget,
          (flaggedByVisibleId.get(visibleTarget) ?? 0) + 1
        );
      }
    }
    return { totalByVisibleId, flaggedByVisibleId };
  }, [payload.graph.fieldNotes, folded.hiddenMemberToCheckpoint]);

  const initialFlowNodes = useMemo<RoadmapFlowNode[]>(() => {
    const activePolicy = payload.graph.approvalPolicy ?? "balanced";
    return folded.visibleNodes.map((n) => ({
      id: n.id,
      type: "roadmapCard",
      position: folded.positions[n.id] ?? { x: 80, y: 80 },
      data: {
        roadmapNode: n,
        approvalPolicy: activePolicy,
        isMvpRequired: mvpSet.has(n.id),
        isSelected: n.id === selectedNodeId,
        canBuildMilestone: canTriggerCheckpointBuild(payload.graph, n),
        pinnedFieldNoteCount: fieldNoteCounts.totalByVisibleId.get(n.id) ?? 0,
        flaggedFieldNoteCount: fieldNoteCounts.flaggedByVisibleId.get(n.id) ?? 0,
        onToggleCollapse,
        onQuickClearGhost,
        onTriggerBuild,
        onVerifyCheckpoint,
        onOpenFieldNotes,
      },
    }));
  }, [
    folded,
    fieldNoteCounts,
    mvpSet,
    payload.graph,
    selectedNodeId,
    onToggleCollapse,
    onQuickClearGhost,
    onTriggerBuild,
    onVerifyCheckpoint,
    onOpenFieldNotes,
  ]);

  const initialFlowEdges = useMemo<Edge[]>(() => {
    const nodeById = new Map(folded.visibleNodes.map((n) => [n.id, n]));
    return folded.visibleEdges.map((e) => {
      if ((e.edgeKind ?? "prerequisite") === "interaction") {
        const ixStroke = e.resolved ? "#a78bfa" : "#f59e0b";
        return {
          id: e.id,
          source: e.source,
          target: e.target,
          animated: !e.resolved,
          label: e.label ?? (e.resolved ? "⚡ Linked" : "⚡ Interaction?"),
          labelStyle: {
            fill: e.resolved ? "#ddd6fe" : "#fef3c7",
            fontSize: 11,
            fontWeight: 600,
          },
          labelBgStyle: {
            fill: "rgba(15, 23, 42, 0.88)",
            stroke: ixStroke,
            strokeWidth: 1,
          },
          labelBgPadding: [6, 3] as [number, number],
          labelBgBorderRadius: 6,
          style: {
            stroke: ixStroke,
            strokeWidth: 2,
            strokeDasharray: "6 5",
          },
        };
      }

      const targetNode = nodeById.get(e.target);
      const isMvpEdge = mvpSet.has(e.source) && mvpSet.has(e.target);
      const isActivelyBuilding = targetNode?.buildState === "building";
      const isAwaitingTest =
        targetNode?.buildState === "ready_for_test" ||
        targetNode?.buildState === "needs_retest";
      const isTargetRed = targetNode?.status === "red";
      const isPatchEdge = targetNode?.nodeType === "patch";

      const stroke = isActivelyBuilding
        ? "#38bdf8"
        : isAwaitingTest
          ? "#fbbf24"
          : isTargetRed
            ? "#ef4444"
            : isPatchEdge
              ? "#fb923c"
              : isMvpEdge
                ? "#60a5fa"
                : "#4b5563";

      return {
        id: e.id,
        source: e.source,
        target: e.target,
        animated: Boolean(
          isActivelyBuilding ||
            isAwaitingTest ||
            (targetNode &&
              targetNode.lifecycle === "committed" &&
              targetNode.status !== "green")
        ),
        style: {
          stroke,
          strokeWidth: isActivelyBuilding || isAwaitingTest ? 2.6 : isMvpEdge ? 2.1 : 1.5,
          strokeDasharray: isPatchEdge ? "5 4" : undefined,
        },
        markerEnd: {
          type: MarkerType.ArrowClosed,
          color: stroke,
          width: 18,
          height: 18,
        },
      };
    });
  }, [folded, mvpSet]);

  const [nodes, setNodes, onNodesChange] = useNodesState<RoadmapFlowNode>(initialFlowNodes);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>(initialFlowEdges);

  useEffect(() => {
    setNodes(initialFlowNodes);
  }, [initialFlowNodes, setNodes]);

  useEffect(() => {
    setEdges(initialFlowEdges);
  }, [initialFlowEdges, setEdges]);

  // Smoothly pan & center camera onto a node when user clicks "Jump to Active" or dependency chips
  useEffect(() => {
    if (!focusRequest || !rfRef.current) return;
    const pos = folded.positions[focusRequest.nodeId];
    if (pos) {
      void rfRef.current.setCenter(
        pos.x + CARD_WIDTH / 2,
        pos.y + CARD_HEIGHT / 2,
        { zoom: 1.05, duration: 420 }
      );
    }
  }, [focusRequest, folded.positions]);

  useEffect(() => {
    if (autoArrangeTrigger === 0) return;
    const nextPositions = computeDagrePositions(
      folded.visibleNodes,
      folded.visibleEdges
    );
    setNodes((prev) =>
      prev.map((n) => ({
        ...n,
        position: nextPositions[n.id] ?? n.position,
      }))
    );
    void onSavePositions(nextPositions);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoArrangeTrigger]);

  const handleNodeDragStop: OnNodeDrag<RoadmapFlowNode> = useCallback(
    (_event, draggedNode) => {
      void onSavePositions({
        [draggedNode.id]: {
          x: Math.round(draggedNode.position.x),
          y: Math.round(draggedNode.position.y),
        },
      });
    },
    [onSavePositions]
  );

  return (
    <div className="dr-canvas-wrap">
      <ReactFlow
        onInit={(inst) => {
          rfRef.current = inst;
        }}
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onNodeDragStop={handleNodeDragStop}
        onNodeClick={(_e, node) => onSelectNode(node.id)}
        onEdgeClick={(_e, flowEdge) => {
          const found =
            payload.graph.edges.find((ge) => ge.id === flowEdge.id) ??
            folded.visibleEdges.find((ve) => ve.id === flowEdge.id);
          if (found && (found.edgeKind ?? "prerequisite") === "interaction") {
            onSelectInteractionEdge(found);
          }
        }}
        onPaneClick={() => onSelectNode(null)}
        fitView
        fitViewOptions={{ padding: 0.18 }}
        minZoom={0.18}
        maxZoom={1.8}
        proOptions={{ hideAttribution: true }}
      >
        <Background
          variant={BackgroundVariant.Dots}
          gap={22}
          size={1.2}
          color="rgba(148, 163, 184, 0.18)"
        />
        <Controls showInteractive={false} className="dr-flow-controls" />
        <MiniMap
          pannable
          zoomable
          className="dr-minimap"
          nodeColor={(n) => {
            const rn = (n.data as RoadmapFlowNode["data"])?.roadmapNode;
            if (!rn) return "#475569";
            if (rn.nodeType === "goal") return "#34d399";
            if (rn.buildState === "building") return "#38bdf8";
            if (
              rn.buildState === "ready_for_test" ||
              rn.buildState === "needs_retest"
            ) {
              return "#fbbf24";
            }
            if (rn.lifecycle === "ghost") return "#a855f7";
            if (rn.status === "green") return "#10b981";
            if (rn.status === "yellow") return "#f59e0b";
            return "#ef4444";
          }}
        />
      </ReactFlow>
    </div>
  );
}
