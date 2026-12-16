// Unit tests for lib/graph.ts + references-block parsing.
// Run: npm test (node:test with type stripping; no framework dependency).
import assert from "node:assert/strict";
import test from "node:test";
import { parseContent, type NodeListItem, type NodePrereq } from "./content.ts";
import {
  buildGraph,
  closureIds,
  dependentsOf,
  prereqsOf,
  progressRollup,
  readyNodes,
  topoPath,
  unpublishedInClosure,
  wouldCreateCycle,
} from "./graph.ts";

function node(
  id: string,
  created_at: string,
  extra: Partial<NodeListItem> = {},
): NodeListItem {
  return {
    id,
    title: id,
    summary: null,
    published: true,
    is_goal: false,
    creator_id: "creator",
    created_at,
    updated_at: created_at,
    ...extra,
  };
}

function edge(node_id: string, prereq_id: string): NodePrereq {
  return { node_id, prereq_id, created_at: "2026-11-20T00:00:00Z" };
}

// Mirrors the live seed shape: goal -> ETH -> {3SAT, Complexity}.
const nodes = [
  node("complexity", "2026-11-20T01:00:00Z"),
  node("3sat", "2026-11-20T02:00:00Z"),
  node("eth", "2026-11-20T03:00:00Z"),
  node("goal", "2026-11-20T04:00:00Z", { is_goal: true }),
  node("unrelated", "2026-11-20T05:00:00Z"),
];
const edges = [edge("goal", "eth"), edge("eth", "3sat"), edge("eth", "complexity")];
const graph = buildGraph(nodes, edges);

test("closure includes root and transitive prereqs only", () => {
  assert.deepEqual(
    [...closureIds(graph, "goal")].sort(),
    ["3sat", "complexity", "eth", "goal"],
  );
  assert.equal(closureIds(graph, "missing").size, 0);
});

test("topoPath orders prereqs before dependents, goal last, created_at tie-break", () => {
  assert.deepEqual(
    topoPath(graph, "goal").map((n) => n.id),
    ["complexity", "3sat", "eth", "goal"],
  );
});

test("prereqsOf / dependentsOf are created_at ordered", () => {
  assert.deepEqual(prereqsOf(graph, "eth").map((n) => n.id), ["complexity", "3sat"]);
  assert.deepEqual(dependentsOf(graph, "eth").map((n) => n.id), ["goal"]);
});

test("dangling and self edges are ignored", () => {
  const g = buildGraph(nodes, [...edges, edge("goal", "ghost"), edge("goal", "goal")]);
  assert.deepEqual(prereqsOf(g, "goal").map((n) => n.id), ["eth"]);
});

test("wouldCreateCycle mirrors the DB loop rule", () => {
  assert.equal(wouldCreateCycle(graph, "complexity", "goal"), true);
  assert.equal(wouldCreateCycle(graph, "goal", "goal"), true);
  assert.equal(wouldCreateCycle(graph, "goal", "unrelated"), false);
});

test("topoPath terminates on cyclic input and keeps every node", () => {
  const cyclic = buildGraph(nodes, [...edges, edge("complexity", "goal")]);
  const path = topoPath(cyclic, "goal").map((n) => n.id);
  assert.equal(path.length, 4);
  assert.deepEqual([...path].sort(), ["3sat", "complexity", "eth", "goal"]);
});

test("progressRollup and readyNodes", () => {
  const done = new Set(["complexity"]);
  assert.deepEqual(progressRollup(graph, "goal", done), {
    total: 4,
    done: 1,
    percent: 25,
  });
  assert.deepEqual(readyNodes(graph, "goal", done).map((n) => n.id), ["3sat"]);
  assert.deepEqual(
    readyNodes(graph, "goal", new Set(["complexity", "3sat"])).map((n) => n.id),
    ["eth"],
  );
});

test("unpublishedInClosure finds drafts a publish-closure would flip", () => {
  const g = buildGraph(
    nodes.map((n) => (n.id === "eth" ? { ...n, published: false } : n)),
    edges,
  );
  assert.deepEqual(unpublishedInClosure(g, "goal").map((n) => n.id), ["eth"]);
});

test("parseContent keeps references blocks and drops malformed items", () => {
  const parsed = parseContent({
    version: 1,
    blocks: [
      {
        kind: "references",
        id: "r1",
        items: [
          { id: "i1", url: "https://example.com", preview: "Example" },
          { id: "i2", url: "https://example.org" },
          { id: "i3" },
          "junk",
        ],
      },
      { kind: "markdown", id: "m1", markdown: "hi" },
    ],
  });
  assert.equal(parsed.blocks.length, 2);
  const refs = parsed.blocks[0];
  assert.equal(parsed.blocks[1].kind === "markdown" && parsed.blocks[1].previews, undefined);
  assert.equal(refs.kind, "references");
  if (refs.kind === "references") {
    // Legacy text previews become the link card's title; a missing
    // preview falls back to the host.
    assert.deepEqual(refs.items, [
      { id: "i1", url: "https://example.com/", note: undefined, preview: { type: "link", siteName: "example.com", title: "Example" } },
      { id: "i2", url: "https://example.org/", note: undefined, preview: { type: "link", siteName: "example.org" } },
    ]);
  }
});

test("page links: hrefs round-trip and resolve per reader", async () => {
  const { pageLinkHref, pageLinkId, pageLinkResolver } = await import("./page-links.ts");
  assert.equal(pageLinkId(pageLinkHref("abc-123")), "abc-123");
  assert.equal(pageLinkId("https://example.com/nodes/x"), null);
  const resolve = pageLinkResolver({
    visible: (id) => id !== "hidden",
    goalId: "g",
    onGoalPath: (id) => id === "onpath",
    done: (id) => id === "onpath",
  });
  assert.deepEqual(resolve("onpath"), { href: "/nodes/onpath?goal=g", done: true });
  assert.deepEqual(resolve("other"), { href: "/nodes/other", done: false });
  assert.equal(resolve("hidden"), null);
});
