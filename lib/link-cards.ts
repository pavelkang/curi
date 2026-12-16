// Link cards in text blocks: a URL alone in its paragraph renders as a
// rich preview card (like a link pasted in iMessage), for creators in
// the Milkdown editor and for learners. In Markdown it is just that:
// a paragraph holding only the URL (`<https://…>` or the bare URL), so
// the text stays portable. Previews are fetched once in the Studio and
// stored on the block (MarkdownBlock.previews), keyed by normalizeUrl().

import { fallbackPreview, normalizeUrl, type RefPreview } from "@/lib/references";

const CARD_LINE = /^ {0,3}<?(https?:\/\/[^\s<>]+?)>?\s*$/i;

// The URL if this line is a link card candidate, else null.
export function cardUrl(line: string): string | null {
  const m = CARD_LINE.exec(line);
  return m ? normalizeUrl(m[1]) : null;
}

export type TextSegment = { kind: "markdown"; text: string } | { kind: "card"; url: string };

// Splits Markdown into text and link cards. A card is a URL line with a
// blank line (or the start/end) on both sides, outside code and math.
export function splitLinkCards(markdown: string): TextSegment[] {
  const lines = (markdown ?? "").split("\n");
  const out: TextSegment[] = [];
  let buf: string[] = [];
  let fence: string | null = null;
  const flush = () => {
    const text = buf.join("\n");
    if (text.trim()) out.push({ kind: "markdown", text });
    buf = [];
  };
  lines.forEach((line, i) => {
    const trimmed = line.trim();
    if (fence) {
      if (trimmed.startsWith(fence)) fence = null;
      buf.push(line);
      return;
    }
    const open = trimmed.match(/^(`{3,}|~{3,}|\$\$)/)?.[1];
    if (open) {
      fence = open;
      buf.push(line);
      return;
    }
    const url = cardUrl(line);
    const blankBefore = i === 0 || !lines[i - 1].trim();
    const blankAfter = i === lines.length - 1 || !lines[i + 1].trim();
    if (url && blankBefore && blankAfter) {
      flush();
      out.push({ kind: "card", url });
      return;
    }
    buf.push(line);
  });
  flush();
  return out;
}

export function previewFor(previews: Record<string, RefPreview> | undefined, url: string): RefPreview {
  const key = normalizeUrl(url) ?? url;
  return previews?.[key] ?? fallbackPreview(key);
}

// All card URLs in a block, to drop stored previews that are unused.
export function cardUrls(markdown: string): Set<string> {
  return new Set(splitLinkCards(markdown).flatMap((s) => (s.kind === "card" ? [s.url] : [])));
}
