"use client";

// Node page: one unit of content (goal or prerequisite) rendered from
// its JSON blocks, with "Learn first" prerequisites, "Unlocks"
// dependents, and a self-marked Done toggle. Completion never gates
// anything else. `?goal=` carries the goal being pursued: it scopes
// the sidebar path and is recorded as goal_id context on progress
// writes (done itself is global per node).
//
// Signed-out reading of published nodes works; marking done and
// view-tracking need a signed-in user. An unpublished node is only
// reachable by its creator (RLS), badged Draft; anyone else gets a
// clean not-found.

import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { CheckCircle2, Circle } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { useNodeGraph } from "@/lib/use-node-graph";
import { closureIds, dependentsOf, prereqsOf, topoPath } from "@/lib/graph";
import { pageLinkResolver } from "@/lib/page-links";
import { fetchNodeById, recordNodeViewed } from "@/lib/nodes-api";
import type { Node, NodeListItem } from "@/lib/content";
import LessonRenderer from "@/components/LessonRenderer";
import NodePathList, { nodeHref } from "@/components/NodePathList";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Badge } from "@astryxdesign/core/Badge";
import { Heading } from "@astryxdesign/core/Heading";
import { Link } from "@astryxdesign/core/Link";
import { Skeleton } from "@astryxdesign/core/Skeleton";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";

function NodeLinkList({
  title,
  nodes,
  doneIds,
  goalId,
}: {
  title: string;
  nodes: NodeListItem[];
  doneIds: ReadonlySet<string>;
  goalId: string | null;
}) {
  if (nodes.length === 0) return null;
  return (
    <VStack gap={2}>
      <Heading level={3}>{title}</Heading>
      <Card className="overflow-hidden">
        <ul className="divide-y divide-border">
          {nodes.map((node) => (
            <li key={node.id}>
              <Link
                href={nodeHref(node.id, goalId)}
                className="group flex items-center gap-3 px-5 py-3 hover:bg-accent-muted sm:px-6"
              >
                {doneIds.has(node.id) ? (
                  <CheckCircle2 className="h-5 w-5 shrink-0 text-accent" aria-hidden />
                ) : (
                  <Circle className="h-5 w-5 shrink-0 text-accent" aria-hidden />
                )}
                <span className="flex-1 font-medium text-primary group-hover:text-accent">
                  {node.title}
                </span>
                {node.is_goal && <Badge label="Goal" variant="neutral" />}
                {!node.published && <Badge label="Draft" variant="neutral" />}
                {doneIds.has(node.id) && (
                  <Badge label="Done" variant="success" />
                )}
              </Link>
            </li>
          ))}
        </ul>
      </Card>
    </VStack>
  );
}

export default function NodeDetail({ nodeId }: { nodeId: string }) {
  const searchParams = useSearchParams();
  const goalParam = searchParams.get("goal");
  const student = useNodeGraph();
  const [node, setNode] = useState<Node | null>(null);
  const [contentLoading, setContentLoading] = useState(!student.demoMode);
  const [contentError, setContentError] = useState("");
  const [toggleError, setToggleError] = useState("");
  const viewedRef = useRef<string | null>(null);

  const listItem = student.graph.nodesById.get(nodeId);
  const visibleNode =
    listItem &&
    (listItem.published || listItem.creator_id === student.userId)
      ? listItem
      : undefined;
  // Goal context only counts if it names a visible goal node.
  const goalItem = goalParam
    ? student.graph.nodesById.get(goalParam)
    : undefined;
  const goalId = goalItem?.is_goal ? goalParam : null;

  useEffect(() => {
    if (student.demoMode || student.loading || !visibleNode) return;
    let cancelled = false;
    fetchNodeById(createClient(), nodeId)
      .then((fetched) => {
        if (!cancelled) setNode(fetched);
      })
      .catch((e: unknown) => {
        if (!cancelled) {
          setContentError(
            e instanceof Error ? e.message : "Could not load this page.",
          );
        }
      })
      .finally(() => {
        if (!cancelled) setContentLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [student.demoMode, student.loading, visibleNode?.id, nodeId]);

  // Record the view once per node+goal for signed-in learners
  // (last_viewed_at / continue-where-you-left-off). Best-effort: a
  // failed view record must not break reading.
  const userId = student.userId;
  useEffect(() => {
    if (student.demoMode || !userId || !visibleNode) return;
    const key = `${nodeId}:${goalId ?? ""}`;
    if (viewedRef.current === key) return;
    viewedRef.current = key;
    recordNodeViewed(createClient(), { userId, nodeId, goalId }).catch(
      () => {
        viewedRef.current = null;
      },
    );
  }, [student.demoMode, userId, visibleNode, nodeId, goalId]);

  const markPreviewDone = student.markPreviewDone;
  useEffect(() => {
    if (student.demoMode && visibleNode) markPreviewDone();
  }, [student.demoMode, visibleNode, markPreviewDone]);

  if (student.loading || (visibleNode && contentLoading)) {
    return (
      <VStack gap={4}>
        <Skeleton height={36} width="66%" />
        <Skeleton height={256} />
        <Skeleton height={128} />
      </VStack>
    );
  }

  if (!visibleNode) {
    return (
      <Card>
        <VStack gap={2}>
          <Text weight="semibold">Page not found</Text>
          <Text type="supporting">
            {student.demoMode
              ? "No page with this id in this browser."
              : student.error ||
                "It may not exist, may not be published yet, or you may not have access to it."}
          </Text>
          <div>
            <Button label="Back to goals" variant="secondary" href="/" />
          </div>
        </VStack>
      </Card>
    );
  }

  const shownNode: Node | null = student.demoMode
    ? (student.demoNodesById.get(nodeId) ?? null)
    : node;
  const done = student.doneIds.has(nodeId);
  const prereqs = prereqsOf(student.graph, nodeId);
  const dependents = dependentsOf(student.graph, nodeId);
  const path = goalId ? topoPath(student.graph, goalId) : [];
  const goalClosure = goalId ? closureIds(student.graph, goalId) : null;
  const pageLink = pageLinkResolver({
    visible: (id) => {
      const n = student.graph.nodesById.get(id);
      return Boolean(n && (n.published || n.creator_id === student.userId));
    },
    goalId,
    onGoalPath: (id) => Boolean(goalClosure?.has(id)),
    done: (id) => student.doneIds.has(id),
  });

  const toggleDone = async () => {
    setToggleError("");
    try {
      await student.toggleDone(nodeId, !done, goalId);
    } catch (e) {
      setToggleError(
        e instanceof Error ? e.message : "Could not save your progress.",
      );
    }
  };

  const sidebar = goalId ? (
    <Card className="overflow-hidden">
      <div className="border-b border-border px-5 py-4 sm:px-6">
        <Text weight="semibold">{goalItem?.title}</Text>
        <div>
          <Text type="supporting">Learning path</Text>
        </div>
      </div>
      <NodePathList
        path={path}
        graph={student.graph}
        doneIds={student.doneIds}
        goalId={goalId}
        currentId={nodeId}
      />
    </Card>
  ) : null;

  return (
    <div
      className={
        sidebar
          ? "lg:grid lg:grid-cols-[minmax(0,1fr)_360px] lg:items-start lg:gap-8"
          : undefined
      }
    >
      <div className="min-w-0 space-y-8">
        <div className="space-y-3">
          <Button
            label={goalId ? "Back to goal" : "Back to goals"}
            variant="ghost"
            size="sm"
            href={goalId ? `/goals/${goalId}` : "/"}
          />
          <div className="flex flex-wrap items-center gap-2">
            <Heading level={1}>{visibleNode.title}</Heading>
            {visibleNode.is_goal && <Badge label="Goal" variant="neutral" />}
            {!visibleNode.published && (
              <Badge label="Draft" variant="neutral" />
            )}
            {done && <Badge label="Done" variant="success" />}
          </div>
          {visibleNode.summary && (
            <div>
              <Text>{visibleNode.summary}</Text>
            </div>
          )}
          {visibleNode.is_goal && nodeId !== goalId && (
            <div>
              <Button
                label="Open goal path"
                variant="secondary"
                size="sm"
                href={`/goals/${nodeId}`}
              />
            </div>
          )}
        </div>

        {contentError ? (
          <Card>
            <Text type="supporting">{contentError}</Text>
          </Card>
        ) : shownNode ? (
          <LessonRenderer content={shownNode.content} pageLink={pageLink} />
        ) : null}

        <NodeLinkList
          title="Learn first"
          nodes={prereqs}
          doneIds={student.doneIds}
          goalId={goalId}
        />
        <NodeLinkList
          title="Unlocks"
          nodes={dependents}
          doneIds={student.doneIds}
          goalId={goalId}
        />

        <Card>
          <VStack gap={2}>
            <div className="flex flex-wrap items-center justify-between gap-4">
              {student.signedIn ? (
                <Button
                  label={done ? "Mark as not done" : "Mark as done"}
                  size="lg"
                  variant={done ? "secondary" : "default"}
                  onClick={() => void toggleDone()}
                />
              ) : (
                <>
                  <Text type="supporting">
                    Sign in to mark this done and track progress.
                  </Text>
                  <Button label="Sign in" size="lg" href="/auth" />
                </>
              )}
            </div>
            {toggleError && <Text type="supporting">{toggleError}</Text>}
          </VStack>
        </Card>

        {sidebar && <div className="lg:hidden">{sidebar}</div>}
      </div>
      {sidebar && (
        <aside className="sticky top-24 hidden lg:block">{sidebar}</aside>
      )}
    </div>
  );
}
