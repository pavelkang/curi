"use client";

// Home: published goals. A goal is a node with is_goal=true; its card
// shows the size of its prerequisite path and, when signed in (or in
// demo mode), how much of that path is done. Signed-out browsing of
// published goals works — RLS serves them to anon and there is no
// sign-in wall for reading; sign-in only gates progress tracking.
//
// Demo mode reads the SAME store the Studio uses (nodes shape, owned
// by workstream C — see lib/demo-nodes.ts), so a demo goal a teacher
// creates and publishes shows up here. Only published demo goals are
// listed; a draft goal is still previewable at its own URL.

import { ArrowRight } from "lucide-react";
import NextLink from "next/link";
import { useNodeGraph } from "@/lib/use-node-graph";
import { buildGraph, progressRollup } from "@/lib/graph";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Heading } from "@astryxdesign/core/Heading";
import { IconButton } from "@astryxdesign/core/IconButton";
import { Link } from "@astryxdesign/core/Link";
import { Skeleton } from "@astryxdesign/core/Skeleton";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";
import { HStack } from "@astryxdesign/core/HStack";

export default function Home() {
  const student = useNodeGraph();
  const goals = student.publishedGoals;

  // Path counts/rollups on the home page use the published subgraph
  // only: a creator's own unpublished prerequisites are not part of
  // what a learner sees, so they must not inflate the counts.
  const publishedGraph = buildGraph(
    student.nodes.filter((n) => n.published),
    student.edges,
  );

  return (
    <VStack gap={4}>
      <VStack gap={2}>
        <Heading level={1}>Goals</Heading>
        <Text type="supporting">
          Start from what you want to be able to do, then learn backwards
          through the prerequisites.
        </Text>
      </VStack>

      {student.loading ? (
        <div className="grid gap-5 sm:grid-cols-2">
          <Skeleton height={256} />
          <Skeleton height={256} />
        </div>
      ) : student.error ? (
        <Card>
          <VStack gap={2}>
            <Text weight="semibold">Could not load goals</Text>
            <Text type="supporting">{student.error}</Text>
          </VStack>
        </Card>
      ) : goals.length === 0 ? (
        <Card>
          <VStack gap={2}>
            <Text>No published goals yet.</Text>
            <div>
              <Button label="Go to Studio" variant="secondary" href="/studio" />
            </div>
          </VStack>
        </Card>
      ) : (
        <div className="grid gap-5 sm:grid-cols-2">
          {goals.map((goal) => {
            const rollup = progressRollup(
              publishedGraph,
              goal.id,
              student.doneIds,
            );
            const prereqCount = Math.max(rollup.total - 1, 0);
            return (
              <Card key={goal.id}>
                <VStack gap={2}>
                  <Heading level={3}>
                    <Link href={`/goals/${goal.id}`}>{goal.title}</Link>
                  </Heading>
                  {goal.summary && (
                    <Text type="supporting">{goal.summary}</Text>
                  )}
                  <HStack gap={3} vAlign="center">
                    <Text type="supporting">
                      {prereqCount}{" "}
                      {prereqCount === 1 ? "prerequisite" : "prerequisites"} ·{" "}
                      {rollup.total} {rollup.total === 1 ? "step" : "steps"}
                      {student.signedIn &&
                        ` · ${rollup.done} done (${rollup.percent}%)`}
                    </Text>
                    <IconButton
                      label="Open"
                      variant="ghost"
                      size="sm"
                      href={`/goals/${goal.id}`}
                      as={NextLink}
                      icon={<ArrowRight className="h-4 w-4" aria-hidden />}
                    />
                  </HStack>
                </VStack>
              </Card>
            );
          })}
        </div>
      )}

      {!student.loading && !student.signedIn && goals.length > 0 && (
        <Text type="supporting">
          Browsing is open to everyone. <Link href="/auth">Sign in</Link>{" "}
          to track your progress.
        </Text>
      )}
    </VStack>
  );
}
