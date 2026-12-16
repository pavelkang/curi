"use client";

// Link cards for the Milkdown editor: a URL alone in its paragraph shows
// as a rich preview card, the same card learners see (ReferenceCard).
// In Markdown it stays a paragraph holding only `<url>` (lib/link-cards.ts
// renders it for learners). Previews are fetched through the editor's
// LinkCardApi (POST /api/link-preview) and stored on the block.
//
// Ways in: paste a URL on an empty line, or use the Link button with no
// text selected. Pasting a URL over selected text links that text;
// pasting one mid-sentence inserts it as an inline link.

import { useEffect, useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import { X } from "lucide-react";
import { Plugin, TextSelection } from "@milkdown/kit/prose/state";
import type { EditorView } from "@milkdown/kit/prose/view";
import { $nodeSchema, $prose, $remark, $view } from "@milkdown/kit/utils";
import { ReferenceCard } from "@/components/References";
import { fallbackPreview, normalizeUrl, type RefPreview } from "@/lib/references";

export const LINK_CARD = "link_card";

// What the editor needs from its host: stored previews and a way to get
// missing ones. One per editor instance.
export type LinkCardApi = {
  get: (url: string) => RefPreview | undefined;
  isLoading: (url: string) => boolean;
  subscribe: (fn: () => void) => () => void;
  ensure: (url: string) => void;
};

type MdNode = { type: string; url?: string; value?: string; children?: MdNode[] };

const sameUrl = (a: string, b: string) => normalizeUrl(a) === normalizeUrl(b);

// Top-level paragraphs that hold only a URL become `linkCard` nodes;
// the stringify handler writes them back as `<url>`.
export const remarkLinkCard = $remark("remarkLinkCard", () =>
  function (this: { data: () => unknown }) {
    const data = this.data() as Record<string, unknown>;
    const exts = (data.toMarkdownExtensions ??= []) as unknown[];
    exts.push({ handlers: { linkCard: (node: MdNode) => `<${node.url}>` } });
    return (tree: unknown) => {
      const root = tree as MdNode;
      root.children = root.children?.map((child) => {
        if (child.type !== "paragraph" || child.children?.length !== 1) return child;
        const only = child.children[0];
        let url: string | null = null;
        if (only.type === "link" && only.url && only.children?.length === 1 && only.children[0].type === "text" && sameUrl(only.children[0].value ?? "", only.url)) {
          url = normalizeUrl(only.url);
        } else if (only.type === "text" && /^https?:\/\/\S+$/i.test((only.value ?? "").trim())) {
          url = normalizeUrl((only.value ?? "").trim());
        }
        return url ? { type: "linkCard", url } : child;
      });
    };
  },
);

export const linkCardSchema = $nodeSchema(LINK_CARD, () => ({
  group: "block",
  atom: true,
  draggable: true,
  selectable: true,
  attrs: { url: { default: "" } },
  parseDOM: [
    {
      tag: `div[data-type="${LINK_CARD}"]`,
      getAttrs: (dom) => ({ url: (dom as HTMLElement).dataset.url ?? "" }),
    },
  ],
  toDOM: (node) => ["div", { "data-type": LINK_CARD, "data-url": node.attrs.url }, node.attrs.url],
  parseMarkdown: {
    match: (node) => node.type === "linkCard",
    runner: (state, node, type) => {
      state.addNode(type, { url: String(node.url ?? "") });
    },
  },
  toMarkdown: {
    match: (node) => node.type.name === LINK_CARD,
    runner: (state, node) => {
      state.addNode("linkCard", undefined, undefined, { url: node.attrs.url });
    },
  },
}));

function CardInEditor({ url, api, onRemove }: { url: string; api: LinkCardApi; onRemove: () => void }) {
  const preview = useSyncExternalStore(api.subscribe, () => api.get(url), () => undefined);
  const loading = useSyncExternalStore(api.subscribe, () => api.isLoading(url), () => false);
  useEffect(() => {
    api.ensure(url);
  }, [api, url]);

  return (
    <div className="group/card relative">
      {loading && !preview ? (
        <div className="flex animate-pulse gap-4 rounded-2xl border border-border bg-surface p-4" aria-label="Loading preview">
          <div className="hidden h-24 w-40 shrink-0 rounded-xl bg-skeleton sm:block" />
          <div className="flex flex-1 flex-col gap-2 py-1">
            <div className="h-3 w-1/3 rounded bg-skeleton" />
            <div className="h-4 w-3/4 rounded bg-skeleton" />
            <div className="h-3 w-full rounded bg-skeleton" />
          </div>
        </div>
      ) : (
        <ReferenceCard item={{ id: url, url, preview: preview ?? fallbackPreview(url) }} />
      )}
      <button
        type="button"
        onClick={onRemove}
        aria-label="Remove link card"
        title="Remove"
        className="absolute right-2 top-2 flex h-7 w-7 items-center justify-center rounded-full bg-surface/90 text-secondary opacity-0 shadow ring-1 ring-border transition hover:text-primary focus:opacity-100 group-hover/card:opacity-100"
      >
        <X className="h-4 w-4" aria-hidden />
      </button>
    </div>
  );
}

export function linkCardView(api: LinkCardApi) {
  return $view(linkCardSchema.node, () => (initial, view, getPos) => {
    const dom = document.createElement("div");
    dom.className = "link-card-node not-prose";
    dom.contentEditable = "false";
    dom.dataset.type = LINK_CARD;
    const root = createRoot(dom);
    let node = initial;
    const remove = () => {
      const pos = getPos();
      if (pos == null) return;
      view.dispatch(view.state.tr.delete(pos, pos + node.nodeSize));
      view.focus();
    };
    const render = () => root.render(<CardInEditor url={String(node.attrs.url)} api={api} onRemove={remove} />);
    render();
    return {
      dom,
      update: (next) => {
        if (next.type !== node.type) return false;
        node = next;
        render();
        return true;
      },
      // Let links, buttons and players inside the card work normally.
      stopEvent: (e) => Boolean((e.target as HTMLElement | null)?.closest?.("a, button, iframe")),
      ignoreMutation: () => true,
      destroy: () => {
        // Unmount after ProseMirror finishes its own DOM work.
        setTimeout(() => root.unmount(), 0);
      },
    };
  });
}

// Inserts a URL: as a card on an empty top-level line, otherwise as an
// inline link (on the selected text, or the URL itself as text).
export function insertLink(view: EditorView, url: string) {
  const { state } = view;
  const { selection } = state;
  const linkMark = state.schema.marks.link?.create({ href: url });
  if (!selection.empty && linkMark) {
    view.dispatch(state.tr.addMark(selection.from, selection.to, linkMark));
    return;
  }
  const $from = selection.$from;
  const cardType = state.schema.nodes[LINK_CARD];
  if (cardType && $from.depth === 1 && $from.parent.type.name === "paragraph" && $from.parent.content.size === 0) {
    const start = $from.before();
    const tr = state.tr.replaceWith(start, $from.after(), cardType.create({ url }));
    const after = start + 1;
    if (after >= tr.doc.content.size) tr.insert(after, state.schema.nodes.paragraph.create());
    tr.setSelection(TextSelection.near(tr.doc.resolve(after + 1)));
    view.dispatch(tr.scrollIntoView());
    return;
  }
  view.dispatch(state.tr.replaceSelectionWith(state.schema.text(url, linkMark ? [linkMark] : []), false).scrollIntoView());
}

export const linkCardPaste = $prose(
  () =>
    new Plugin({
      props: {
        handlePaste(view, event) {
          const text = event.clipboardData?.getData("text/plain")?.trim() ?? "";
          if (!text || /\s/.test(text) || !/^(https?:\/\/|www\.)/i.test(text)) return false;
          const url = normalizeUrl(text);
          if (!url) return false;
          insertLink(view, url);
          return true;
        },
      },
    }),
);

export function linkCardPlugins(api: LinkCardApi) {
  return [remarkLinkCard, linkCardSchema, linkCardView(api), linkCardPaste].flat();
}
