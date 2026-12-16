// Markdown -> HTML for text blocks (learner view).
//
// Uses `marked` (CommonMark + GFM), so everything the Studio's Milkdown
// editor can produce renders the same way for learners. Safety: raw
// HTML in the source is escaped, never passed through (only <br> is kept), and links and
// images only keep http(s)/mailto URLs (relative ones too), so author
// markdown cannot inject markup or script URLs.
//
// Math ($…$ inline, $$…$$ blocks) renders with KaTeX, matching the
// Studio editor (components/studio/milkdown-math.ts). KaTeX's own
// output is safe: `trust` stays off, so \href / \htmlClass are refused.

import { Marked, type Tokens } from "marked";
import katex from "katex";
import { pageLinkId, type PageLinkResolver } from "@/lib/page-links";

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function safeUrl(href: string | null | undefined): string | null {
  if (!href) return null;
  const url = href.trim();
  if (/^(https?:|mailto:)/i.test(url)) return url;
  // Relative or in-page links; anything with another scheme is dropped.
  if (!/^[a-z][a-z0-9+.-]*:/i.test(url)) return url;
  return null;
}

// Set for the duration of one (synchronous) renderMarkdown call.
let resolvePage: PageLinkResolver | undefined;

const md = new Marked({
  gfm: true,
  breaks: false,
  async: false,
  renderer: {
    html({ text, block }: Tokens.HTML | Tokens.Tag) {
      // The one tag we keep: <br>. Milkdown writes an empty line as a
      // lone `<br />` paragraph, and some sources use it for line breaks.
      if (/^\s*<br\s*\/?>\s*$/i.test(text)) return block ? "<p><br /></p>\n" : "<br />";
      return escapeHtml(text);
    },
    link(this: { parser: { parseInline: (t: Tokens.Generic[]) => string } }, { href, title, tokens }: Tokens.Link) {
      const text = this.parser.parseInline(tokens);
      // A link to another page (lib/page-links.ts): within this goal,
      // or plain text when the reader cannot go there.
      const pageId = pageLinkId(href);
      if (pageId) {
        const target = resolvePage?.(pageId);
        if (!target) return text;
        const done = target.done ? " is-done" : "";
        return `<a href="${escapeHtml(target.href)}" class="page-link${done}" data-page-link>${text}</a>`;
      }
      const url = safeUrl(href);
      if (!url) return text;
      const t = title ? ` title="${escapeHtml(title)}"` : "";
      return `<a href="${escapeHtml(url)}"${t} target="_blank" rel="noreferrer">${text}</a>`;
    },
    image({ href, title, text }: Tokens.Image) {
      const url = safeUrl(href);
      if (!url) return escapeHtml(text);
      const t = title ? ` title="${escapeHtml(title)}"` : "";
      return `<img src="${escapeHtml(url)}" alt="${escapeHtml(text)}"${t} loading="lazy" />`;
    },
  },
});

// Math, with the same rule as the editor (remark-math + the pandoc
// guard in components/studio/milkdown-math.ts): inline $…$ must not
// start or end with a space, nor be followed by a digit, so
// "$5 and $10" stays text; a $$ line opens a block closed by a $$ line.
const tex = (value: string, displayMode: boolean) =>
  katex.renderToString(value, { throwOnError: false, displayMode });

md.use({
  extensions: [
    {
      name: "mathBlock",
      level: "block",
      start: (src: string) => src.match(/^ {0,3}\$\$/m)?.index,
      tokenizer(src: string) {
        const m = /^ {0,3}\$\$[^\S\n]*\n([\s\S]*?)\n {0,3}\$\$[^\S\n]*(?:\n+|$)/.exec(src);
        if (m) return { type: "mathBlock", raw: m[0], text: m[1] };
      },
      renderer: (token: Tokens.Generic) => `<div class="math-display">${tex(token.text, true)}</div>\n`,
    },
    {
      name: "mathInline",
      level: "inline",
      start: (src: string) => src.indexOf("$"),
      tokenizer(src: string) {
        const m = /^(\$\$?)(?!\s)((?:\\.|[^\\$])+?)(?<!\s)\1(?!\d)/.exec(src);
        if (m) return { type: "mathInline", raw: m[0], text: m[2] };
      },
      renderer: (token: Tokens.Generic) => tex(token.text, false),
    },
  ],
});

export function renderMarkdown(source: string, opts?: { pageLink?: PageLinkResolver }): string {
  resolvePage = opts?.pageLink;
  try {
    return md.parse(source ?? "") as string;
  } finally {
    resolvePage = undefined;
  }
}
