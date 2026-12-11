"use client";

// Flat Studio shell: a node list sidebar on the left, the page on the
// right. No cards. Goals first, then plain nodes; drafts are labelled
// inline. The layout preserves this component (and therefore the
// StudioProvider state) across navigation between Studio pages, which
// is what makes standalone node pages work in demo mode.
// See lib/studio-store.tsx for the demo browser store.
//
// Hydration: the sidebar reads the browser-local demo store, which the
// server can never know. The store's own `hydrated` flag must NOT gate
// this render — the provider sits above the layout's Suspense boundary,
// so its mount effect flips that flag before this streamed boundary
// hydrates, and the server/client trees diverge (hydration error).
// Instead this component gates on its OWN mounted flag: its effect runs
// only after this boundary hydrates, so the first client render matches
// the server (loading text) and the store content appears in a normal
// post-hydration update.

import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { useStudio } from "@/lib/studio-store";
import { checklistDoneCount, CHECKLIST_TOTAL, computeChecklistSteps } from "@/lib/checklist";
import { Button } from "@astryxdesign/core/Button";
import { Heading } from "@astryxdesign/core/Heading";
import { Link } from "@astryxdesign/core/Link";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";

export default function StudioShell({ children }: { children: React.ReactNode }) {
  const studio = useStudio();
  const pathname = usePathname();
  const router = useRouter();
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const [becomingCreator, setBecomingCreator] = useState(false);
  const [creatorError, setCreatorError] = useState("");

  const goals = studio.ownNodes.filter((n) => n.is_goal);
  const plainNodes = studio.ownNodes.filter((n) => !n.is_goal);
  const draftCount = studio.ownNodes.filter((n) => !n.published).length;

  // Compact get-started progress, shown on node pages too — the full
  // checklist only exists on /studio, and it vanished once the
  // teacher went deeper. Same count as the checklist itself.
  const inNodePage = pathname.startsWith("/studio/nodes");
  const checklistSteps = computeChecklistSteps(studio.ownNodes, studio.previewDone);
  const checklistDone = checklistDoneCount(checklistSteps);
  const canCreate = studio.demoMode || Boolean(studio.userId && studio.isCreator);

  const onCreate = async (isGoal: boolean) => {
    const node = await studio.createNode(isGoal);
    router.push(`/studio/nodes/${node.id}`);
  };

  const onBecomeCreator = async () => {
    setBecomingCreator(true);
    setCreatorError("");
    try {
      await studio.becomeCreator();
    } catch (e) {
      setCreatorError(e instanceof Error ? e.message : "Could not enable creator mode.");
    } finally {
      setBecomingCreator(false);
    }
  };

  const nodeLink = (id: string, title: string, published: boolean) => {
    const href = `/studio/nodes/${id}`;
    return (
      <Link
        key={id}
        href={href}
        className={`block truncate rounded px-1 py-1 text-sm hover:text-accent ${
          pathname === href ? "bg-accent-muted font-medium text-accent" : "text-primary"
        }`}
      >
        {title}
        {!published && <span className="text-secondary"> · draft</span>}
      </Link>
    );
  };

  return (
    <div className="flex flex-col gap-8 lg:flex-row lg:items-start">
      <aside className="w-full shrink-0 rounded-lg border border-border bg-surface p-4 sm:p-5 lg:sticky lg:top-20 lg:w-72">
        <VStack gap={2}>
          <div className="flex items-center gap-2">
            <Heading level={1}>Studio</Heading>
          </div>
          {mounted && studio.demoMode && (
            <Link href="/studio">
              Offline drafts: {draftCount}
            </Link>
          )}
          {mounted && inNodePage && canCreate && (
            <Text type="supporting">
              <Link href="/studio">
                Get started: {checklistDone} of {CHECKLIST_TOTAL} done
              </Link>
            </Text>
          )}
          {mounted && canCreate && (
            <div className="flex flex-wrap gap-2">
              <Button label="+ Goal" variant="primary" size="sm" onClick={() => void onCreate(true)} />
              <Button label="+ Node" variant="secondary" size="sm" onClick={() => void onCreate(false)} />
            </div>
          )}
        </VStack>

        {!mounted ? (
          <Text type="supporting">Loading Studio…</Text>
        ) : !studio.demoMode && !studio.userId ? (
          <Text type="supporting">
            <Link href="/auth">Sign in</Link> to use the Studio.
          </Text>
        ) : !studio.demoMode && !studio.isCreator ? (
          <VStack gap={2}>
            <Text type="supporting">
              Creator mode is open: turn it on to build goals and nodes.
            </Text>
            <Button
              label={becomingCreator ? "Turning on…" : "Become a creator"}
              variant="primary"
              size="sm"
              isDisabled={becomingCreator}
              onClick={() => void onBecomeCreator()}
            />
            {creatorError && <p className="text-sm text-error">{creatorError}</p>}
          </VStack>
        ) : (
          <nav aria-label="Your nodes" className="mt-4 space-y-3">
            <div>
              <Text weight="semibold">Goals</Text>
              {goals.length === 0 ? (
                <Text type="supporting">No goals yet.</Text>
              ) : (
                goals.map((n) => nodeLink(n.id, n.title, n.published))
              )}
            </div>
            <div>
              <Text weight="semibold">Nodes</Text>
              {plainNodes.length === 0 ? (
                <Text type="supporting">No nodes yet.</Text>
              ) : (
                plainNodes.map((n) => nodeLink(n.id, n.title, n.published))
              )}
            </div>
          </nav>
        )}
      </aside>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}
