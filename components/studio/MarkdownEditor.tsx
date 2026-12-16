"use client";

// WYSIWYG editing for text blocks (Milkdown, CommonMark). The editor
// uses the same `.markdown-body` styles as the learner view, so what
// the creator sees is what learners get. Content is still stored as
// Markdown: the editor reads `value` once on mount and reports every
// change through `onChange`.
//
// Typing shortcuts work as in Markdown: "# " heading, "- " list,
// "1. " numbered list, "> " quote, **bold**, *italic*, `code`,
// $x^2$ inline math, "$$ " on an empty line for a math block (KaTeX,
// see ./milkdown-math.ts). Selecting a formula opens the math panel.
// A URL pasted on an empty line becomes a rich link card
// (./milkdown-link-card.tsx); its preview is stored on the block.
// "Link a page" (or typing [[) links another page by title; that page
// also becomes a prerequisite of this one (lib/page-links.ts).
//
// Zen mode (the expand button, or ⌘/Ctrl+Shift+F in the text) fills the
// screen with just this text: a centred column, larger type, the
// formatting bar on top and a word count. Esc leaves it. It is the same
// editor instance, so nothing reloads and undo history carries over.
// Load client-only (next/dynamic, ssr: false): ProseMirror needs the DOM.

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Bold, Code, FileSymlink, Heading2, Heading3, Italic, Link2, List, ListOrdered, Maximize2, Minimize2, Quote, Sigma, Undo2, Redo2 } from "lucide-react";
import katex from "katex";
import { Editor, defaultValueCtx, editorViewCtx, rootCtx } from "@milkdown/kit/core";
import { NodeSelection, Plugin, TextSelection, type Transaction } from "@milkdown/kit/prose/state";
import type { EditorView } from "@milkdown/kit/prose/view";
import {
  commonmark,
  linkAttr,
  toggleEmphasisCommand,
  toggleInlineCodeCommand,
  toggleStrongCommand,
  wrapInBlockquoteCommand,
  wrapInBulletListCommand,
  wrapInHeadingCommand,
  wrapInOrderedListCommand,
} from "@milkdown/kit/preset/commonmark";
import { history, redoCommand, undoCommand } from "@milkdown/kit/plugin/history";
import { clipboard } from "@milkdown/kit/plugin/clipboard";
import { listener, listenerCtx } from "@milkdown/kit/plugin/listener";
import { $prose, callCommand } from "@milkdown/kit/utils";
import type { CmdKey } from "@milkdown/kit/core";
import { Milkdown, MilkdownProvider, useEditor, useInstance } from "@milkdown/react";
import { Button } from "@/components/ui/button";
import { DependencyPicker } from "@/components/studio/DependencyPicker";
import type { NodeListItem } from "@/lib/content";
import { pageLinkHref, pageLinkId } from "@/lib/page-links";
import { MATH_BLOCK, MATH_INLINE, mathPlugins } from "@/components/studio/milkdown-math";
import { insertLink, linkCardPlugins, type LinkCardApi } from "@/components/studio/milkdown-link-card";
import { fallbackPreview, normalizeUrl, type RefPreview } from "@/lib/references";
import { cn } from "@/lib/utils";

type MathKind = "inline" | "block";
type MathSel = { pos: number; kind: MathKind; value: string };

type Props = {
  // The page being edited: enables "Link a page".
  nodeId?: string;
  value: string;
  onChange: (markdown: string) => void;
  label?: string;
  // Block controls (move, delete), shown at the end of the formatting bar.
  actions?: ReactNode;
  // Stored link-card previews, by URL, and where new ones are saved.
  previews?: Record<string, RefPreview>;
  onPreview?: (url: string, preview: RefPreview) => void;
};

// Fetches link-card previews once per URL and shares them with the card
// views (separate React roots inside ProseMirror).
type CardHost = { previews?: Record<string, RefPreview>; onPreview?: (url: string, preview: RefPreview) => void };

function createLinkCardApi(): LinkCardApi & { setHost: (host: CardHost) => void } {
  let host: CardHost = {};
  const listeners = new Set<() => void>();
  const loading = new Set<string>();
  const fetched = new Map<string, RefPreview>();
  const notify = () => listeners.forEach((fn) => fn());
  return {
    setHost: (next) => { host = next; },
    get: (url) => host.previews?.[url] ?? fetched.get(url),
    isLoading: (url) => loading.has(url),
    subscribe: (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    ensure: (url) => {
      if (host.previews?.[url] || fetched.has(url) || loading.has(url)) return;
      loading.add(url);
      notify();
      void (async () => {
        let preview: RefPreview = fallbackPreview(url);
        try {
          const res = await fetch("/api/link-preview", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ url }),
          });
          const data = (await res.json().catch(() => ({}))) as { preview?: RefPreview };
          if (res.ok && data.preview) preview = data.preview;
        } catch {
          // keep the plain card
        }
        loading.delete(url);
        fetched.set(url, preview);
        host.onPreview?.(url, preview);
        notify();
      })();
    },
  };
}

// Typing "[[" opens the "Link a page" panel (not in code).
type PageTrigger = { set: (fn: (() => void) | null) => void; get: () => (() => void) | null };
function createPageTrigger(): PageTrigger {
  let open: (() => void) | null = null;
  return { set: (fn) => { open = fn; }, get: () => open };
}
const pageLinkTrigger = (trigger: PageTrigger) =>
  $prose(
    () =>
      new Plugin({
        props: {
          handleTextInput(view, from, to, text) {
            const open = trigger.get();
            if (text !== "[" || !open || from < 1) return false;
            const { state } = view;
            const $from = state.doc.resolve(from);
            if ($from.parent.type.spec.code || state.doc.textBetween(from - 1, from) !== "[") return false;
            view.dispatch(state.tr.delete(from - 1, to));
            open();
            return true;
          },
        },
      }),
  );

// Links end where they end: text typed right after a link (page or web)
// is plain text, not more link. ProseMirror marks extend by default.
const linkEnds = $prose(
  () =>
    new Plugin({
      props: {
        handleTextInput(view, from, to, text) {
          const { state } = view;
          const link = state.schema.marks.link;
          if (!link) return false;
          const $from = state.doc.resolve(from);
          const before = link.isInSet($from.nodeBefore?.marks ?? []);
          if (!before) return false;
          const after = link.isInSet(state.doc.resolve(to).nodeAfter?.marks ?? []);
          if (after && after.attrs.href === before.attrs.href) return false; // typing inside the link
          const tr = state.tr.insertText(text, from, to);
          tr.removeMark(from, from + text.length, link);
          tr.setStoredMarks((state.storedMarks ?? $from.marks()).filter((m) => m.type !== link));
          view.dispatch(tr);
          return true;
        },
      },
    }),
);

// Links the selected text to a page, or inserts the page's title as
// the link text.
function insertPageLink(view: EditorView, page: NodeListItem) {
  const { state } = view;
  const type = state.schema.marks.link;
  if (!type) return;
  const mark = type.create({ href: pageLinkHref(page.id) });
  const { from, to, empty } = state.selection;
  const tr = empty
    ? state.tr.replaceSelectionWith(state.schema.text(page.title || "Untitled page", [mark]), false)
    : state.tr.addMark(from, to, mark);
  // Typing on after the link is plain text.
  tr.setStoredMarks([]);
  view.dispatch(tr.scrollIntoView());
  view.focus();
}

const countWords = (markdown: string) => (markdown.match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) ?? []).length;

function Inner({ nodeId, value, onChange, label, actions, previews, onPreview }: Props) {
  const onChangeRef = useRef(onChange);
  const [cardApi] = useState(createLinkCardApi);
  const [pageTrigger] = useState(createPageTrigger);
  useLayoutEffect(() => {
    onChangeRef.current = onChange;
    cardApi.setHost({ previews, onPreview });
  });
  const initial = useRef(value);
  // The math formula the editor's selection is on, if any.
  const [mathSel, setMathSel] = useState<MathSel | null>(null);
  const [words, setWords] = useState(() => countWords(value));
  const [zen, setZen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const [loading, get] = useInstance();

  useEditor((root) =>
    Editor.make()
      .config((ctx) => {
        ctx.set(rootCtx, root);
        ctx.set(defaultValueCtx, initial.current);
        // Page links look like the learner's (globals.css .page-link).
        ctx.set(linkAttr.key, (mark) => (pageLinkId(mark.attrs.href) ? { class: "page-link" } : {}));
        ctx.get(listenerCtx).markdownUpdated((_ctx, markdown, prev) => {
          if (markdown !== prev) {
            onChangeRef.current(markdown);
            setWords(countWords(markdown));
          }
        });
        ctx.get(listenerCtx).selectionUpdated((_ctx, sel) => {
          const name = sel instanceof NodeSelection ? sel.node.type.name : "";
          setMathSel(
            name === MATH_INLINE || name === MATH_BLOCK
              ? { pos: sel.from, kind: name === MATH_BLOCK ? "block" : "inline", value: String((sel as NodeSelection).node.attrs.value ?? "") }
              : null,
          );
        });
      })
      .use(commonmark)
      // Before clipboard, so a pasted URL becomes a card or a link.
      .use(linkCardPlugins(cardApi))
      .use(history)
      .use(clipboard)
      .use(listener)
      .use(mathPlugins)
      .use(pageLinkTrigger(pageTrigger))
      .use(linkEnds),
  []);

  const focusText = () =>
    requestAnimationFrame(() => {
      if (!loading) get().action((ctx) => ctx.get(editorViewCtx).focus());
    });

  const enterZen = () => {
    setZen(true);
    // Real full screen where the browser allows it; the overlay alone
    // otherwise. Either way the page behind is hidden.
    wrapRef.current?.requestFullscreen?.().catch(() => {});
    focusText();
  };
  const leaveZen = () => {
    setZen(false);
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    focusText();
  };

  useEffect(() => {
    if (!zen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    // Esc: the browser leaves full screen itself; follow it.
    const onFullscreen = () => { if (!document.fullscreenElement) setZen(false); };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented && !document.fullscreenElement) setZen(false);
    };
    document.addEventListener("fullscreenchange", onFullscreen);
    document.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      document.removeEventListener("fullscreenchange", onFullscreen);
      document.removeEventListener("keydown", onKey);
    };
  }, [zen]);

  const zenButton = (
    <button
      type="button"
      title={zen ? "Leave zen mode (Esc)" : "Zen mode: write full screen (⌘/Ctrl+Shift+F)"}
      aria-label={zen ? "Leave zen mode" : "Zen mode"}
      aria-pressed={zen}
      onMouseDown={(e) => e.preventDefault()}
      onClick={zen ? leaveZen : enterZen}
      className="flex h-8 w-8 items-center justify-center rounded-lg text-secondary transition-colors hover:bg-overlay-hover hover:text-primary"
    >
      {zen ? <Minimize2 className="h-4 w-4" aria-hidden /> : <Maximize2 className="h-4 w-4" aria-hidden />}
    </button>
  );

  return (
    <div
      ref={wrapRef}
      role={zen ? "dialog" : undefined}
      aria-modal={zen || undefined}
      aria-label={zen ? "Zen mode" : undefined}
      onKeyDown={(e) => {
        if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === "f") {
          e.preventDefault();
          if (zen) leaveZen();
          else enterZen();
        }
      }}
      className={cn("flex flex-col", zen && "fixed inset-0 z-50 overflow-y-auto bg-surface")}
    >
      <div className={cn(zen ? "sticky top-0 z-10 bg-surface/95 backdrop-blur" : "rounded-t-2xl")}>
        <div className={cn(zen && "mx-auto w-full max-w-3xl")}>
          <FormatBar nodeId={nodeId} pageTrigger={pageTrigger} mathSel={mathSel} end={<>{zenButton}{!zen && actions && <><span className="mx-1 h-5 w-px bg-border" aria-hidden />{actions}</>}</>} />
        </div>
      </div>
      <div
        className={cn(
          "markdown-body milkdown-editor cursor-text",
          zen ? "zen mx-auto w-full max-w-3xl flex-1 px-6 pb-24 pt-12 sm:pt-16" : "px-5 pb-5 pt-4 sm:px-6",
        )}
        aria-label={label}
      >
        <Milkdown />
      </div>
      {zen && (
        <div className="pointer-events-none sticky bottom-0 flex justify-center pb-4">
          <span className="rounded-full bg-overlay-hover px-3 py-1 text-xs font-medium text-secondary backdrop-blur">
            {words} {words === 1 ? "word" : "words"} · Esc to leave
          </span>
        </div>
      )}
    </div>
  );
}

function FormatBar({
  nodeId, pageTrigger, mathSel, end,
}: {
  nodeId?: string;
  pageTrigger: PageTrigger;
  mathSel: MathSel | null;
  end?: ReactNode;
}) {
  const [loading, get] = useInstance();
  const [linkOpen, setLinkOpen] = useState(false);
  const [pageOpen, setPageOpen] = useState(false);
  const [href, setHref] = useState("");
  // A new formula being written (Σ button); otherwise the panel edits
  // the selected one.
  const [draft, setDraft] = useState<{ kind: MathKind; value: string; n: number } | null>(null);

  const withView = (fn: (view: EditorView) => void) => {
    if (loading) return;
    get().action((ctx) => fn(ctx.get(editorViewCtx)));
  };

  const openPage = () => {
    setDraft(null);
    setLinkOpen(false);
    setPageOpen(true);
  };
  useEffect(() => {
    pageTrigger.set(nodeId ? () => { setDraft(null); setLinkOpen(false); setPageOpen(true); } : null);
    return () => pageTrigger.set(null);
  }, [nodeId, pageTrigger]);
  const closePage = () => {
    setPageOpen(false);
    withView((view) => view.focus());
  };
  const linkPage = (page: NodeListItem) => {
    setPageOpen(false);
    withView((view) => insertPageLink(view, page));
  };

  const startMath = () =>
    withView((view) => {
      const { from, to } = view.state.selection;
      const text = view.state.doc.textBetween(from, to, " ");
      setLinkOpen(false);
      setPageOpen(false);
      setDraft((d) => (d ? null : { kind: "inline", value: text, n: Date.now() }));
    });

  // Put the caret just after a formula and give focus back to the text.
  const leave = (view: EditorView, tr: Transaction, after: number) => {
    tr.setSelection(TextSelection.near(tr.doc.resolve(Math.min(after, tr.doc.content.size))));
    view.dispatch(tr.scrollIntoView());
    view.focus();
  };

  const applyMath = (kind: MathKind, value: string) =>
    withView((view) => {
      const { state } = view;
      if (mathSel && !draft) {
        const tr = state.tr.setNodeMarkup(mathSel.pos, undefined, { value });
        leave(view, tr, mathSel.pos + 1);
        return;
      }
      setDraft(null);
      if (!value.trim()) return;
      const type = state.schema.nodes[kind === "block" ? MATH_BLOCK : MATH_INLINE];
      const tr = state.tr.replaceSelectionWith(type.create({ value }));
      leave(view, tr, tr.selection.to);
    });

  const removeMath = () =>
    withView((view) => {
      if (!mathSel) return;
      leave(view, view.state.tr.delete(mathSel.pos, mathSel.pos + 1), mathSel.pos);
    });

  const closeMath = () => {
    if (draft) {
      setDraft(null);
      withView((view) => view.focus());
    } else if (mathSel) {
      withView((view) => leave(view, view.state.tr, mathSel.pos + 1));
    }
  };

  const panel = draft
    ? { key: `new-${draft.n}`, mode: "insert" as const, kind: draft.kind, value: draft.value }
    : mathSel
      ? { key: `at-${mathSel.pos}-${mathSel.value}`, mode: "edit" as const, kind: mathSel.kind, value: mathSel.value }
      : null;

  const run = <T,>(key: CmdKey<T>, payload?: T) => {
    if (loading) return;
    get().action(callCommand(key, payload));
  };

  const tools: { label: string; icon: typeof Bold; onRun: () => void }[] = [
    { label: "Heading", icon: Heading2, onRun: () => run(wrapInHeadingCommand.key, 2) },
    { label: "Subheading", icon: Heading3, onRun: () => run(wrapInHeadingCommand.key, 3) },
    { label: "Bold", icon: Bold, onRun: () => run(toggleStrongCommand.key) },
    { label: "Italic", icon: Italic, onRun: () => run(toggleEmphasisCommand.key) },
    { label: "Inline code", icon: Code, onRun: () => run(toggleInlineCodeCommand.key) },
    { label: "Bulleted list", icon: List, onRun: () => run(wrapInBulletListCommand.key) },
    { label: "Numbered list", icon: ListOrdered, onRun: () => run(wrapInOrderedListCommand.key) },
    { label: "Quote", icon: Quote, onRun: () => run(wrapInBlockquoteCommand.key) },
    { label: "Link", icon: Link2, onRun: () => { setDraft(null); setPageOpen(false); setLinkOpen((o) => !o); } },
    ...(nodeId ? [{ label: "Link a page ([[)", icon: FileSymlink, onRun: () => (pageOpen ? closePage() : openPage()) }] : []),
    { label: "Math", icon: Sigma, onRun: startMath },
    { label: "Undo", icon: Undo2, onRun: () => run(undoCommand.key) },
    { label: "Redo", icon: Redo2, onRun: () => run(redoCommand.key) },
  ];

  // With text selected: link it. Otherwise: a link card on an empty
  // line, or the URL as an inline link mid-sentence.
  const applyLink = () => {
    const raw = href.trim();
    const url = raw && /^(https?:|mailto:)/i.test(raw) ? raw : raw ? normalizeUrl(raw) : null;
    if (url) withView((view) => { insertLink(view, url); view.focus(); });
    setHref("");
    setLinkOpen(false);
  };

  return (
    <div className="flex flex-col border-b border-border">
      <div role="toolbar" aria-label="Text formatting" className="flex flex-wrap items-center gap-0.5 px-1.5 py-1">
        {tools.map((t, i) => (
          <span key={t.label} className="contents">
            {i > 0 && ["Bold", "Bulleted list", "Undo"].includes(t.label) && <span className="mx-1 h-5 w-px bg-border" aria-hidden />}
            <button
              type="button"
              title={t.label}
              aria-label={t.label}
              aria-pressed={t.label === "Link" ? linkOpen : t.icon === FileSymlink ? pageOpen : t.label === "Math" ? panel !== null : undefined}
              // Keep the editor's selection: act on mousedown, never take focus.
              onMouseDown={(e) => e.preventDefault()}
              onClick={t.onRun}
              className={cn(
                "flex h-8 w-8 items-center justify-center rounded-lg text-secondary transition-colors hover:bg-overlay-hover hover:text-primary",
                ((t.label === "Link" && linkOpen) || (t.icon === FileSymlink && pageOpen) || (t.label === "Math" && panel)) && "bg-accent-muted text-accent",
              )}
            >
              <t.icon className="h-4 w-4" aria-hidden />
            </button>
          </span>
        ))}
        {end && <span className="ml-auto flex items-center gap-0.5">{end}</span>}
      </div>
      {linkOpen && (
        <div className="flex items-center gap-2 border-t border-border px-3 py-2">
          <input
            autoFocus
            aria-label="Link address"
            placeholder="Paste a link: on an empty line it becomes a preview card"
            value={href}
            onChange={(e) => setHref(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") { e.preventDefault(); applyLink(); }
              if (e.key === "Escape") setLinkOpen(false);
            }}
            className="min-w-0 flex-1 rounded-lg border border-border bg-surface px-2.5 py-1.5 text-sm text-primary outline-none focus:border-accent"
          />
          <Button label="Apply" size="sm" onClick={applyLink} />
        </div>
      )}
      {pageOpen && nodeId && (
        <div className="border-t border-border px-3 py-3">
          <DependencyPicker nodeId={nodeId} mode="link" autoFocus onAdded={linkPage} onCancel={closePage} />
        </div>
      )}
      {panel && (
        <MathPanel
          key={panel.key}
          mode={panel.mode}
          initialKind={panel.kind}
          initialValue={panel.value}
          onApply={applyMath}
          onRemove={panel.mode === "edit" ? removeMath : undefined}
          onClose={closeMath}
        />
      )}
    </div>
  );
}

function MathPanel({
  mode, initialKind, initialValue, onApply, onRemove, onClose,
}: {
  mode: "insert" | "edit";
  initialKind: MathKind;
  initialValue: string;
  onApply: (kind: MathKind, value: string) => void;
  onRemove?: () => void;
  onClose: () => void;
}) {
  const [kind, setKind] = useState<MathKind>(initialKind);
  const [value, setValue] = useState(initialValue);
  const preview = value.trim()
    ? katex.renderToString(value, { throwOnError: false, displayMode: kind === "block" })
    : "";

  return (
    <div className="flex flex-col gap-2 border-t border-border px-3 py-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-bold uppercase tracking-wider text-secondary">
          {mode === "edit" ? "Edit formula" : "New formula"}
        </span>
        {mode === "insert" && (
          <span role="radiogroup" aria-label="Formula type" className="ml-auto flex rounded-lg border border-border p-0.5 text-xs font-semibold">
            {(["inline", "block"] as const).map((k) => (
              <button
                key={k}
                type="button"
                role="radio"
                aria-checked={kind === k}
                onClick={() => setKind(k)}
                className={cn("rounded-md px-2.5 py-1", kind === k ? "bg-accent-muted text-accent" : "text-secondary hover:text-primary")}
              >
                {k === "inline" ? "In the line" : "On its own line"}
              </button>
            ))}
          </span>
        )}
      </div>
      <textarea
        autoFocus
        aria-label="Formula (LaTeX)"
        placeholder="LaTeX, e.g. \\frac{a}{b} or x^2 + y^2 = r^2"
        rows={kind === "block" ? 3 : 1}
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (kind === "inline" || e.metaKey || e.ctrlKey)) { e.preventDefault(); onApply(kind, value); }
          if (e.key === "Escape") { e.preventDefault(); onClose(); }
        }}
        className="w-full resize-y rounded-lg border border-border bg-surface px-2.5 py-1.5 font-mono text-sm text-primary outline-none focus:border-accent"
      />
      <div
        aria-live="polite"
        className="min-h-10 overflow-x-auto rounded-lg bg-overlay-hover px-3 py-2 text-primary"
        dangerouslySetInnerHTML={{ __html: preview || '<span class="text-sm text-secondary">Preview</span>' }}
      />
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs text-secondary">
          {kind === "block" ? "⌘/Ctrl + Enter to apply" : "Enter to apply"} · Esc to close
        </span>
        <span className="ml-auto flex gap-2">
          {onRemove && <Button label="Remove" variant="ghost" size="sm" onClick={onRemove} />}
          <Button label={mode === "edit" ? "Update" : "Insert"} size="sm" onClick={() => onApply(kind, value)} />
        </span>
      </div>
    </div>
  );
}

export default function MarkdownEditor(props: Props) {
  return (
    <MilkdownProvider>
      <Inner {...props} />
    </MilkdownProvider>
  );
}
