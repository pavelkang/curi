"use client";

// Studio node editor. Every page is a node, and a goal is just a node
// with `is_goal` set, so both share this one view: title, summary and
// content blocks edited in place, under a compact icon toolbar:
// visibility, goal flag and save state on the left; Preview, Add
// prerequisite (a search popover, right in the toolbar), Prerequisites
// (manage + what it unlocks) and a "More" menu (publish, goal, delete)
// on the right.
//
// Saving: explicit (the Save button, or ⌘/Ctrl+S) plus autosave once
// typing has paused for AUTOSAVE_MS, when the title or summary loses
// focus, when the tab is hidden, and when leaving the page. Saves
// run one at a time, and a save never writes back into the fields, so
// typing during a save is never lost. Leaving with unsaved changes
// warns first (beforeunload).
//
// Publish is per-node (D3): publishing a node whose prerequisites are
// still drafts would leave learners staring at invisible steps, so
// Publish lists the unpublished closure and offers to publish it all
// in one confirm. Unpublish is per-node only.

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { AlertTriangle, CloudCheck, Ellipsis, Eye, GitBranchPlus, Globe, Lock, Network, Save, Send, Target, Trash2, X } from "lucide-react";
import { Dialog, DialogHeader } from "@astryxdesign/core/Dialog";
import { DropdownMenu } from "@astryxdesign/core/DropdownMenu";
import { IconButton } from "@astryxdesign/core/IconButton";
import { Text } from "@astryxdesign/core/Text";
import { Button } from "@/components/ui/button";
import BlockEditor, { AddBlockPanel, newBlock, type BlockKind } from "@/components/studio/BlockEditor";
import { DependencyPicker } from "@/components/studio/DependencyPicker";
import { InlineText, InlineTitle } from "@/components/studio/Inline";
import type { Node, NodeContent, NodeListItem } from "@/lib/content";
import { dependentsOf, prereqsOf } from "@/lib/graph";
import { useStudio } from "@/lib/studio-store";

export default function StudioNodePage() {
  const params = useParams();
  const nodeId = String(params.id);
  const studio = useStudio();
  const node = studio.nodeById(nodeId);
  // Local mounted flag, not the store's `hydrated` — see StudioShell.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  useEffect(() => {
    if (!studio.demoMode) void studio.ensureNodeLoaded(nodeId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nodeId]);

  if (!mounted) return <Text type="supporting">Loading…</Text>;
  if (!studio.demoMode && !studio.userId) return <Text>Please sign in to use the Studio.</Text>;
  if (!node) return <Text>{studio.hydrated ? "Page not found." : "Loading…"}</Text>;

  const isOwn = studio.demoMode || node.creator_id === studio.userId;
  if (!isOwn) {
    return (
      <Text>
        This page belongs to another creator, so you can use it as a prerequisite but not edit it.{" "}
        <Link href={node.is_goal ? `/goals/${node.id}` : `/nodes/${node.id}`} className="font-semibold text-accent hover:underline" target="_blank">
          Open it ↗
        </Link>
      </Text>
    );
  }
  // Keyed by node: switching nodes starts a fresh editor with that
  // node's saved title, summary and content.
  return <NodeEditor key={node.id} node={node} />;
}

const AUTOSAVE_MS = 5000;

const snapshotOf = (title: string, summary: string, content: NodeContent) =>
  JSON.stringify({ title, summary: summary.trim() || null, content });

// Closes a popover on outside click or Escape.
function useDismiss(open: boolean, ref: React.RefObject<HTMLElement | null>, close: () => void) {
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as globalThis.Node)) close();
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") close(); };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, ref, close]);
}

// Toolbar popover: search for a page to build on, or name a new one.
function AddPrerequisite({ nodeId }: { nodeId: string }) {
  const [open, setOpen] = useState(false);
  const [added, setAdded] = useState("");
  const wrapRef = useRef<HTMLSpanElement>(null);
  const close = useCallback(() => setOpen(false), []);
  useDismiss(open, wrapRef, close);

  useEffect(() => {
    if (!added) return;
    const t = window.setTimeout(() => setAdded(""), 2500);
    return () => window.clearTimeout(t);
  }, [added]);

  return (
    <span ref={wrapRef} className="relative">
      <IconButton
        label="Add prerequisite"
        tooltip={added ? `Added “${added}”` : "Add prerequisite"}
        variant="ghost"
        size="sm"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        icon={<GitBranchPlus className={added ? "h-4 w-4 text-success" : "h-4 w-4"} aria-hidden />}
      />
      {open && (
        <div
          role="dialog"
          aria-label="Add prerequisite"
          className="absolute right-0 top-full z-20 mt-2 flex w-[min(22rem,calc(100vw-2rem))] flex-col gap-2 rounded-2xl border border-border bg-surface p-3 shadow-[0_16px_40px_-16px_rgba(16,24,40,0.35)]"
        >
          <span className="text-xs font-bold uppercase tracking-wider text-secondary">Learn first</span>
          <DependencyPicker nodeId={nodeId} autoFocus onAdded={(n) => { setAdded(n.title); setOpen(false); }} />
        </div>
      )}
    </span>
  );
}

function PrerequisitesDialog({
  node, isOpen, onOpenChange,
}: { node: Node; isOpen: boolean; onOpenChange: (open: boolean) => void }) {
  const studio = useStudio();
  const [message, setMessage] = useState("");
  const prereqs = prereqsOf(studio.graph, node.id);
  const dependents = dependentsOf(studio.graph, node.id);
  const mine = (n: NodeListItem) => studio.demoMode || n.creator_id === studio.userId;
  const hrefFor = (n: NodeListItem) => (mine(n) ? `/studio/nodes/${n.id}` : `/nodes/${n.id}`);
  const close = () => onOpenChange(false);

  const remove = async (n: NodeListItem) => {
    setMessage("");
    try {
      await studio.removePrereq(node.id, n.id);
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Could not remove prerequisite.");
    }
  };

  return (
    <Dialog isOpen={isOpen} onOpenChange={onOpenChange} width={560} maxHeight="85dvh">
      <div className="flex flex-col gap-5">
        <DialogHeader
          title="Prerequisites"
          subtitle="What a learner should know first. A suggested path, never a lock."
          onOpenChange={onOpenChange}
        />
        <section className="flex flex-col gap-3">
          <h3 className="text-xs font-bold uppercase tracking-wider text-secondary">{node.is_goal ? "This goal builds on" : "Builds on"}</h3>
          {prereqs.length === 0 ? (
            <p className="text-sm text-secondary">Nothing yet. Add what a learner should know first.</p>
          ) : (
            <ul className="-mx-2 flex flex-col">
              {prereqs.map((p) => (
                <li key={p.id} className="flex items-center gap-1 rounded-lg py-0.5 pl-2 pr-0.5 hover:bg-overlay-hover">
                  <Link href={hrefFor(p)} onClick={close} className="flex min-w-0 flex-1 flex-col px-1 py-1">
                    <span className="flex items-center gap-1.5 truncate text-sm font-semibold text-primary hover:text-accent">
                      {p.is_goal && <Target className="h-3.5 w-3.5 shrink-0 text-secondary" aria-label="Goal" />}
                      <span className="truncate">{p.title}</span>
                    </span>
                    <span className="text-xs text-secondary">
                      {mine(p) ? (p.published ? "Published" : "Draft") : "By another creator"}
                    </span>
                  </Link>
                  <IconButton label={`Remove ${p.title}`} variant="ghost" size="sm" onClick={() => void remove(p)} icon={<X className="h-3.5 w-3.5" aria-hidden />} />
                </li>
              ))}
            </ul>
          )}
          {message && <p className="rounded-xl bg-error-muted px-3 py-2 text-sm text-on-error-muted">{message}</p>}
          <DependencyPicker nodeId={node.id} />
        </section>
        {dependents.length > 0 && (
          <section className="flex flex-col gap-2 border-t border-border pt-4">
            <h3 className="text-xs font-bold uppercase tracking-wider text-secondary">Unlocks</h3>
            <ul className="flex flex-wrap gap-1.5">
              {dependents.map((d) => (
                <li key={d.id}>
                  <Link
                    href={hrefFor(d)}
                    onClick={close}
                    className="inline-block rounded-full border border-border px-2.5 py-1 text-xs font-semibold text-primary hover:border-accent hover:text-accent"
                  >
                    {d.title}
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        )}
        <div className="flex justify-end border-t border-border pt-4">
          <Button label="Done" onClick={close} />
        </div>
      </div>
    </Dialog>
  );
}

function NodeEditor({ node }: { node: Node }) {
  const studio = useStudio();
  const router = useRouter();
  const nodeId = node.id;
  const untitled = node.is_goal ? "Untitled goal" : "Untitled node";
  const [title, setTitle] = useState(node.title);
  const [summary, setSummary] = useState(node.summary ?? "");
  const [content, setContent] = useState<NodeContent>(node.content);
  const [saved, setSaved] = useState(() => snapshotOf(node.title, node.summary ?? "", node.content));
  const [status, setStatus] = useState("");
  const [actionError, setActionError] = useState("");
  const [depsOpen, setDepsOpen] = useState(false);
  const deletingRef = useRef(false);

  const editKey = snapshotOf(title, summary, content);
  const dirty = editKey !== saved;
  const saving = status === "Saving…";

  useEffect(() => {
    if (!dirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [dirty]);

  // Latest edit + last saved snapshot, for blur/autosave handlers that
  // run after the state they closed over went stale.
  const latestRef = useRef({ title, summary, content, saved });
  useLayoutEffect(() => {
    latestRef.current = { title, summary, content, saved };
  });

  const { saveNodeContent, updateNodeSettings } = studio;
  // The save in flight, so saves queue instead of racing each other.
  const inFlightRef = useRef<Promise<void>>(Promise.resolve());
  const fallbackTitleRef = useRef(node.title || untitled);
  const savedSummaryRef = useRef(node.summary ?? null);

  const saveNow = useCallback(async () => {
    if (deletingRef.current) return;
    const { title: t, summary: s, content: c, saved: last } = latestRef.current;
    // An emptied title saves as the previous one; the field keeps what
    // the creator typed (empty) until they leave it.
    const savedTitle = t.trim() || fallbackTitleRef.current;
    const snapshot = snapshotOf(t, s, c);
    if (snapshot === last) return;
    setStatus("Saving…");
    try {
      await saveNodeContent(nodeId, savedTitle, c);
      const nextSummary = s.trim() ? s.trim().slice(0, 500) : null;
      if (nextSummary !== savedSummaryRef.current) {
        await updateNodeSettings(nodeId, { summary: nextSummary });
        savedSummaryRef.current = nextSummary;
      }
      fallbackTitleRef.current = savedTitle;
      latestRef.current.saved = snapshot;
      setSaved(snapshot);
      setStatus("Saved");
    } catch {
      setStatus("Not saved");
    }
  }, [nodeId, saveNodeContent, updateNodeSettings]);

  const commit = useCallback(() => {
    inFlightRef.current = inFlightRef.current.then(saveNow);
    return inFlightRef.current;
  }, [saveNow]);

  // Autosave once typing pauses (each change restarts the wait).
  useEffect(() => {
    if (!dirty) return;
    const timer = window.setTimeout(() => void commit(), AUTOSAVE_MS);
    return () => window.clearTimeout(timer);
  }, [dirty, editKey, commit]);

  // Leaving the page inside the app (sidebar, breadcrumb) unmounts this
  // editor: save what is pending instead of dropping it.
  useEffect(() => () => void commit(), [commit]);

  // Save when the tab is hidden, and on ⌘/Ctrl+S.
  useEffect(() => {
    const onHide = () => { if (document.visibilityState === "hidden") void commit(); };
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === "s") {
        e.preventDefault();
        void commit();
      }
    };
    document.addEventListener("visibilitychange", onHide);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      document.removeEventListener("keydown", onKey);
    };
  }, [commit]);

  const prereqs = prereqsOf(studio.graph, nodeId);
  const previewHref = node.is_goal ? `/goals/${nodeId}` : `/nodes/${nodeId}`;
  const missingAnswer = content.blocks.some((b) => b.kind === "quiz" && b.questions.some((q) => q.correct_index < 0));

  const addBlock = (kind: BlockKind) => setContent((c) => ({ ...c, blocks: [...c.blocks, newBlock(kind)] }));

  const act = async (fn: () => Promise<void>, fallback: string) => {
    setActionError("");
    try {
      await fn();
    } catch (e) {
      setActionError(e instanceof Error ? e.message : fallback);
    }
  };

  const publish = () =>
    act(async () => {
      await commit();
      // Everything unpublished in the closure (including this node) that
      // the creator owns. If it is more than just this node, the confirm
      // lists exactly what will go public (D3).
      const closure = studio.unpublishedClosure(nodeId);
      if (closure.length > 1) {
        const list = closure.map((n) => `• ${n.title}`).join("\n");
        const ok = window.confirm(
          `Publishing "${node.title}" alone would hide its unpublished prerequisites from learners.\n\nPublish all ${closure.length} of these?\n${list}`,
        );
        if (!ok) return;
        await studio.publishClosure(nodeId);
      } else {
        if (content.blocks.length === 0 && !window.confirm("This page has no content blocks yet. Publish it anyway?")) return;
        await studio.setNodePublished(nodeId, true);
      }
    }, "Could not publish.");

  const unpublish = () => act(() => studio.setNodePublished(nodeId, false), "Could not unpublish.");

  const toggleGoal = () => act(() => updateNodeSettings(nodeId, { is_goal: !node.is_goal }), "Could not update the page.");

  const deleteThisNode = () =>
    act(async () => {
      const ok = window.confirm(
        `Delete "${node.title}"? Its prerequisite links and learner progress on it are deleted too. This cannot be undone.`,
      );
      if (!ok) return;
      deletingRef.current = true;
      try {
        await studio.deleteNode(nodeId);
      } catch (e) {
        deletingRef.current = false;
        throw e;
      }
      setSaved(snapshotOf(title, summary, content));
      router.push("/studio");
    }, "Could not delete the page.");

  return (
    <div className="flex flex-col gap-6">
      <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-1.5 text-sm text-secondary">
        <Link href="/studio" className="font-medium hover:text-accent">Studio</Link>
        <span aria-hidden>/</span>
        <span className="truncate font-medium text-primary">{title.trim() || node.title}</span>
      </nav>

      {/* Toolbar: icons only (each with a tooltip). State on the left
          (visibility, goal, save), actions on the right, and the rare or
          weighty ones (publish, goal, delete) in the "More" menu. */}
      <div
        role="toolbar"
        aria-label="Page actions"
        className="sticky top-16 z-10 -mx-1 flex items-center gap-0.5 rounded-xl border border-border bg-surface/95 px-1.5 py-1 backdrop-blur"
      >
        <IconButton
          label={node.published ? "Published" : "Draft"}
          tooltip={node.published ? "Published: anyone can open it. Click to unpublish" : "Draft: only you can see it. Click to publish"}
          variant="ghost"
          size="sm"
          onClick={() => void (node.published ? unpublish() : publish())}
          icon={node.published
            ? <Globe className="h-4 w-4 text-success" aria-hidden />
            : <Lock className="h-4 w-4 text-secondary" aria-hidden />}
        />
        {node.is_goal && (
          <span title="Goal" className="flex h-8 w-8 items-center justify-center text-accent">
            <Target className="h-4 w-4" aria-hidden />
            <span className="sr-only">Goal</span>
          </span>
        )}
        <IconButton
          label={saving ? "Saving" : dirty ? "Save" : "Saved"}
          tooltip={saving ? "Saving…" : status === "Not saved" && dirty ? "Not saved. Click to retry (⌘S)" : dirty ? "Unsaved changes. Save (⌘S)" : "All changes saved"}
          variant="ghost"
          size="sm"
          isLoading={saving}
          onClick={() => { if (dirty) void commit(); }}
          icon={
            dirty ? (
              <span className="relative flex">
                <Save className="h-4 w-4" aria-hidden />
                <span className={`absolute -right-1 -top-1 h-2 w-2 rounded-full ring-2 ring-surface ${status === "Not saved" ? "bg-error" : "bg-warning"}`} aria-hidden />
              </span>
            ) : (
              <CloudCheck className="h-4 w-4 text-secondary" aria-hidden />
            )
          }
        />

        <span className="ml-auto flex items-center gap-0.5">
          <IconButton
            label="Preview"
            tooltip="Preview as a learner (new tab)"
            variant="ghost"
            size="sm"
            onClick={() => {
              studio.setPreviewDone(true);
              void commit().then(() => window.open(previewHref, "_blank", "noopener"));
            }}
            icon={<Eye className="h-4 w-4" aria-hidden />}
          />
          <AddPrerequisite nodeId={nodeId} />
          <span className="relative flex">
            <IconButton
              label={`Prerequisites (${prereqs.length})`}
              tooltip="Prerequisites"
              variant="ghost"
              size="sm"
              onClick={() => setDepsOpen(true)}
              icon={<Network className="h-4 w-4" aria-hidden />}
            />
            {prereqs.length > 0 && (
              <span className="pointer-events-none absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-accent-muted px-1 text-[10px] font-bold text-accent" aria-hidden>
                {prereqs.length}
              </span>
            )}
          </span>
          <span className="mx-1 h-5 w-px bg-border" aria-hidden />
          <DropdownMenu
            renderTrigger={(props) => (
              <IconButton {...props} label="More" tooltip="More" variant="ghost" size="sm" icon={<Ellipsis className="h-4 w-4" aria-hidden />} />
            )}
            items={[
              node.published
                ? { label: "Unpublish", description: "Only you will see it", icon: <Lock className="h-4 w-4" aria-hidden />, onClick: () => void unpublish() }
                : { label: "Publish", description: "Let anyone open it", icon: <Send className="h-4 w-4" aria-hidden />, onClick: () => void publish() },
              {
                label: node.is_goal ? "Not a goal" : "Make it a goal",
                icon: <Target className="h-4 w-4" aria-hidden />,
                onClick: () => void toggleGoal(),
              },
              { type: "divider" },
              {
                label: node.is_goal ? "Delete goal…" : "Delete page…",
                variant: "destructive",
                icon: <Trash2 className="h-4 w-4" aria-hidden />,
                onClick: () => void deleteThisNode(),
              },
            ]}
          />
        </span>
      </div>

      {actionError && <p className="rounded-xl bg-error-muted px-4 py-3 text-sm text-on-error-muted">{actionError}</p>}

      <div className="flex flex-col gap-1">
        <InlineTitle
          label={node.is_goal ? "Goal" : "Page title"}
          value={title}
          onChange={(v) => { setTitle(v); setStatus(""); }}
          onCommit={() => {
            if (!title.trim()) setTitle(fallbackTitleRef.current);
            else void commit();
          }}
          placeholder={node.is_goal ? "What will learners be able to do?" : "Page title"}
          defaultTitle={untitled}
          className="text-3xl sm:text-4xl"
        />
        <InlineText
          label="Summary"
          value={summary}
          onChange={(v) => { setSummary(v.slice(0, 500)); setStatus(""); }}
          onCommit={() => void commit()}
          placeholder={node.is_goal ? "Add a one-line summary: why is this worth learning?" : "Add a one-line summary (optional)"}
        />
      </div>

      <div className="flex flex-col gap-4">
        <BlockEditor nodeId={nodeId} demoMode={studio.demoMode} content={content} setContent={setContent} />
        <AddBlockPanel empty={content.blocks.length === 0} onAdd={addBlock} />
        {missingAnswer && (
          <p className="flex items-center gap-2 rounded-xl bg-warning-muted px-4 py-3 text-sm text-on-warning-muted">
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden /> A quiz question has no correct answer yet.
          </p>
        )}
      </div>

      {studio.error && <p className="rounded-xl bg-error-muted px-4 py-3 text-sm text-on-error-muted">{studio.error}</p>}

      <PrerequisitesDialog node={node} isOpen={depsOpen} onOpenChange={setDepsOpen} />
    </div>
  );
}
