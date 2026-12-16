"use client";

// Borderless, in-place editing for titles and summaries in the Studio:
// reads like the page it edits, shows a field outline on hover/focus.

import { useLayoutEffect, useRef } from "react";
import { titleFocusHandlers } from "@/lib/title-input";
import { cn } from "@/lib/utils";

export function InlineTitle({
  value, onChange, onCommit, label, placeholder, defaultTitle, className,
}: {
  value: string;
  onChange: (v: string) => void;
  onCommit: () => void;
  label: string;
  placeholder: string;
  defaultTitle: string;
  className?: string;
}) {
  return (
    <input
      aria-label={label}
      value={value}
      placeholder={placeholder}
      onChange={(e) => onChange(e.target.value)}
      onBlur={onCommit}
      onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }}
      {...titleFocusHandlers(defaultTitle)}
      className={cn(
        "-mx-3 w-[calc(100%+1.5rem)] rounded-xl border border-transparent bg-transparent px-3 py-1.5 font-extrabold tracking-tight text-primary outline-none transition",
        "placeholder:text-border-strong hover:border-border hover:bg-surface focus:border-accent focus:bg-surface focus:ring-4 focus:ring-accent/15",
        className,
      )}
    />
  );
}

export function InlineText({
  value, onChange, onCommit, label, placeholder, className,
}: {
  value: string;
  onChange: (v: string) => void;
  onCommit: () => void;
  label: string;
  placeholder: string;
  className?: string;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  // Grow with the text, no scrollbars.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [value]);
  return (
    <textarea
      ref={ref}
      aria-label={label}
      value={value}
      rows={1}
      placeholder={placeholder}
      onChange={(e) => onChange(e.target.value)}
      onBlur={onCommit}
      className={cn(
        "-mx-3 w-[calc(100%+1.5rem)] resize-none overflow-hidden rounded-xl border border-transparent bg-transparent px-3 py-2 text-lg leading-8 text-secondary outline-none transition",
        "placeholder:text-border-strong hover:border-border hover:bg-surface focus:border-accent focus:bg-surface focus:text-primary focus:ring-4 focus:ring-accent/15",
        className,
      )}
    />
  );
}

export function SaveState({ dirty, status }: { dirty: boolean; status: string }) {
  const text = dirty ? "Unsaved changes" : status;
  if (!text) return null;
  return (
    <span className="flex items-center gap-1.5 text-xs font-medium text-secondary" aria-live="polite">
      <span className={cn("h-1.5 w-1.5 rounded-full", dirty || status === "Saving…" ? "bg-warning" : "bg-success")} aria-hidden />
      {text}
    </span>
  );
}
