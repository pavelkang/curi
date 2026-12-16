"use client";

// Search + pick (or create) a node for `nodeId` to build on. Used in the
// node editor's toolbar popover ("Add prerequisite") and the text
// editor's "Link a page" panel (`mode="link"`: nodes that already are
// prerequisites are listed first, since they are the likely ones to
// mention; picking any other node also makes it a prerequisite).
//
// Candidates are the studio store's visible nodes (own nodes, drafts
// included, plus others' published ones), filtered by title in memory.
// Nodes that would make a loop are left out. ↑/↓ choose, Enter picks
// the highlighted node, or creates a new one when nothing matches.

import { useEffect, useRef, useState } from "react";
import { EyeOff, Search, Target } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { NodeListItem } from "@/lib/content";
import { prereqsOf, wouldCreateCycle } from "@/lib/graph";
import { useStudio } from "@/lib/studio-store";
import { cn } from "@/lib/utils";

const MAX_RESULTS = 20;

export function DependencyPicker({
  nodeId, autoFocus = false, onAdded, onCancel, mode = "depend",
}: {
  nodeId: string;
  autoFocus?: boolean;
  onAdded?: (node: NodeListItem) => void;
  onCancel?: () => void;
  mode?: "depend" | "link";
}) {
  const linking = mode === "link";
  const studio = useStudio();
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [active, setActive] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (autoFocus) rootRef.current?.querySelector("input")?.focus();
  }, [autoFocus]);

  const prereqs = prereqsOf(studio.graph, nodeId);
  const prereqIds = new Set(prereqs.map((p) => p.id));
  const q = query.trim().toLowerCase();
  const matches = (n: NodeListItem) => !q || n.title.toLowerCase().includes(q);
  const others = studio.visibleNodes
    .filter((n) => n.id !== nodeId && !prereqIds.has(n.id) && matches(n))
    .filter((n) => !wouldCreateCycle(studio.graph, nodeId, n.id))
    .sort((a, b) => (q ? a.title.localeCompare(b.title) : b.updated_at.localeCompare(a.updated_at)))
    .slice(0, MAX_RESULTS);
  const options = linking ? [...prereqs.filter(matches), ...others] : others;
  const current = Math.min(active, Math.max(options.length - 1, 0));

  const run = async (fn: () => Promise<NodeListItem>) => {
    setBusy(true);
    setMessage("");
    try {
      const added = await fn();
      setQuery("");
      onAdded?.(added);
    } catch (e) {
      setMessage(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const pick = (n: NodeListItem) =>
    run(async () => {
      if (!prereqIds.has(n.id)) await studio.addPrereq(nodeId, n.id);
      return n;
    });
  const createNew = () =>
    run(async () => {
      const created = await studio.createNode(false, query);
      await studio.addPrereq(nodeId, created.id);
      return created;
    });

  return (
    <div ref={rootRef} className="relative flex flex-col gap-2">
      <Input
        label={linking ? "Find a page to link" : "Find a page to build on"}
        isLabelHidden
        placeholder={linking ? "Link a page: search by title, or name a new one" : "Search pages by title, or name a new one"}
        value={query}
        onChange={(e) => { setQuery(e.target.value); setActive(0); }}
        onKeyDown={(e) => {
          if (e.key === "Escape" && onCancel) { e.preventDefault(); onCancel(); }
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            const n = options.length;
            if (n) setActive((current + (e.key === "ArrowDown" ? 1 : n - 1)) % n);
          }
          if (e.key === "Enter" && !busy) {
            e.preventDefault();
            if (options.length) void pick(options[current]);
            else if (query.trim()) void createNew();
          }
        }}
      />
      <div
        onMouseDown={(e) => e.preventDefault()}
        className="flex max-h-80 flex-col overflow-y-auto rounded-xl border border-border bg-surface p-1 shadow-[0_8px_24px_-12px_rgba(16,24,40,0.25)]"
      >
        <span className="flex items-center gap-1.5 px-2 pb-1 pt-1.5 text-[11px] font-bold uppercase tracking-wider text-secondary">
          <Search className="h-3 w-3" aria-hidden />
          {q ? "Matching pages" : linking ? "Prerequisites, then recent pages" : "Recent pages"}
        </span>
        {options.length === 0 ? (
          <span className="px-2 py-2 text-sm text-secondary">No pages to link{q ? " with that title" : ""}.</span>
        ) : (
          <ul className="flex flex-col">
            {options.map((n, i) => {
              const mine = studio.demoMode || n.creator_id === studio.userId;
              return (
                <li key={n.id}>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void pick(n)}
                    onMouseEnter={() => setActive(i)}
                    className={cn(
                      "flex w-full flex-col items-start gap-0.5 rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-overlay-hover",
                      i === current && "bg-overlay-hover",
                      busy && "opacity-60",
                    )}
                  >
                    <span className="flex w-full items-center gap-1.5 text-sm font-semibold text-primary">
                      {n.is_goal && <Target className="h-3.5 w-3.5 shrink-0 text-secondary" aria-label="Goal" />}
                      <span className="truncate">{n.title}</span>
                    </span>
                    {linking && prereqIds.has(n.id) ? (
                      <span className="text-xs text-secondary">Already a prerequisite</span>
                    ) : mine ? (
                      <span className="flex items-center gap-1 text-xs text-secondary">
                        {!n.published && <EyeOff className="h-3 w-3" aria-hidden />}
                        Yours{n.published ? "" : " · draft"}{linking ? " · will be added as a prerequisite" : ""}
                      </span>
                    ) : (
                      <span className="text-xs text-secondary">By another creator</span>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
      <Button
        label={query.trim() ? `New page “${query.trim()}”` : "New page"}
        variant="secondary"
        size="sm"
        disabled={busy}
        onClick={() => void createNew()}
      />
      {message && <p className="rounded-xl bg-error-muted px-3 py-2 text-sm text-on-error-muted">{message}</p>}
    </div>
  );
}
