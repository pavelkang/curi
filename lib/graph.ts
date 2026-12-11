// Prerequisite graph utilities (nodes schema).
//
// Edge semantics: an edge {node_id, prereq_id} means node_id depends on
// prereq_id — learn the prereq first. The graph is fetched with two flat
// selects (visible nodes + visible edges, lib/nodes-api.ts) and all
// closure / ordering math happens here, client-side. No PostgREST
// embeds: node_prereqs has two FKs to nodes, so embeds are ambiguous
// (PGRST201) without FK hints, and flat selects match existing style.
//
// Ordering: suggested path = topological order of a goal's transitive
// closure, prerequisites before dependents, goal last. Ties break by
// created_at (authoring order, closest to the old `position` intent),
// then id for determinism. The DB trigger check_prereq_loop rejects
// cycles on write, but these functions still terminate on cyclic input
// (demo-mode data, hand-edited rows) instead of hanging or dropping
// nodes silently.

import type { NodeListItem, NodePrereq } from "./content";

/** Minimum shape graph math needs; Node and NodeListItem both satisfy it. */
export type GraphNode = Pick<NodeListItem, "id" | "created_at"> &
  Partial<Pick<NodeListItem, "published" | "creator_id" | "is_goal">>;

export type NodeGraph<T extends GraphNode = NodeListItem> = {
  nodesById: Map<string, T>;
  /** node id -> ids it depends on (learn these first). */
  prereqsByNode: Map<string, string[]>;
  /** node id -> ids that depend on it (it unlocks these). */
  dependentsByNode: Map<string, string[]>;
};

function byCreatedAt<T extends GraphNode>(a: T, b: T): number {
  if (a.created_at !== b.created_at) return a.created_at < b.created_at ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/**
 * Build adjacency from flat node/edge lists. Edges pointing at nodes
 * not in the list are ignored — under RLS an edge is only visible when
 * both ends are, but a creator's draft prereq of a published goal (or
 * vice versa) can still produce a dangling end in mixed fetches.
 */
export function buildGraph<T extends GraphNode>(
  nodes: readonly T[],
  edges: readonly NodePrereq[],
): NodeGraph<T> {
  const nodesById = new Map<string, T>();
  const prereqsByNode = new Map<string, string[]>();
  const dependentsByNode = new Map<string, string[]>();
  for (const node of nodes) {
    nodesById.set(node.id, node);
    prereqsByNode.set(node.id, []);
    dependentsByNode.set(node.id, []);
  }
  for (const edge of edges) {
    if (!nodesById.has(edge.node_id) || !nodesById.has(edge.prereq_id)) continue;
    if (edge.node_id === edge.prereq_id) continue;
    prereqsByNode.get(edge.node_id)!.push(edge.prereq_id);
    dependentsByNode.get(edge.prereq_id)!.push(edge.node_id);
  }
  const sortIds = (ids: string[]) =>
    ids.sort((x, y) => byCreatedAt(nodesById.get(x)!, nodesById.get(y)!));
  for (const ids of prereqsByNode.values()) sortIds(ids);
  for (const ids of dependentsByNode.values()) sortIds(ids);
  return { nodesById, prereqsByNode, dependentsByNode };
}

export function prereqsOf<T extends GraphNode>(graph: NodeGraph<T>, nodeId: string): T[] {
  return (graph.prereqsByNode.get(nodeId) ?? [])
    .map((id) => graph.nodesById.get(id))
    .filter((n): n is T => Boolean(n));
}

export function dependentsOf<T extends GraphNode>(graph: NodeGraph<T>, nodeId: string): T[] {
  return (graph.dependentsByNode.get(nodeId) ?? [])
    .map((id) => graph.nodesById.get(id))
    .filter((n): n is T => Boolean(n));
}

/**
 * Transitive prerequisite closure of a node, including the node itself.
 * Unknown root id → empty set. Cycle-safe (visited set).
 */
export function closureIds<T extends GraphNode>(graph: NodeGraph<T>, rootId: string): Set<string> {
  const seen = new Set<string>();
  if (!graph.nodesById.has(rootId)) return seen;
  const stack = [rootId];
  while (stack.length > 0) {
    const id = stack.pop()!;
    if (seen.has(id)) continue;
    seen.add(id);
    for (const prereqId of graph.prereqsByNode.get(id) ?? []) stack.push(prereqId);
  }
  return seen;
}

/**
 * Suggested learning path for a goal: its closure in topological order
 * (every node after all its prerequisites, goal last), ties broken by
 * created_at. If the closure somehow contains a cycle, the cyclic
 * remainder is appended in created_at order rather than dropped.
 */
export function topoPath<T extends GraphNode>(graph: NodeGraph<T>, rootId: string): T[] {
  const closure = closureIds(graph, rootId);
  const pending = new Map<string, number>(); // unmet prereqs inside closure
  for (const id of closure) {
    pending.set(
      id,
      (graph.prereqsByNode.get(id) ?? []).filter((p) => closure.has(p)).length,
    );
  }
  const ready: T[] = [...closure]
    .filter((id) => pending.get(id) === 0)
    .map((id) => graph.nodesById.get(id)!)
    .sort(byCreatedAt);
  const path: T[] = [];
  const emitted = new Set<string>();
  while (ready.length > 0) {
    const node = ready.shift()!;
    if (emitted.has(node.id)) continue;
    emitted.add(node.id);
    path.push(node);
    for (const dependentId of graph.dependentsByNode.get(node.id) ?? []) {
      if (!closure.has(dependentId) || emitted.has(dependentId)) continue;
      const left = (pending.get(dependentId) ?? 0) - 1;
      pending.set(dependentId, left);
      if (left === 0) {
        ready.push(graph.nodesById.get(dependentId)!);
        ready.sort(byCreatedAt);
      }
    }
  }
  if (path.length < closure.size) {
    const rest = [...closure]
      .filter((id) => !emitted.has(id))
      .map((id) => graph.nodesById.get(id)!)
      .sort(byCreatedAt);
    path.push(...rest);
  }
  return path;
}

/**
 * Would adding edge nodeId → prereqId ("nodeId depends on prereqId")
 * create a loop? Mirrors the DB trigger so the studio can warn before
 * the insert; the DB message remains the source of truth on write.
 */
export function wouldCreateCycle<T extends GraphNode>(
  graph: NodeGraph<T>,
  nodeId: string,
  prereqId: string,
): boolean {
  if (nodeId === prereqId) return true;
  return closureIds(graph, prereqId).has(nodeId);
}

/** Done rollup over a goal's closure. Done is global per node. */
export function progressRollup<T extends GraphNode>(
  graph: NodeGraph<T>,
  goalId: string,
  doneIds: ReadonlySet<string>,
): { total: number; done: number; percent: number } {
  const closure = closureIds(graph, goalId);
  let done = 0;
  for (const id of closure) if (doneIds.has(id)) done += 1;
  const total = closure.size;
  return { total, done, percent: total === 0 ? 0 : Math.round((done / total) * 100) };
}

/**
 * Nodes in the goal's closure that are ready to learn next: not done,
 * and every prerequisite done. In path order.
 */
export function readyNodes<T extends GraphNode>(
  graph: NodeGraph<T>,
  goalId: string,
  doneIds: ReadonlySet<string>,
): T[] {
  return topoPath(graph, goalId).filter(
    (node) =>
      !doneIds.has(node.id) &&
      (graph.prereqsByNode.get(node.id) ?? []).every((p) => doneIds.has(p)),
  );
}

/**
 * Unpublished nodes inside a node's closure (including itself) — the
 * set a "publish closure" action would flip public. Callers filter to
 * the creator's own nodes before writing; RLS rejects the rest anyway.
 */
export function unpublishedInClosure<T extends GraphNode>(
  graph: NodeGraph<T>,
  rootId: string,
): T[] {
  return topoPath(graph, rootId).filter((node) => node.published === false);
}
