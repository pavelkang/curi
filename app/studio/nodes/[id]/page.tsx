"use client";

// Studio node page: settings + prerequisites + content editor for one
// node (goal or not — they are the same row shape). Replaces the old
// course overview and lesson editor routes.
//
// Publish is per-node (D3): publishing a node whose prerequisites
// are still drafts would leave learners staring at invisible steps,
// so Publish lists the unpublished closure and offers to publish it
// all in one confirm. Unpublish is per-node only.

import { useParams, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { useStudio } from "@/lib/studio-store";
import { dependentsOf, prereqsOf } from "@/lib/graph";
import NodeContentEditor from "@/components/NodeContentEditor";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Heading } from "@astryxdesign/core/Heading";
import { Link as AstryxLink } from "@astryxdesign/core/Link";
import { Selector } from "@astryxdesign/core/Selector";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";

export default function StudioNodePage() {
  const params = useParams();
  const nodeId = String(params.id);
  const router = useRouter();
  const studio = useStudio();
  const node = studio.nodeById(nodeId);
  const [summary, setSummary] = useState("");
  const [syncedFor, setSyncedFor] = useState("");
  const [saved, setSaved] = useState("");
  const [prereqPick, setPrereqPick] = useState("");
  const [prereqError, setPrereqError] = useState("");
  const [actionError, setActionError] = useState("");
  // Local mounted flag, not the store's `hydrated` — see StudioShell.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  useEffect(() => {
    if (!studio.demoMode) void studio.ensureNodeLoaded(nodeId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nodeId]);

  useEffect(() => {
    if (node && syncedFor !== node.id) {
      setSummary(node.summary ?? "");
      setSyncedFor(node.id);
    }
  }, [node, syncedFor]);

  if (!mounted) return <Text type="supporting">Loading…</Text>;
  if (!studio.demoMode && !studio.userId) return <Text>Please sign in to use the Studio.</Text>;
  if (!node) {
    return (
      <Text>
        {studio.hydrated ? "Node not found." : "Loading…"}
      </Text>
    );
  }

  const isOwn = studio.demoMode || node.creator_id === studio.userId;
  const prereqs = prereqsOf(studio.graph, nodeId);
  const dependents = dependentsOf(studio.graph, nodeId);
  const prereqIds = new Set(prereqs.map((n) => n.id));
  // Picker candidates: every visible node except itself and the
  // prerequisites it already has. Others' published nodes are valid
  // prerequisites (RLS allows building on them); own drafts too.
  const candidates = studio.visibleNodes
    .filter((n) => n.id !== nodeId && !prereqIds.has(n.id))
    .sort((a, b) => a.title.localeCompare(b.title));
  const summaryDirty = syncedFor === node.id && summary !== (node.summary ?? "");
  const previewHref = node.is_goal ? `/goals/${node.id}` : `/nodes/${node.id}`;

  const saveSummary = async () => {
    setActionError("");
    try {
      await studio.updateNodeSettings(nodeId, {
        summary: summary.trim() ? summary.trim().slice(0, 500) : null,
      });
      setSaved("Saved.");
    } catch (e) {
      setActionError(e instanceof Error ? e.message : "Could not save summary.");
    }
  };

  const toggleGoal = async () => {
    setActionError("");
    try {
      await studio.updateNodeSettings(nodeId, { is_goal: !node.is_goal });
    } catch (e) {
      setActionError(e instanceof Error ? e.message : "Could not update node.");
    }
  };

  const publish = async () => {
    setActionError("");
    // Everything unpublished in the closure (including this node)
    // that the creator owns. If it is more than just this node, the
    // confirm lists exactly what will go public (D3).
    const closure = studio.unpublishedClosure(nodeId);
    try {
      if (closure.length > 1) {
        const list = closure.map((n) => `• ${n.title}`).join("\n");
        const ok = window.confirm(
          `Publishing "${node.title}" alone would hide its unpublished prerequisites from learners.\n\nPublish all ${closure.length} of these?\n${list}`,
        );
        if (!ok) return;
        await studio.publishClosure(nodeId);
      } else {
        if (node.content.blocks.length === 0) {
          const ok = window.confirm("This node has no content blocks yet. Publish it anyway?");
          if (!ok) return;
        }
        await studio.setNodePublished(nodeId, true);
      }
      setSaved("Published.");
    } catch (e) {
      setActionError(e instanceof Error ? e.message : "Could not publish.");
    }
  };

  const unpublish = async () => {
    setActionError("");
    try {
      await studio.setNodePublished(nodeId, false);
      setSaved("Unpublished.");
    } catch (e) {
      setActionError(e instanceof Error ? e.message : "Could not unpublish.");
    }
  };

  const addPrereq = async () => {
    if (!prereqPick) return;
    setPrereqError("");
    try {
      await studio.addPrereq(nodeId, prereqPick);
      setPrereqPick("");
    } catch (e) {
      // Cycle pre-check message, or the DB loop/duplicate error
      // verbatim — either way, show it as-is.
      setPrereqError(e instanceof Error ? e.message : "Could not add prerequisite.");
    }
  };

  const removePrereq = async (prereqId: string) => {
    setPrereqError("");
    try {
      await studio.removePrereq(nodeId, prereqId);
    } catch (e) {
      setPrereqError(e instanceof Error ? e.message : "Could not remove prerequisite.");
    }
  };

  const deleteThisNode = async () => {
    const ok = window.confirm(
      `Delete "${node.title}"? Its prerequisite links and learner progress on it are deleted too. This cannot be undone.`,
    );
    if (!ok) return;
    setActionError("");
    try {
      await studio.deleteNode(nodeId);
      router.push("/studio");
    } catch (e) {
      setActionError(e instanceof Error ? e.message : "Could not delete node.");
    }
  };

  if (!isOwn) {
    return (
      <VStack gap={3}>
        <Heading level={2}>{node.title}</Heading>
        <Text>This node belongs to another creator, so it cannot be edited here. You can still use it as a prerequisite of your own nodes.</Text>
        <AstryxLink href={previewHref} target="_blank">
          Preview as learner (new tab) ↗
        </AstryxLink>
      </VStack>
    );
  }

  return (
    <VStack gap={6}>
      <VStack gap={3}>
        <div className="flex flex-wrap items-center gap-3">
          <Text weight="semibold">{node.is_goal ? "Goal" : "Node"}</Text>
          <Text type="supporting">{node.published ? "published" : "draft"}</Text>
          <Button
            label={node.is_goal ? "Remove goal flag" : "Mark as goal"}
            variant="secondary"
            size="sm"
            onClick={() => void toggleGoal()}
          />
          {node.published ? (
            <Button label="Unpublish" variant="secondary" onClick={() => void unpublish()} />
          ) : (
            <Button label="Publish" onClick={() => void publish()} />
          )}
          <AstryxLink
            href={previewHref}
            target="_blank"
            onClick={() => studio.setPreviewDone(true)}
          >
            Preview as learner (new tab) ↗
          </AstryxLink>
          {summaryDirty ? (
            <Text weight="semibold">Unsaved changes</Text>
          ) : (
            saved && <Text type="supporting">{saved}</Text>
          )}
        </div>
        <Textarea
          label="Summary (shown on goal cards, up to 500 characters)"
          rows={3}
          value={summary}
          onChange={(e) => { setSummary(e.target.value); setSaved(""); }}
        />
        <div>
          <Button label="Save summary" variant="secondary" onClick={() => void saveSummary()} />
        </div>
        {actionError && <p className="text-sm text-error">{actionError}</p>}
      </VStack>

      <hr className="border-border" />

      <VStack gap={3}>
        <Heading level={3}>Prerequisites — learn these first</Heading>
        {prereqs.length === 0 ? (
          <Text type="supporting">No prerequisites yet. Add the nodes a learner should do before this one.</Text>
        ) : (
          <ul className="space-y-1">
            {prereqs.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center gap-2">
                <AstryxLink href={`/studio/nodes/${p.id}`}>{p.title}</AstryxLink>
                <Text type="supporting">
                  {p.is_goal ? "goal · " : ""}{p.published ? "published" : "draft"}
                  {p.creator_id !== studio.userId && !studio.demoMode ? " · another creator" : ""}
                </Text>
                <AstryxLink
                  href={node.is_goal ? `/nodes/${p.id}?goal=${node.id}` : `/nodes/${p.id}`}
                  target="_blank"
                  onClick={() => studio.setPreviewDone(true)}
                >
                  Preview ↗
                </AstryxLink>
                <Button
                  label="Remove"
                  variant="ghost"
                  size="sm"
                  onClick={() => void removePrereq(p.id)}
                />
              </li>
            ))}
          </ul>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <Selector
            label="Add prerequisite"
            isLabelHidden
            value={prereqPick}
            onChange={setPrereqPick}
            options={[
              { value: "", label: "Add prerequisite…" },
              ...candidates.map((n) => ({
                value: n.id,
                label: `${n.title}${n.is_goal ? " (goal)" : ""}${n.published ? "" : " (draft)"}`,
              })),
            ]}
            width={320}
          />
          <Button
            label="Add"
            variant="secondary"
            disabled={!prereqPick}
            onClick={() => void addPrereq()}
          />
        </div>
        {candidates.length === 0 && (
          <Text type="supporting">No other nodes to add yet — create one from the sidebar.</Text>
        )}
        {prereqError && <p className="text-sm text-error">{prereqError}</p>}
        {dependents.length > 0 && (
          <Text type="supporting">
            Unlocks:{" "}
            {dependents.map((d, i) => (
              <span key={d.id}>
                {i > 0 && ", "}
                <AstryxLink href={`/studio/nodes/${d.id}`}>{d.title}</AstryxLink>
              </span>
            ))}
          </Text>
        )}
      </VStack>

      <hr className="border-border" />

      <NodeContentEditor node={node} />

      <hr className="border-border" />

      <div>
        <Button label="Delete node" variant="destructive" size="sm" onClick={() => void deleteThisNode()} />
      </div>
      {studio.error && <p className="text-sm text-error">{studio.error}</p>}
    </VStack>
  );
}
