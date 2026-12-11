"use client";

// Shared Studio store: one flat source of truth for nodes and
// prerequisite edges across all Studio routes (nodes schema,
// 2026-11-20 redesign; port plan 2026-12-11).
//
// Demo mode (Supabase env unset) lives here (React context) AND in
// browser localStorage, so demo nodes survive navigation and reloads
// in this browser. Live mode never touches that store: it loads/saves
// via lib/nodes-api.ts, with RLS as the enforcement layer. Demo data
// is never claimed to be in Supabase.
//
// Demo contract (shared with the student flows, workstream B): the
// context exposes { hydrated, nodes, edges, previewDone,
// setPreviewDone } where nodes are full Node rows (content included)
// and edges are NodePrereq rows ({ node_id, prereq_id, created_at };
// node_id depends on prereq_id — learn the prereq first).

import {
  createContext, useCallback, useContext, useEffect, useMemo, useRef, useState,
  type ReactNode,
} from "react";
import { createClient, isSupabaseConfigured } from "@/lib/supabase/client";
import { readPreviewDone, writePreviewDone } from "@/lib/checklist";
import {
  emptyContent, newId, parseContent,
  type Course, type Lesson, type LessonBlock, type Node, type NodeContent,
  type NodeListItem, type NodePrereq, type Section, type SectionDependency,
} from "@/lib/content";
import { buildGraph, unpublishedInClosure, wouldCreateCycle, type NodeGraph } from "@/lib/graph";
import * as api from "@/lib/nodes-api";
export const demoMode = !isSupabaseConfigured;

// Demo seeding was removed 2026-11-03 (Kai: nuke demo courses, we are
// in building-MVP mode). The demo store starts EMPTY.
const DEMO_STORAGE_KEY = "curi-studio-demo-v2";
const DEMO_STORAGE_KEY_V1 = "curi-studio-demo-v1";
// One honest line, used everywhere demo storage is described:
// the demo store IS saved — in this browser only.
export const DEMO_STORE_NOTE = "Saved in this browser only";

type DemoSnapshot = {
  nodes: Node[];
  edges: NodePrereq[];
};

function isValidSnapshot(v: unknown): v is DemoSnapshot {
  if (!v || typeof v !== "object") return false;
  const s = v as Record<string, unknown>;
  return Array.isArray(s.nodes) && Array.isArray(s.edges);
}

// One-time migration of a v1 demo snapshot (courses/sections/lessons)
// into nodes shape, so demo work in this browser is not lost in the
// port: a course becomes a goal node (description → summary, empty
// content), a lesson becomes a node with its content, and every
// lesson becomes a prerequisite of its course-goal. Sections and
// section dependencies have no nodes equivalent and are dropped;
// ordering becomes prerequisite edges.
function migrateV1Snapshot(v: unknown): DemoSnapshot | null {
  if (!v || typeof v !== "object") return null;
  const s = v as Record<string, unknown>;
  if (!Array.isArray(s.courses) || !Array.isArray(s.sections) || !Array.isArray(s.lessons)) {
    return null;
  }
  const now = new Date().toISOString();
  const nodes: Node[] = [];
  const edges: NodePrereq[] = [];
  const courseOfSection = new Map<string, string>();
  for (const sec of s.sections as Array<Record<string, unknown>>) {
    if (typeof sec.id === "string" && typeof sec.course_id === "string") {
      courseOfSection.set(sec.id, sec.course_id);
    }
  }
  for (const c of s.courses as Array<Record<string, unknown>>) {
    if (typeof c.id !== "string") continue;
    nodes.push({
      id: c.id,
      title: typeof c.title === "string" ? c.title : "Untitled goal",
      summary: typeof c.description === "string" ? c.description.slice(0, 500) : null,
      content: emptyContent(),
      published: Boolean(c.published),
      is_goal: true,
      creator_id: "demo",
      created_at: typeof c.created_at === "string" ? c.created_at : now,
      updated_at: now,
    });
  }
  const goalIds = new Set(nodes.map((n) => n.id));
  for (const l of s.lessons as Array<Record<string, unknown>>) {
    if (typeof l.id !== "string") continue;
    nodes.push({
      id: l.id,
      title: typeof l.title === "string" ? l.title : "Untitled node",
      summary: null,
      content: parseContent(l.content),
      published: false,
      is_goal: false,
      creator_id: "demo",
      created_at: now,
      updated_at: now,
    });
    const courseId = typeof l.section_id === "string" ? courseOfSection.get(l.section_id) : undefined;
    if (courseId && goalIds.has(courseId)) {
      edges.push({ node_id: courseId, prereq_id: l.id, created_at: now });
    }
  }
  return { nodes, edges };
}

export type NodeSettingsPatch = Partial<{
  title: string;
  summary: string | null;
  is_goal: boolean;
}>;

export type StudioContextValue = {
  demoMode: boolean;
  hydrated: boolean;
  userId: string | null;
  isCreator: boolean;
  error: string;
  /** Full nodes (content included): own nodes, plus any node loaded
   *  by id. In demo mode this is every demo node. */
  nodes: Node[];
  /** Own nodes only (the Studio list), goals first handled by UI. */
  ownNodes: Node[];
  /** Every node visible to the caller (own + others' published),
   *  list shape — the prerequisite picker's candidate pool. */
  visibleNodes: NodeListItem[];
  edges: NodePrereq[];
  graph: NodeGraph;
  nodeById: (id: string) => Node | undefined;
  createNode: (isGoal: boolean) => Promise<Node>;
  updateNodeSettings: (nodeId: string, patch: NodeSettingsPatch) => Promise<void>;
  saveNodeContent: (nodeId: string, title: string, content: NodeContent) => Promise<void>;
  deleteNode: (nodeId: string) => Promise<void>;
  setNodePublished: (nodeId: string, published: boolean) => Promise<void>;
  /** Own unpublished nodes in this node's closure (incl. itself) —
   *  what a publish-closure confirm lists before flipping them. */
  unpublishedClosure: (nodeId: string) => NodeListItem[];
  /** Publish this node plus its own unpublished prerequisites. */
  publishClosure: (nodeId: string) => Promise<number>;
  /** Add "nodeId depends on prereqId". Throws with the cycle message
   *  (pre-check) or the DB error verbatim (loop trigger, duplicate). */
  addPrereq: (nodeId: string, prereqId: string) => Promise<void>;
  removePrereq: (nodeId: string, prereqId: string) => Promise<void>;
  /** Open self-serve creator onboarding via set_creator_mode (D5). */
  becomeCreator: () => Promise<void>;
  ensureNodeLoaded: (nodeId: string) => Promise<void>;
  // Checklist step 4 (Preview as learner) is manual and lives here so
  // the full checklist and the sidebar progress indicator share it.
  previewDone: boolean;
  setPreviewDone: (done: boolean) => void;
  // The node the checklist names/links to: the last-touched one
  // (see lib/checklist.ts relevantNode). Null until anything is
  // touched; the checklist then falls back to the first goal.
  lastNodeId: string | null;
  // --- Legacy compat for the pre-port student pages -----------------
  // Workstream B (PR #5) rewrites app/page.tsx, CourseDetail, and
  // LessonDetail onto nodes and deletes these. Until B merges, the
  // old pages still read these fields, so they stay as empty arrays
  // to keep this branch typechecking. Do not build new code on them.
  /** @deprecated Pre-port student pages only; removed when B merges. */
  courses: Course[];
  /** @deprecated Pre-port student pages only; removed when B merges. */
  sections: Section[];
  /** @deprecated Pre-port student pages only; removed when B merges. */
  lessons: Lesson[];
  /** @deprecated Pre-port student pages only; removed when B merges. */
  deps: SectionDependency[];
  /** @deprecated Pre-port student pages only; removed when B merges. */
  sectionsFor: (courseId: string) => Section[];
  /** @deprecated Pre-port student pages only; removed when B merges. */
  lessonsFor: (sectionId: string) => Lesson[];
  /** @deprecated Pre-port student pages only; removed when B merges. */
  courseOfLesson: (lesson: Lesson) => Course | undefined;
};

const StudioContext = createContext<StudioContextValue | null>(null);

export function useStudio(): StudioContextValue {
  const ctx = useContext(StudioContext);
  if (!ctx) throw new Error("useStudio must be used inside StudioProvider");
  return ctx;
}

function stripContent(node: Node): NodeListItem {
  return {
    id: node.id, title: node.title, summary: node.summary,
    published: node.published, is_goal: node.is_goal,
    creator_id: node.creator_id, created_at: node.created_at,
    updated_at: node.updated_at,
  };
}

export function StudioProvider({ children }: { children: ReactNode }) {
  const [hydrated, setHydrated] = useState(false);
  const [userId, setUserId] = useState<string | null>(demoMode ? "demo" : null);
  const [isCreator, setIsCreator] = useState(demoMode);
  const [error, setError] = useState("");
  const [nodes, setNodes] = useState<Node[]>([]);
  // Live mode only; in demo mode visibleNodes is derived from nodes
  // below (everything in the demo store is own and visible).
  const [liveVisibleNodes, setVisibleNodes] = useState<NodeListItem[]>([]);
  const [edges, setEdges] = useState<NodePrereq[]>([]);
  // Lazy initializer: the provider is client-only, so window exists.
  const [previewDone, setPreviewDoneState] = useState<boolean>(() => readPreviewDone());
  const setPreviewDone = useCallback((done: boolean) => {
    setPreviewDoneState(done);
    writePreviewDone(done);
  }, []);
  // Last-touched node, for the checklist's naming rule (see
  // lib/checklist.ts). Written to localStorage on every touch so it
  // survives reloads, not just in-memory state.
  const LAST_NODE_KEY = "curi-studio-last-node-v1";
  const [lastNodeId, setLastNodeId] = useState<string | null>(() => {
    try {
      return window.localStorage.getItem(LAST_NODE_KEY);
    } catch {
      return null;
    }
  });
  const touchNode = useCallback((nodeId: string) => {
    setLastNodeId(nodeId);
    try {
      window.localStorage.setItem(LAST_NODE_KEY, nodeId);
    } catch {
      // Private mode / quota: in-memory only for this session.
    }
  }, []);
  const supabase = useMemo(() => createClient(), []);
  const nodesRef = useRef<Node[]>([]);
  nodesRef.current = nodes;

  const visibleNodes = useMemo<NodeListItem[]>(
    () => (demoMode ? nodes.map(stripContent) : liveVisibleNodes),
    [nodes, liveVisibleNodes],
  );
  const graph = useMemo(() => buildGraph(visibleNodes, edges), [visibleNodes, edges]);

  const ownNodes = useMemo(
    () => nodes.filter((n) => demoMode || (userId !== null && n.creator_id === userId)),
    [nodes, userId],
  );

  // Demo: restore the browser store once, after mount (never during
  // render, so the first paint matches and the seed is not written
  // over the stored snapshot before it is read).
  useEffect(() => {
    if (!demoMode) return;
    try {
      const raw = window.localStorage.getItem(DEMO_STORAGE_KEY);
      const parsed: unknown = raw ? JSON.parse(raw) : null;
      if (isValidSnapshot(parsed)) {
        setNodes(parsed.nodes.map((n) => ({ ...n, content: parseContent(n.content) })));
        setEdges(parsed.edges);
      } else {
        // No v2 snapshot yet: migrate a v1 (courses) snapshot if one
        // exists, so demo work survives the port.
        const rawV1 = window.localStorage.getItem(DEMO_STORAGE_KEY_V1);
        const migrated = rawV1 ? migrateV1Snapshot(JSON.parse(rawV1)) : null;
        if (migrated) {
          setNodes(migrated.nodes);
          setEdges(migrated.edges);
        }
      }
    } catch {
      // Corrupt snapshot: fall back to empty.
    }
    setHydrated(true);
  }, []);

  // Demo: persist on every change, only after the restore above.
  useEffect(() => {
    if (!demoMode || !hydrated) return;
    try {
      window.localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify({ nodes, edges }));
    } catch {
      // Private mode / quota: demo still works for this session.
    }
  }, [hydrated, nodes, edges]);

  // Live: auth + creator flag + visible graph + own nodes with
  // content (checklist video/quiz detection and the editor need
  // blocks; the visible list deliberately skips the jsonb).
  const loadLive = useCallback(
    async (uid: string) => {
      const [profile, graphData, ownList] = await Promise.all([
        api.fetchProfile(supabase, uid),
        api.fetchGraph(supabase),
        api.fetchOwnNodes(supabase, uid),
      ]);
      setIsCreator(Boolean(profile?.is_creator));
      setVisibleNodes(graphData.nodes);
      setEdges(graphData.edges);
      const ownFull = await Promise.all(
        ownList.map((n) => api.fetchNodeById(supabase, n.id)),
      );
      setNodes(ownFull.filter((n): n is Node => n !== null));
    },
    [supabase],
  );

  useEffect(() => {
    if (demoMode) return;
    supabase.auth.getUser().then(async ({ data }) => {
      const user = data.user;
      setUserId(user?.id ?? null);
      if (user) {
        try {
          await loadLive(user.id);
        } catch (e) {
          setError(e instanceof Error ? e.message : "Could not load Studio.");
        }
      }
      setHydrated(true);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const nodeById = useCallback(
    (id: string) => nodes.find((n) => n.id === id),
    [nodes],
  );

  const mergeNode = useCallback((node: Node) => {
    setNodes((prev) => {
      const i = prev.findIndex((n) => n.id === node.id);
      if (i === -1) return [node, ...prev];
      const next = [...prev];
      next[i] = node;
      return next;
    });
    if (demoMode) return;
    setVisibleNodes((prev) => {
      const item = stripContent(node);
      const i = prev.findIndex((n) => n.id === node.id);
      if (i === -1) return [item, ...prev];
      const next = [...prev];
      next[i] = item;
      return next;
    });
  }, []);

  const ensureNodeLoaded = useCallback(
    async (nodeId: string) => {
      if (demoMode) return;
      if (nodesRef.current.some((n) => n.id === nodeId)) return;
      const node = await api.fetchNodeById(supabase, nodeId);
      if (node) mergeNode(node);
    },
    [supabase, mergeNode],
  );

  const createNode = useCallback(
    async (isGoal: boolean): Promise<Node> => {
      const title = isGoal ? "Untitled goal" : "Untitled node";
      if (demoMode) {
        const now = new Date().toISOString();
        const node: Node = {
          id: newId(), title, summary: null, content: emptyContent(),
          published: false, is_goal: isGoal, creator_id: "demo",
          created_at: now, updated_at: now,
        };
        mergeNode(node);
        touchNode(node.id);
        return node;
      }
      if (!userId) throw new Error("Not signed in");
      try {
        const node = await api.createNode(supabase, { creatorId: userId, title, isGoal });
        mergeNode(node);
        touchNode(node.id);
        return node;
      } catch (e) {
        setError(e instanceof Error ? e.message : "Could not create node.");
        throw e;
      }
    },
    [supabase, userId, mergeNode, touchNode],
  );

  const updateNodeSettings = useCallback(
    async (nodeId: string, patch: NodeSettingsPatch) => {
      const existing = nodesRef.current.find((n) => n.id === nodeId);
      if (!existing) return;
      if (demoMode) {
        mergeNode({ ...existing, ...patch, updated_at: new Date().toISOString() });
        touchNode(nodeId);
        return;
      }
      try {
        const node = await api.updateNode(supabase, nodeId, patch);
        mergeNode(node);
        touchNode(nodeId);
      } catch (e) {
        setError(e instanceof Error ? e.message : "Could not save node.");
        throw e;
      }
    },
    [supabase, mergeNode, touchNode],
  );

  const saveNodeContent = useCallback(
    async (nodeId: string, title: string, content: NodeContent) => {
      const existing = nodesRef.current.find((n) => n.id === nodeId);
      if (!existing) return;
      if (demoMode) {
        mergeNode({ ...existing, title, content, updated_at: new Date().toISOString() });
        touchNode(nodeId);
        return;
      }
      try {
        const node = await api.updateNode(supabase, nodeId, { title, content });
        mergeNode(node);
        touchNode(nodeId);
      } catch (e) {
        setError(e instanceof Error ? e.message : "Could not save node.");
        throw e;
      }
    },
    [supabase, mergeNode, touchNode],
  );

  const deleteNode = useCallback(
    async (nodeId: string) => {
      if (!demoMode) {
        try {
          await api.deleteNode(supabase, nodeId);
        } catch (e) {
          setError(e instanceof Error ? e.message : "Could not delete node.");
          throw e;
        }
      }
      // Edges cascade in the DB; mirror that locally in both modes.
      setNodes((prev) => prev.filter((n) => n.id !== nodeId));
      if (!demoMode) setVisibleNodes((prev) => prev.filter((n) => n.id !== nodeId));
      setEdges((prev) => prev.filter((e) => e.node_id !== nodeId && e.prereq_id !== nodeId));
    },
    [supabase],
  );

  const setNodePublished = useCallback(
    async (nodeId: string, published: boolean) => {
      const existing = nodesRef.current.find((n) => n.id === nodeId);
      if (!existing) return;
      if (demoMode) {
        mergeNode({ ...existing, published, updated_at: new Date().toISOString() });
        touchNode(nodeId);
        return;
      }
      try {
        const node = await api.updateNode(supabase, nodeId, { published });
        mergeNode(node);
        touchNode(nodeId);
      } catch (e) {
        setError(e instanceof Error ? e.message : "Could not publish node.");
        throw e;
      }
    },
    [supabase, mergeNode, touchNode],
  );

  const unpublishedClosure = useCallback(
    (nodeId: string): NodeListItem[] =>
      unpublishedInClosure(graph, nodeId).filter(
        (n) => demoMode || n.creator_id === userId,
      ),
    [graph, userId],
  );

  const publishClosure = useCallback(
    async (nodeId: string): Promise<number> => {
      const targets = unpublishedClosure(nodeId);
      if (targets.length === 0) return 0;
      const ids = new Set(targets.map((n) => n.id));
      if (demoMode) {
        const now = new Date().toISOString();
        setNodes((prev) =>
          prev.map((n) => (ids.has(n.id) ? { ...n, published: true, updated_at: now } : n)),
        );
        touchNode(nodeId);
        return targets.length;
      }
      try {
        const flipped = await api.publishNodes(supabase, [...ids]);
        const now = new Date().toISOString();
        setNodes((prev) =>
          prev.map((n) => (ids.has(n.id) ? { ...n, published: true, updated_at: now } : n)),
        );
        setVisibleNodes((prev) =>
          prev.map((n) => (ids.has(n.id) ? { ...n, published: true, updated_at: now } : n)),
        );
        touchNode(nodeId);
        return flipped;
      } catch (e) {
        setError(e instanceof Error ? e.message : "Could not publish.");
        throw e;
      }
    },
    [supabase, unpublishedClosure, touchNode],
  );

  const addPrereq = useCallback(
    async (nodeId: string, prereqId: string) => {
      if (!nodeId || !prereqId) return;
      if (edges.some((e) => e.node_id === nodeId && e.prereq_id === prereqId)) {
        throw new Error("That prerequisite is already added.");
      }
      // Pre-check mirrors the DB trigger so the creator gets the
      // warning without a round trip; if a race slips past it, the
      // trigger's message surfaces verbatim from nodes-api.
      if (wouldCreateCycle(graph, nodeId, prereqId)) {
        const node = graph.nodesById.get(nodeId);
        const prereq = graph.nodesById.get(prereqId);
        throw new Error(
          `That would make a loop: "${prereq?.title ?? prereqId}" already depends on "${node?.title ?? nodeId}" (directly or through other prerequisites), so it cannot also be a prerequisite of it.`,
        );
      }
      if (demoMode) {
        setEdges((prev) => [
          ...prev,
          { node_id: nodeId, prereq_id: prereqId, created_at: new Date().toISOString() },
        ]);
        touchNode(nodeId);
        return;
      }
      const edge = await api.addPrereq(supabase, nodeId, prereqId);
      setEdges((prev) => [...prev, edge]);
      touchNode(nodeId);
    },
    [supabase, edges, graph, touchNode],
  );

  const removePrereq = useCallback(
    async (nodeId: string, prereqId: string) => {
      if (!demoMode) await api.removePrereq(supabase, nodeId, prereqId);
      setEdges((prev) =>
        prev.filter((e) => !(e.node_id === nodeId && e.prereq_id === prereqId)),
      );
      touchNode(nodeId);
    },
    [supabase, touchNode],
  );

  const becomeCreator = useCallback(async () => {
    if (demoMode) {
      setIsCreator(true);
      return;
    }
    if (!userId) throw new Error("Not signed in");
    try {
      const enabled = await api.setCreatorMode(supabase, true);
      setIsCreator(enabled);
      // Creator flag flips what RLS lets us insert; reload so the
      // own-nodes list reflects the repaired profile immediately.
      await loadLive(userId);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not enable creator mode.");
      throw e;
    }
  }, [supabase, userId, loadLive]);

  const value = useMemo<StudioContextValue>(
    () => ({
      demoMode, hydrated, userId, isCreator, error,
      nodes, ownNodes, visibleNodes, edges, graph, nodeById,
      createNode, updateNodeSettings, saveNodeContent, deleteNode,
      setNodePublished, unpublishedClosure, publishClosure,
      addPrereq, removePrereq, becomeCreator, ensureNodeLoaded,
      previewDone, setPreviewDone, lastNodeId,
      // Legacy compat (see type): empty until B merges.
      courses: [], sections: [], lessons: [], deps: [],
      sectionsFor: () => [], lessonsFor: () => [], courseOfLesson: () => undefined,
    }),
    [
      hydrated, userId, isCreator, error, nodes, ownNodes, visibleNodes, edges,
      graph, nodeById, createNode, updateNodeSettings, saveNodeContent,
      deleteNode, setNodePublished, unpublishedClosure, publishClosure,
      addPrereq, removePrereq, becomeCreator, ensureNodeLoaded,
      previewDone, setPreviewDone, lastNodeId,
    ],
  );

  return <StudioContext.Provider value={value}>{children}</StudioContext.Provider>;
}

// Re-exported so editor pages can build blocks without importing the
// whole content model. The block model itself lives in lib/content.ts.
export type { LessonBlock };
