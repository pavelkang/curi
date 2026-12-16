"use client";

// Studio editor for a References block, flat like the text block: one
// header row (an editable section title, then the block controls), the
// reference cards straight below, and an "add a link" row at the end.
// Paste a link and the server fetches its preview (/api/link-preview),
// which is stored in the block. Each card shows its move/remove controls
// on hover, with an optional note written right under it. Cards show
// exactly what learners will see.

import { useState, type ReactNode } from "react";
import { ArrowDown, ArrowUp, Link2, Loader2, Plus, Trash2 } from "lucide-react";
import { IconButton } from "@astryxdesign/core/IconButton";
import { ReferenceCard } from "@/components/References";
import { newId } from "@/lib/content";
import { fallbackPreview, normalizeUrl, type Reference, type ReferencesBlock, type RefPreview } from "@/lib/references";

const bare =
  "w-full rounded-lg border border-transparent bg-transparent outline-none transition placeholder:text-border-strong hover:border-border focus:border-accent focus:bg-surface";

export default function ReferencesEditor({
  block, onChange, actions,
}: {
  block: ReferencesBlock;
  onChange: (patch: Partial<ReferencesBlock>) => void;
  // Block controls (move, delete), shown at the end of the header row.
  actions?: ReactNode;
}) {
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const setItems = (items: Reference[]) => onChange({ items });
  const patchItem = (id: string, patch: Partial<Reference>) =>
    setItems(block.items.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  const move = (i: number, dir: -1 | 1) => {
    const j = i + dir;
    if (j < 0 || j >= block.items.length) return;
    const items = [...block.items];
    [items[i], items[j]] = [items[j], items[i]];
    setItems(items);
  };

  const add = async () => {
    setError("");
    const normalized = normalizeUrl(url);
    if (!normalized) {
      setError("That does not look like a web link.");
      return;
    }
    if (block.items.some((r) => r.url === normalized)) {
      setError("That link is already in this list.");
      return;
    }
    setBusy(true);
    let preview: RefPreview = fallbackPreview(normalized);
    let finalUrl = normalized;
    try {
      const res = await fetch("/api/link-preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: normalized }),
      });
      const data = (await res.json().catch(() => ({}))) as { url?: string; preview?: RefPreview; error?: string };
      if (res.status === 400) {
        // The server refused the address (not public, odd port…): do not add it.
        setError(data.error ?? "That link cannot be added.");
        setBusy(false);
        return;
      }
      if (res.ok && data.preview) {
        preview = data.preview;
        finalUrl = data.url ?? normalized;
      } else {
        setError(data.error ? `${data.error} The link was added without a preview.` : "No preview available. The link was added anyway.");
      }
    } catch {
      setError("Could not reach the preview service. The link was added without a preview.");
    }
    setItems([...block.items, { id: newId(), url: finalUrl, preview }]);
    setUrl("");
    setBusy(false);
  };

  return (
    <div className="flex flex-col">
      <div className="flex items-center gap-1 border-b border-border px-2 py-1.5">
        <Link2 className="ml-1.5 h-4 w-4 shrink-0 text-secondary" aria-hidden />
        <input
          aria-label="Section title"
          placeholder="References"
          value={block.title ?? ""}
          onChange={(e) => onChange({ title: e.target.value || undefined })}
          className={`${bare} min-w-0 flex-1 px-2 py-1 text-sm font-bold text-primary`}
        />
        <span className="text-xs font-semibold text-secondary">{block.items.length || ""}</span>
        {actions && <span className="ml-1 flex items-center gap-0.5">{actions}</span>}
      </div>

      <div className="flex flex-col gap-5 px-5 pb-3 pt-4 sm:px-6">
        {block.items.map((item, i) => (
          <div key={item.id} className="group/ref flex flex-col gap-1.5">
            <div className="relative">
              <ReferenceCard item={item} />
              <span className="absolute right-2 top-2 flex items-center gap-0.5 rounded-full bg-surface/95 p-0.5 opacity-0 shadow ring-1 ring-border transition focus-within:opacity-100 group-hover/ref:opacity-100">
                <IconButton label="Move reference up" variant="ghost" size="sm" isDisabled={i === 0} onClick={() => move(i, -1)} icon={<ArrowUp className="h-4 w-4" aria-hidden />} />
                <IconButton label="Move reference down" variant="ghost" size="sm" isDisabled={i === block.items.length - 1} onClick={() => move(i, 1)} icon={<ArrowDown className="h-4 w-4" aria-hidden />} />
                <IconButton label="Remove reference" variant="ghost" size="sm" onClick={() => setItems(block.items.filter((r) => r.id !== item.id))} icon={<Trash2 className="h-4 w-4" aria-hidden />} />
              </span>
            </div>
            <input
              aria-label={`Note for ${item.url}`}
              placeholder="Add a note: why it is worth a look (optional)"
              value={item.note ?? ""}
              onChange={(e) => patchItem(item.id, { note: e.target.value || undefined })}
              className={`${bare} px-2 py-1 text-sm text-primary`}
            />
          </div>
        ))}

        <form
          className="flex flex-col gap-1"
          onSubmit={(e) => {
            e.preventDefault();
            if (!busy && url.trim()) void add();
          }}
        >
          <label className="flex items-center gap-2 rounded-xl border border-dashed border-border-strong px-3 py-2 transition focus-within:border-accent focus-within:bg-surface hover:border-accent">
            {busy ? <Loader2 className="h-4 w-4 shrink-0 animate-spin text-accent" aria-hidden /> : <Plus className="h-4 w-4 shrink-0 text-secondary" aria-hidden />}
            <input
              aria-label="Add a link"
              placeholder={busy ? "Fetching preview…" : "Paste a link and press Enter: YouTube, arXiv, X post, blog, any website"}
              value={url}
              disabled={busy}
              onChange={(e) => setUrl(e.target.value)}
              className="min-w-0 flex-1 bg-transparent text-sm text-primary outline-none placeholder:text-secondary"
            />
          </label>
          {error && <p className="px-1 text-sm text-warning">{error}</p>}
        </form>
      </div>
    </div>
  );
}
