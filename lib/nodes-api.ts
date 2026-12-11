// Data-access layer for the nodes schema (2026-11-20 redesign).
//
// Flat selects + client-side graph assembly (lib/graph.ts). No
// PostgREST embeds anywhere: node_prereqs and node_progress each have
// two FKs to nodes, so embeds are ambiguous (PGRST201) without hints,
// and two flat queries cover every page at current scale.
//
// Every function takes the Supabase client explicitly so browser,
// server, and test callers share one implementation. RLS is the
// enforcement layer: reads return what the caller may see (published
// or own nodes; edges only when both ends are visible), writes are
// creator/owner-scoped by policy. Errors throw with the PostgREST
// message verbatim — notably the check_prereq_loop trigger's
// human-readable loop message, which the studio surfaces as-is.

import type { SupabaseClient } from "@supabase/supabase-js";
import {
  parseContent,
  type Node,
  type NodeContent,
  type NodeListItem,
  type NodePrereq,
  type NodeProgress,
  type Profile,
} from "./content";
import { buildGraph, type NodeGraph } from "./graph";

const NODE_LIST_COLUMNS =
  "id,title,summary,published,is_goal,creator_id,created_at,updated_at";
const NODE_COLUMNS = `${NODE_LIST_COLUMNS},content`;

type NodeRow = Omit<Node, "content"> & { content: unknown };

function toNode(row: NodeRow): Node {
  return { ...row, content: parseContent(row.content) };
}

function fail(error: { message: string } | null): void {
  if (error) throw new Error(error.message);
}

// --- Reads -----------------------------------------------------------------

/** All nodes visible to the caller (published + own drafts), no content. */
export async function fetchVisibleNodes(
  supabase: SupabaseClient,
): Promise<NodeListItem[]> {
  const { data, error } = await supabase
    .from("nodes")
    .select(NODE_LIST_COLUMNS)
    .order("updated_at", { ascending: false });
  fail(error);
  return (data ?? []) as NodeListItem[];
}

/** Published goals — the home-page list. Newest activity first. */
export async function fetchPublishedGoals(
  supabase: SupabaseClient,
): Promise<NodeListItem[]> {
  const { data, error } = await supabase
    .from("nodes")
    .select(NODE_LIST_COLUMNS)
    .eq("is_goal", true)
    .eq("published", true)
    .order("updated_at", { ascending: false });
  fail(error);
  return (data ?? []) as NodeListItem[];
}

/** The creator's own nodes (drafts included), goals first handled by UI. */
export async function fetchOwnNodes(
  supabase: SupabaseClient,
  creatorId: string,
): Promise<NodeListItem[]> {
  const { data, error } = await supabase
    .from("nodes")
    .select(NODE_LIST_COLUMNS)
    .eq("creator_id", creatorId)
    .order("updated_at", { ascending: false });
  fail(error);
  return (data ?? []) as NodeListItem[];
}

/** One node with content, or null when missing / not visible under RLS. */
export async function fetchNodeById(
  supabase: SupabaseClient,
  nodeId: string,
): Promise<Node | null> {
  const { data, error } = await supabase
    .from("nodes")
    .select(NODE_COLUMNS)
    .eq("id", nodeId)
    .maybeSingle();
  fail(error);
  return data ? toNode(data as NodeRow) : null;
}

/** All prerequisite edges visible to the caller (both ends visible). */
export async function fetchEdges(supabase: SupabaseClient): Promise<NodePrereq[]> {
  const { data, error } = await supabase
    .from("node_prereqs")
    .select("node_id,prereq_id,created_at");
  fail(error);
  return (data ?? []) as NodePrereq[];
}

/** Visible nodes + edges + assembled graph, in two flat queries. */
export async function fetchGraph(
  supabase: SupabaseClient,
): Promise<{ nodes: NodeListItem[]; edges: NodePrereq[]; graph: NodeGraph }> {
  const [nodes, edges] = await Promise.all([
    fetchVisibleNodes(supabase),
    fetchEdges(supabase),
  ]);
  return { nodes, edges, graph: buildGraph(nodes, edges) };
}

/** The signed-in user's progress rows (RLS: own only). */
export async function fetchProgress(
  supabase: SupabaseClient,
  userId: string,
): Promise<NodeProgress[]> {
  const { data, error } = await supabase
    .from("node_progress")
    .select("user_id,node_id,done,goal_id,last_viewed_at,updated_at")
    .eq("user_id", userId);
  fail(error);
  return (data ?? []) as NodeProgress[];
}

export async function fetchProfile(
  supabase: SupabaseClient,
  userId: string,
): Promise<Profile | null> {
  const { data, error } = await supabase
    .from("profiles")
    .select("id,display_name,is_creator,created_at")
    .eq("id", userId)
    .maybeSingle();
  fail(error);
  return (data as Profile | null) ?? null;
}

// --- Progress writes --------------------------------------------------------

/**
 * Self-mark done/undone. Done is global per node; goalId records the
 * goal being pursued (continue-where-you-left-off context).
 */
export async function setNodeDone(
  supabase: SupabaseClient,
  args: { userId: string; nodeId: string; done: boolean; goalId?: string | null },
): Promise<NodeProgress> {
  const { data, error } = await supabase
    .from("node_progress")
    .upsert(
      {
        user_id: args.userId,
        node_id: args.nodeId,
        done: args.done,
        goal_id: args.goalId ?? null,
        last_viewed_at: new Date().toISOString(),
      },
      { onConflict: "user_id,node_id" },
    )
    .select("user_id,node_id,done,goal_id,last_viewed_at,updated_at")
    .single();
  fail(error);
  return data as NodeProgress;
}

/** Record a view without touching done (upsert updates only sent columns). */
export async function recordNodeViewed(
  supabase: SupabaseClient,
  args: { userId: string; nodeId: string; goalId?: string | null },
): Promise<void> {
  const { error } = await supabase.from("node_progress").upsert(
    {
      user_id: args.userId,
      node_id: args.nodeId,
      goal_id: args.goalId ?? null,
      last_viewed_at: new Date().toISOString(),
    },
    { onConflict: "user_id,node_id" },
  );
  fail(error);
}

// --- Creator writes ---------------------------------------------------------
// RLS: insert requires profile.is_creator and creator_id = auth.uid();
// update/delete are own-node only. Edge insert requires owning node_id
// and visibility of prereq_id (creators can build on others' published
// nodes); edges are insert/delete only, no update policy.

export async function createNode(
  supabase: SupabaseClient,
  args: {
    creatorId: string;
    title: string;
    isGoal?: boolean;
    summary?: string | null;
  },
): Promise<Node> {
  const { data, error } = await supabase
    .from("nodes")
    .insert({
      creator_id: args.creatorId,
      title: args.title,
      is_goal: args.isGoal ?? false,
      summary: args.summary ?? null,
    })
    .select(NODE_COLUMNS)
    .single();
  fail(error);
  return toNode(data as NodeRow);
}

export type NodePatch = Partial<{
  title: string;
  summary: string | null;
  is_goal: boolean;
  published: boolean;
  content: NodeContent;
}>;

export async function updateNode(
  supabase: SupabaseClient,
  nodeId: string,
  patch: NodePatch,
): Promise<Node> {
  const { data, error } = await supabase
    .from("nodes")
    .update(patch)
    .eq("id", nodeId)
    .select(NODE_COLUMNS)
    .single();
  fail(error);
  return toNode(data as NodeRow);
}

export async function deleteNode(
  supabase: SupabaseClient,
  nodeId: string,
): Promise<void> {
  const { error } = await supabase.from("nodes").delete().eq("id", nodeId);
  fail(error);
}

/**
 * Publish a batch of nodes (publish-closure action). Callers pass the
 * creator's own unpublished closure ids (lib/graph.ts
 * unpublishedInClosure); RLS silently scopes the update to own nodes.
 * Returns how many rows were actually flipped.
 */
export async function publishNodes(
  supabase: SupabaseClient,
  nodeIds: readonly string[],
): Promise<number> {
  if (nodeIds.length === 0) return 0;
  const { data, error } = await supabase
    .from("nodes")
    .update({ published: true })
    .in("id", [...nodeIds])
    .select("id");
  fail(error);
  return data?.length ?? 0;
}

/**
 * Add edge "nodeId depends on prereqId". A loop attempt throws the DB
 * trigger's message verbatim ("That would make a loop: ...").
 */
export async function addPrereq(
  supabase: SupabaseClient,
  nodeId: string,
  prereqId: string,
): Promise<NodePrereq> {
  const { data, error } = await supabase
    .from("node_prereqs")
    .insert({ node_id: nodeId, prereq_id: prereqId })
    .select("node_id,prereq_id,created_at")
    .single();
  fail(error);
  return data as NodePrereq;
}

export async function removePrereq(
  supabase: SupabaseClient,
  nodeId: string,
  prereqId: string,
): Promise<void> {
  const { error } = await supabase
    .from("node_prereqs")
    .delete()
    .eq("node_id", nodeId)
    .eq("prereq_id", prereqId);
  fail(error);
}

// --- Creator onboarding ------------------------------------------------------

/**
 * Flip own creator flag via the set_creator_mode RPC (also repairs a
 * missing profile row). Direct profiles writes are grant-blocked, so
 * this RPC is the only path. Open self-serve for now (decision D5).
 */
export async function setCreatorMode(
  supabase: SupabaseClient,
  enable: boolean,
): Promise<boolean> {
  const { data, error } = await supabase.rpc("set_creator_mode", { enable });
  fail(error);
  return Boolean(data);
}
