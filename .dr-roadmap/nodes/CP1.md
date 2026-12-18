# Checkpoint 1: Core Engine Verified (`CP1`)

- **Type:** checkpoint
- **Lifecycle:** committed
- **Status Flag:** GREEN
- **Build State:** built
- **Stage:** MVP
- **Queued for AI Review:** No

## Layer 1 — Plain English Goal
Verify DAG cycle prevention, crash-safe file persistence, Ghost nodes, and archiving.

## Dependencies
- **Upstream Prerequisites:** `T1.3`
- **Downstream Dependents:** `T2.1`

## Checkpoint Metadata
- **Cluster Nodes:** `T1.1`, `T1.2`, `T1.3`
- **Acceptance Criteria:** Automated unit tests pass and sample .dr-roadmap/ graph reloads cleanly from disk.
- **User Verified:** true
- **Collapsed:** false
- **Milestone Summary:** Cluster 1 verified: portable schema, DAG cycle prevention, MVP reachability, and Windows-safe atomic storage + checkpoint archiving operational.
