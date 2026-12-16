"use client";

// Home: "Recursive learning, for people" and how it works (learn
// backwards from a goal, recursively), then the published goals. A goal is a node with is_goal=true; its card
// shows the size of its prerequisite path and, when signed in (or in
// demo mode), how much of that path is done. Signed-out browsing of
// published goals works — RLS serves them to anon and there is no
// sign-in wall for reading; sign-in only gates progress tracking.
//
// Demo mode reads the SAME store the Studio uses (nodes shape, owned
// by workstream C — see lib/demo-nodes.ts), so a demo goal a teacher
// creates and publishes shows up here. Only published demo goals are
// listed; a draft goal is still previewable at its own URL.

import { ArrowRight, CornerLeftDown, Repeat, Target } from "lucide-react";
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

// How Curi works: learn backwards from a goal, recursively.
const STEPS = [
  {
    icon: Target,
    title: "Pick a goal",
    body: "Choose what you want to be able to do. You start there and work backwards.",
  },
  {
    icon: CornerLeftDown,
    title: "Go back to what it builds on",
    body: "The goal lists what it builds on. Hit something you don't know yet? Open it: it has building blocks of its own. Go down until the ground feels solid.",
  },
  {
    icon: Repeat,
    title: "Climb back up",
    body: "Read, watch, check yourself, mark it done. Each page you finish counts in every goal that uses it, so nothing is learned twice.",
  },
];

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
      <header className="flex flex-col gap-8 pb-6 pt-2">
        <div className="flex flex-col gap-3">
          <h1 className="max-w-2xl text-3xl font-extrabold tracking-tight text-primary sm:text-5xl">
            Recursive learning, for people.
          </h1>
          <p className="max-w-2xl text-base leading-7 text-secondary sm:text-lg sm:leading-8">
            Start from what you want to be able to do, and learn backwards. Every goal is built on short pages, and every
            page is built on others. Go down as far as you need, then climb back up.
          </p>
        </div>
        <ol className="grid gap-3 sm:grid-cols-3" aria-label="How Curi works">
          {STEPS.map((step, i) => (
            <li key={step.title} className="flex flex-col gap-2 rounded-2xl border border-border bg-surface p-5">
              <span className="flex items-center gap-2">
                <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-accent-muted text-accent">
                  <step.icon className="h-4 w-4" aria-hidden />
                </span>
                <span className="text-xs font-bold uppercase tracking-wider text-secondary">Step {i + 1}</span>
              </span>
              <span className="font-bold text-primary">{step.title}</span>
              <span className="text-sm leading-6 text-secondary">{step.body}</span>
            </li>
          ))}
        </ol>
      </header>

      <Heading level={2}>Goals</Heading>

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
