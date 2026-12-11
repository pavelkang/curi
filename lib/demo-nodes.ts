// Adapter between the student pages and the demo-mode studio store.
//
// Workstream C owns lib/studio-store.tsx and ports its demo snapshot to
// the nodes shape (decision D6). The student pages (workstream B) code
// against that nodes shape — `nodes: Node[]` plus prerequisite edges —
// without importing C's context type, so B compiles and lands before or
// after C. Expected store surface:
//
//   { hydrated: boolean, nodes: Node[], edges: NodePrereq[],
//     previewDone: boolean, setPreviewDone(done: boolean): void }
//
// Edge list is read from `edges`, falling back to `prereqs` /
// `nodePrereqs` / `node_prereqs` if C names it differently. Node rows
// are normalized defensively (missing summary/published/is_goal/
// timestamps get defaults, content goes through parseContent) so a
// partially-shaped demo snapshot degrades instead of crashing a page.
// Until C lands, the old courses-shaped store simply yields no nodes
// and demo student pages show their empty / not-found states.

import { parseContent, type Node, type NodePrereq } from "./content";

export type DemoGraphData = {
  hydrated: boolean;
  nodes: Node[];
  edges: NodePrereq[];
  previewDone: boolean;
  setPreviewDone: ((done: boolean) => void) | null;
};

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object"
    ? (value as Record<string, unknown>)
    : {};
}

function normalizeNode(raw: unknown): Node | null {
  const r = asRecord(raw);
  if (typeof r.id !== "string" || typeof r.title !== "string") return null;
  return {
    id: r.id,
    title: r.title,
    summary: typeof r.summary === "string" ? r.summary : null,
    content: parseContent(r.content),
    published: r.published === true,
    is_goal: r.is_goal === true,
    creator_id: typeof r.creator_id === "string" ? r.creator_id : "demo",
    created_at: typeof r.created_at === "string" ? r.created_at : "",
    updated_at: typeof r.updated_at === "string" ? r.updated_at : "",
  };
}

function normalizeEdge(raw: unknown): NodePrereq | null {
  const r = asRecord(raw);
  if (typeof r.node_id !== "string" || typeof r.prereq_id !== "string") {
    return null;
  }
  return {
    node_id: r.node_id,
    prereq_id: r.prereq_id,
    created_at: typeof r.created_at === "string" ? r.created_at : "",
  };
}

export function demoGraphFromStudio(studio: unknown): DemoGraphData {
  const s = asRecord(studio);
  const rawNodes = Array.isArray(s.nodes) ? s.nodes : [];
  const rawEdges =
    (Array.isArray(s.edges) && s.edges) ||
    (Array.isArray(s.prereqs) && s.prereqs) ||
    (Array.isArray(s.nodePrereqs) && s.nodePrereqs) ||
    (Array.isArray(s.node_prereqs) && s.node_prereqs) ||
    [];
  return {
    hydrated: s.hydrated === true,
    nodes: rawNodes
      .map(normalizeNode)
      .filter((n): n is Node => n !== null),
    edges: rawEdges
      .map(normalizeEdge)
      .filter((e): e is NodePrereq => e !== null),
    previewDone: s.previewDone === true,
    setPreviewDone:
      typeof s.setPreviewDone === "function"
        ? (s.setPreviewDone as (done: boolean) => void)
        : null,
  };
}
