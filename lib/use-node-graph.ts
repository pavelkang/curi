"use client";

// Shared student-side data hook for the nodes schema: home, goal, and
// node pages all read the same visible graph + the learner's done set.
//
// Live mode: two flat selects via lib/nodes-api.ts (fetchGraph) plus
// fetchProgress when signed in. Signed-out browsing works — RLS returns
// published nodes/edges to anon, and there is no sign-in wall for
// reading. Done is global per node (node_progress PK has no goal_id);
// goalId on writes is context only.
//
// Demo mode (Supabase env unset): graph comes from the studio store's
// nodes-shaped demo snapshot (lib/demo-nodes.ts; store owned by
// workstream C) and done-state from localStorage
// (lib/node-progress.ts). Demo nodes carry their content inline; live
// list items do not, so pages fetch content per node when live.

import { useCallback, useEffect, useMemo, useState } from "react";
import { createClient, isSupabaseConfigured } from "@/lib/supabase/client";
import { useStudio } from "@/lib/studio-store";
import { demoGraphFromStudio } from "@/lib/demo-nodes";
import { readLocalDoneIds, writeLocalNodeDone } from "@/lib/node-progress";
import { buildGraph, type NodeGraph } from "@/lib/graph";
import {
  fetchGraph,
  fetchProgress,
  fetchPublishedGoals,
  setNodeDone,
} from "@/lib/nodes-api";
import type { Node, NodeListItem, NodePrereq } from "@/lib/content";

export const demoMode = !isSupabaseConfigured;

export type StudentGraph = {
  demoMode: boolean;
  loading: boolean;
  error: string;
  /** Visible nodes (live: published + own drafts; demo: store nodes). */
  nodes: NodeListItem[];
  /** Published goals, newest activity first (home-page list). */
  publishedGoals: NodeListItem[];
  edges: NodePrereq[];
  graph: NodeGraph;
  /** Demo only: full nodes with content, keyed by id. Empty live. */
  demoNodesById: Map<string, Node>;
  userId: string | null;
  signedIn: boolean;
  /** Global done set (live: node_progress; demo: localStorage). */
  doneIds: ReadonlySet<string>;
  toggleDone: (
    nodeId: string,
    done: boolean,
    goalId?: string | null,
  ) => Promise<void>;
  /** Demo preview ticks the teacher checklist step, as before. */
  markPreviewDone: () => void;
};

export function useNodeGraph(): StudentGraph {
  const studio = useStudio();
  const demo = useMemo(
    () => (demoMode ? demoGraphFromStudio(studio) : null),
    [studio],
  );

  const [liveNodes, setLiveNodes] = useState<NodeListItem[]>([]);
  const [liveEdges, setLiveEdges] = useState<NodePrereq[]>([]);
  const [liveGoals, setLiveGoals] = useState<NodeListItem[]>([]);
  const [userId, setUserId] = useState<string | null>(null);
  const [doneIds, setDoneIds] = useState<ReadonlySet<string>>(new Set());
  const [loading, setLoading] = useState(!demoMode);
  const [error, setError] = useState("");

  useEffect(() => {
    if (demoMode) return;
    const supabase = createClient();
    let cancelled = false;
    (async () => {
      try {
        const [{ data: userData }, { nodes, edges }, goals] =
          await Promise.all([
            supabase.auth.getUser(),
            fetchGraph(supabase),
            fetchPublishedGoals(supabase),
          ]);
        if (cancelled) return;
        const user = userData.user;
        setUserId(user?.id ?? null);
        setLiveNodes(nodes);
        setLiveEdges(edges);
        setLiveGoals(goals);
        if (user) {
          const progress = await fetchProgress(supabase, user.id);
          if (cancelled) return;
          setDoneIds(
            new Set(progress.filter((p) => p.done).map((p) => p.node_id)),
          );
        }
      } catch (e) {
        if (!cancelled) {
          setError(e instanceof Error ? e.message : "Could not load goals.");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Demo done-state lives in localStorage. It is read lazily once the
  // store has hydrated (pages show skeletons until then, so first
  // paint still matches the server render); toggles then own the set.
  const demoHydrated = demo?.hydrated ?? false;
  const [demoDoneIds, setDemoDoneIds] =
    useState<ReadonlySet<string> | null>(null);
  const effectiveDoneIds: ReadonlySet<string> = useMemo(
    () =>
      demoMode
        ? (demoDoneIds ?? (demoHydrated ? readLocalDoneIds() : new Set()))
        : doneIds,
    [demoDoneIds, demoHydrated, doneIds],
  );

  const nodes: NodeListItem[] = useMemo(
    () => (demoMode ? (demo?.nodes ?? []) : liveNodes),
    [demo, liveNodes],
  );
  const edges: NodePrereq[] = useMemo(
    () => (demoMode ? (demo?.edges ?? []) : liveEdges),
    [demo, liveEdges],
  );
  const graph = useMemo(() => buildGraph(nodes, edges), [nodes, edges]);
  const demoNodesById = useMemo(
    () => new Map((demo?.nodes ?? []).map((n) => [n.id, n])),
    [demo],
  );

  const toggleDone = useCallback(
    async (nodeId: string, done: boolean, goalId?: string | null) => {
      if (demoMode) {
        const next = new Set(effectiveDoneIds);
        if (done) next.add(nodeId);
        else next.delete(nodeId);
        setDemoDoneIds(next);
        writeLocalNodeDone(nodeId, done);
        return;
      }
      setDoneIds((prev) => {
        const next = new Set(prev);
        if (done) next.add(nodeId);
        else next.delete(nodeId);
        return next;
      });
      if (!userId) return;
      try {
        await setNodeDone(createClient(), {
          userId,
          nodeId,
          done,
          goalId: goalId ?? null,
        });
      } catch (e) {
        // Roll back the optimistic toggle; surface nothing silently.
        setDoneIds((prev) => {
          const next = new Set(prev);
          if (done) next.delete(nodeId);
          else next.add(nodeId);
          return next;
        });
        throw e;
      }
    },
    [userId, effectiveDoneIds],
  );

  const markPreviewDone = useCallback(() => {
    if (demo && !demo.previewDone) demo.setPreviewDone?.(true);
  }, [demo]);

  return {
    demoMode,
    loading: demoMode ? !demoHydrated : loading,
    error,
    nodes,
    publishedGoals: demoMode
      ? nodes
          .filter((n) => n.is_goal && n.published)
          .sort((a, b) => (a.updated_at < b.updated_at ? 1 : -1))
      : liveGoals,
    edges,
    graph,
    demoNodesById,
    userId,
    signedIn: demoMode || Boolean(userId),
    doneIds: effectiveDoneIds,
    toggleDone,
    markPreviewDone,
  };
}
