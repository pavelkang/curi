"use client";

// Goal page: the goal node's own content blocks, then the linear
// topo-ordered path through its prerequisite closure (prerequisites
// first, goal last) with done / ready / waiting state and a progress
// rollup. Done is global per node, so a shared prerequisite counts in
// every goal that needs it.
//
// Visibility: RLS returns published nodes plus the signed-in creator's
// own drafts. An unpublished goal is therefore only reachable by its
// creator (preview, badged Draft); anyone else gets the same clean
// not-found as a missing id. Signed-out reading of published goals
// works — no sign-in wall.

import { useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { useNodeGraph } from "@/lib/use-node-graph";
import { closureIds, progressRollup, readyNodes, topoPath } from "@/lib/graph";
import { pageLinkResolver } from "@/lib/page-links";
import { fetchNodeById } from "@/lib/nodes-api";
import type { Node } from "@/lib/content";
import LessonRenderer from "@/components/LessonRenderer";
import NodePathList, { nodeHref } from "@/components/NodePathList";
import { Card } from "@/components/ui/card";
import { Badge } from "@astryxdesign/core/Badge";
import { Breadcrumbs } from "@astryxdesign/core/Breadcrumbs";
import { BreadcrumbItem } from "@astryxdesign/core/Breadcrumbs";
import { Button } from "@/components/ui/button";
import { Heading } from "@astryxdesign/core/Heading";
import { Skeleton } from "@astryxdesign/core/Skeleton";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";

export default function GoalDetail({ goalId }: { goalId: string }) {
  const student = useNodeGraph();
  const [goal, setGoal] = useState<Node | null>(null);
  const [contentLoading, setContentLoading] = useState(!student.demoMode);
  const [contentError, setContentError] = useState("");

  const listItem = student.graph.nodesById.get(goalId);
  // A goal page is only for goal nodes the caller may see. An
  // unpublished goal visible under RLS is the creator's own draft.
  const visibleGoal =
    listItem?.is_goal &&
    (listItem.published || listItem.creator_id === student.userId)
      ? listItem
      : undefined;

  // Live: goal content blocks come from fetchNodeById (list fetches
  // skip the jsonb). Demo: content rides along in the store snapshot.
  useEffect(() => {
    if (student.demoMode || student.loading || !visibleGoal) return;
    let cancelled = false;
    fetchNodeById(createClient(), goalId)
      .then((node) => {
        if (!cancelled) setGoal(node);
      })
      .catch((e: unknown) => {
        if (!cancelled) {
          setContentError(
            e instanceof Error ? e.message : "Could not load this goal.",
          );
        }
      })
      .finally(() => {
        if (!cancelled) setContentLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // visibleGoal identity changes as the graph reloads; key on its id.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [student.demoMode, student.loading, visibleGoal?.id, goalId]);

  // Visiting the learner goal page in demo mode IS a preview: this
  // browser is the teacher's browser (checklist step, as before).
  const markPreviewDone = student.markPreviewDone;
  useEffect(() => {
    if (student.demoMode && visibleGoal) markPreviewDone();
  }, [student.demoMode, visibleGoal, markPreviewDone]);

  if (student.loading || (visibleGoal && contentLoading)) {
    return (
      <VStack gap={4}>
        <Skeleton height={36} width="66%" />
        <Skeleton height={128} />
        <Skeleton height={128} />
      </VStack>
    );
  }

  if (!visibleGoal) {
    return (
      <Card>
        <VStack gap={2}>
          <Text weight="semibold">Goal not found</Text>
          <Text type="supporting">
            {student.demoMode
              ? "No goal with this id in this browser."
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

  const shownGoal: Node | null = student.demoMode
    ? (student.demoNodesById.get(goalId) ?? null)
    : goal;
  const path = topoPath(student.graph, goalId);
  const rollup = progressRollup(student.graph, goalId, student.doneIds);
  const ready = readyNodes(student.graph, goalId, student.doneIds);
  const nextUp = ready[0];
  const goalClosure = closureIds(student.graph, goalId);
  const pageLink = pageLinkResolver({
    visible: (id) => {
      const n = student.graph.nodesById.get(id);
      return Boolean(n && (n.published || n.creator_id === student.userId));
    },
    goalId,
    onGoalPath: (id) => goalClosure.has(id),
    done: (id) => student.doneIds.has(id),
  });

  return (
    <VStack gap={6}>
      <Breadcrumbs>
        <BreadcrumbItem href="/">Goals</BreadcrumbItem>
        <BreadcrumbItem>{visibleGoal.title}</BreadcrumbItem>
      </Breadcrumbs>

      <header className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <Heading level={1}>{visibleGoal.title}</Heading>
          {!visibleGoal.published && <Badge label="Draft" variant="neutral" />}
          {rollup.total > 0 && rollup.done === rollup.total && (
            <Badge label="Done" variant="success" />
          )}
        </div>
        {visibleGoal.summary && (
          <div>
            <Text>{visibleGoal.summary}</Text>
          </div>
        )}
        <div>
          <Text type="supporting">
            {rollup.total} {rollup.total === 1 ? "step" : "steps"} in this
            path · {rollup.done} done ({rollup.percent}%)
            {!student.signedIn && " · sign in to track progress"}
          </Text>
        </div>
        {nextUp && (
          <div>
            <Button
              label={`Start with: ${nextUp.title}`}
              href={nodeHref(nextUp.id, goalId)}
            />
          </div>
        )}
      </header>

      {contentError ? (
        <Card>
          <Text type="supporting">{contentError}</Text>
        </Card>
      ) : shownGoal && shownGoal.content.blocks.length > 0 ? (
        <LessonRenderer content={shownGoal.content} pageLink={pageLink} />
      ) : null}

      <VStack gap={3}>
        <Heading level={2}>Learning path</Heading>
        <Text type="supporting">
          Learn backwards from the goal: prerequisites first, in a
          suggested order. Nothing is locked — open any step whenever.
        </Text>
        <Card className="overflow-hidden">
          <NodePathList
            path={path}
            graph={student.graph}
            doneIds={student.doneIds}
            goalId={goalId}
          />
        </Card>
      </VStack>
    </VStack>
  );
}
