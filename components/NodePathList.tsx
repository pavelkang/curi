"use client";

// Linear topo-ordered learning path for a goal (decision D1: path list
// first, graph view later). Prerequisites come before dependents, the
// goal itself is last (lib/graph.ts topoPath). Nothing locks: a node
// whose prerequisites are not done yet is labelled "Waiting on
// prerequisites" but stays openable — prerequisites are a suggested
// order, not a gate.

import { CheckCircle2, Circle, Lock } from "lucide-react";
import { Badge } from "@astryxdesign/core/Badge";
import { Link } from "@astryxdesign/core/Link";
import { Text } from "@astryxdesign/core/Text";
import type { NodeListItem } from "@/lib/content";
import type { NodeGraph } from "@/lib/graph";
import { cn } from "@/lib/utils";

export function nodeHref(nodeId: string, goalId?: string | null): string {
  return goalId ? `/nodes/${nodeId}?goal=${goalId}` : `/nodes/${nodeId}`;
}

export default function NodePathList({
  path,
  graph,
  doneIds,
  goalId,
  currentId,
}: {
  path: NodeListItem[];
  graph: NodeGraph;
  doneIds: ReadonlySet<string>;
  goalId: string;
  currentId?: string;
}) {
  return (
    <ol className="divide-y divide-border">
      {path.map((node, i) => {
        const done = doneIds.has(node.id);
        const unmet = (graph.prereqsByNode.get(node.id) ?? []).filter(
          (p) => !doneIds.has(p),
        );
        const ready = !done && unmet.length === 0;
        const isCurrent = node.id === currentId;
        return (
          <li key={node.id}>
            <Link
              href={nodeHref(node.id, goalId)}
              className={cn(
                "group flex items-center gap-3 px-5 py-3.5 hover:bg-accent-muted sm:px-6",
                isCurrent && "bg-accent-muted",
              )}
            >
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-accent-muted text-xs font-bold text-accent">
                {i + 1}
              </span>
              {done ? (
                <CheckCircle2 className="h-5 w-5 shrink-0 text-accent" aria-hidden />
              ) : ready ? (
                <Circle className="h-5 w-5 shrink-0 text-accent" aria-hidden />
              ) : (
                <Lock className="h-5 w-5 shrink-0 text-secondary" aria-hidden />
              )}
              <span className="min-w-0 flex-1">
                <span
                  className={cn(
                    "block font-medium text-primary group-hover:text-accent",
                    isCurrent && "font-semibold text-accent",
                  )}
                >
                  {node.title}
                </span>
                {node.summary && (
                  <Text type="supporting" maxLines={1}>
                    {node.summary}
                  </Text>
                )}
              </span>
              {node.id === goalId && <Badge label="Goal" variant="neutral" />}
              {!node.published && <Badge label="Draft" variant="neutral" />}
              {done ? (
                <Badge label="Done" variant="success" />
              ) : ready ? (
                <Badge label="Ready" variant="neutral" />
              ) : (
                <Badge label="Waiting on prerequisites" variant="neutral" />
              )}
            </Link>
          </li>
        );
      })}
    </ol>
  );
}
