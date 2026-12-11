"use client";

// Studio landing: deliberately plain. Your goals and nodes as a flat
// list (goals first), the get-started checklist, and the offline
// drafts queue. Creating happens here and in the sidebar; editing
// happens on each node's own page.

import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Button } from "@astryxdesign/core/Button";
import { Heading } from "@astryxdesign/core/Heading";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";
import { Link } from "@astryxdesign/core/Link";
import { useStudio } from "@/lib/studio-store";
import OfflineDraftsQueue from "@/components/OfflineDraftsQueue";

// Checklist reads localStorage in its initializer, so it loads
// client-only (ssr:false) rather than risking a hydration mismatch.
const TeacherChecklist = dynamic(() => import("@/components/TeacherChecklist"), { ssr: false });

export default function StudioHomePage() {
  const studio = useStudio();
  const router = useRouter();
  // Local mounted flag, not the store's `hydrated` — see StudioShell:
  // the provider's mount effect flips the store flag before this
  // streamed boundary hydrates, which mismatches hydration.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const [becomingCreator, setBecomingCreator] = useState(false);
  const [creatorError, setCreatorError] = useState("");

  if (!mounted) return <Text type="supporting">Loading Studio…</Text>;
  if (!studio.demoMode && !studio.userId) {
    return (
      <VStack gap={2}>
        <Heading level={2}>Studio</Heading>
        <Text>
          <Link href="/auth">Sign in</Link> to use the Studio.
        </Text>
      </VStack>
    );
  }
  if (!studio.demoMode && !studio.isCreator) {
    return (
      <VStack gap={3}>
        <Heading level={2}>Studio</Heading>
        <Text>
          Creator mode is open: turn it on to build goals and nodes.
          A goal is what a learner wants to be able to do; its
          prerequisites are the nodes they learn first.
        </Text>
        <div>
          <Button
            label={becomingCreator ? "Turning on…" : "Become a creator"}
            variant="primary"
            isDisabled={becomingCreator}
            onClick={() => {
              setBecomingCreator(true);
              setCreatorError("");
              studio
                .becomeCreator()
                .catch((e) =>
                  setCreatorError(e instanceof Error ? e.message : "Could not enable creator mode."),
                )
                .finally(() => setBecomingCreator(false));
            }}
          />
        </div>
        {creatorError && <p className="text-sm text-error">{creatorError}</p>}
      </VStack>
    );
  }

  const goals = studio.ownNodes.filter((n) => n.is_goal);
  const plainNodes = studio.ownNodes.filter((n) => !n.is_goal);
  const prereqCount = (id: string) => studio.edges.filter((e) => e.node_id === id).length;

  const onCreate = async (isGoal: boolean) => {
    const node = await studio.createNode(isGoal);
    router.push(`/studio/nodes/${node.id}`);
  };

  const nodeRow = (id: string, title: string, published: boolean, summary: string | null) => (
    <li key={id} className="border-t border-border pt-2">
      <Link href={`/studio/nodes/${id}`}>{title}</Link>
      <div className="text-sm text-secondary">
        {published ? "published" : "draft"} · {prereqCount(id)} prerequisite
        {prereqCount(id) === 1 ? "" : "s"}
        {summary ? ` · ${summary}` : ""}
      </div>
    </li>
  );

  return (
    <VStack gap={4}>
      <Heading level={2}>Studio</Heading>
      {studio.error && <Text>{studio.error}</Text>}
      <TeacherChecklist />
      <VStack gap={3}>
        <div className="flex items-center justify-between gap-3">
          <Heading level={3}>Your goals</Heading>
          <Button label="+ Goal" size="sm" onClick={() => void onCreate(true)} />
        </div>
        {goals.length === 0 ? (
          <Text type="supporting">No goals yet. A goal is what a learner wants to be able to do.</Text>
        ) : (
          <ul className="space-y-2">
            {goals.map((n) => nodeRow(n.id, n.title, n.published, n.summary))}
          </ul>
        )}
        <div className="flex items-center justify-between gap-3">
          <Heading level={3}>Your nodes</Heading>
          <Button label="+ Node" variant="secondary" size="sm" onClick={() => void onCreate(false)} />
        </div>
        {plainNodes.length === 0 ? (
          <Text type="supporting">No nodes yet. Nodes are the steps a learner works through.</Text>
        ) : (
          <ul className="space-y-2">
            {plainNodes.map((n) => nodeRow(n.id, n.title, n.published, n.summary))}
          </ul>
        )}
      </VStack>
      <OfflineDraftsQueue />
    </VStack>
  );
}
