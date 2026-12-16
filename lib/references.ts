// References: links a creator attaches to a node (YouTube videos, arXiv
// papers, X/Twitter posts, blogs, any website), each stored with a
// preview fetched once on the server (app/api/link-preview) when the
// link is added. The preview lives in the node's JSON, so learners never
// trigger a fetch and a page still renders if the source goes away.
//
// This file is shared by the browser and the server: types, URL
// classification and parsing only. No network calls here.

export type YouTubePreview = {
  type: "youtube";
  videoId: string;
  startSeconds?: number;
  title?: string;
  channel?: string;
};

export type ArxivPreview = {
  type: "arxiv";
  arxivId: string;
  title?: string;
  authors?: string[];
  abstract?: string;
  published?: string; // ISO date
};

export type TweetPreview = {
  type: "tweet";
  tweetId: string;
  authorName?: string;
  handle?: string;
  text?: string;
  date?: string; // as shown by X, e.g. "March 21, 2006"
};

export type LinkPreview = {
  type: "link";
  title?: string;
  description?: string;
  image?: string;
  siteName?: string;
  favicon?: string;
  // "pdf" when the URL serves a PDF rather than a web page.
  format?: "pdf";
};

export type RefPreview = YouTubePreview | ArxivPreview | TweetPreview | LinkPreview;

export type Reference = {
  id: string;
  url: string;
  // Optional creator note: why this is worth reading.
  note?: string;
  preview: RefPreview;
};

export type ReferencesBlock = {
  kind: "references";
  id: string;
  title?: string;
  items: Reference[];
};

// ---------------------------------------------------------------------------
// URL handling

// Accepts what people paste: missing scheme, stray spaces. Only http(s).
export function normalizeUrl(input: string): string | null {
  let s = input.trim();
  if (!s) return null;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) s = `https://${s}`;
  try {
    const u = new URL(s);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    if (!u.hostname.includes(".") && u.hostname !== "localhost") return null;
    u.hash = u.hash === "#" ? "" : u.hash;
    return u.toString();
  } catch {
    return null;
  }
}

const host = (u: URL) => u.hostname.replace(/^(www\.|m\.|mobile\.)/, "").toLowerCase();

function parseYouTubeTime(t: string | null): number | undefined {
  if (!t) return undefined;
  if (/^\d+$/.test(t)) return Number(t);
  const m = t.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/);
  if (!m || !m[0]) return undefined;
  return Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0);
}

const YT_ID = /^[A-Za-z0-9_-]{11}$/;
// New-style (2007+) ids like 1706.03762v5, and old-style like hep-th/9901001.
const ARXIV_ID = /^((?:\d{4}\.\d{4,5})|(?:[a-z-]+(?:\.[A-Z]{2})?\/\d{7}))(v\d+)?$/i;

export type UrlKind =
  | { type: "youtube"; videoId: string; startSeconds?: number }
  | { type: "arxiv"; arxivId: string }
  | { type: "tweet"; tweetId: string }
  | { type: "link" };

export function classifyUrl(raw: string): UrlKind {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return { type: "link" };
  }
  const h = host(u);
  const parts = u.pathname.split("/").filter(Boolean);

  if (h === "youtube.com" || h === "youtube-nocookie.com" || h === "music.youtube.com" || h === "youtu.be") {
    let id: string | null = null;
    if (h === "youtu.be") id = parts[0] ?? null;
    else if (parts[0] === "watch") id = u.searchParams.get("v");
    else if (["embed", "shorts", "live", "v"].includes(parts[0] ?? "")) id = parts[1] ?? null;
    if (id && YT_ID.test(id)) {
      return { type: "youtube", videoId: id, startSeconds: parseYouTubeTime(u.searchParams.get("t") ?? u.searchParams.get("start")) };
    }
  }

  if (h === "arxiv.org" || h === "export.arxiv.org") {
    if (["abs", "pdf", "html"].includes(parts[0] ?? "")) {
      const id = parts.slice(1).join("/").replace(/\.pdf$/i, "");
      if (ARXIV_ID.test(id)) return { type: "arxiv", arxivId: id };
    }
  }

  if (h === "twitter.com" || h === "x.com" || h === "fxtwitter.com" || h === "vxtwitter.com" || h === "fixupx.com") {
    const i = parts.indexOf("status");
    const id = i >= 0 ? parts[i + 1] : undefined;
    if (id && /^\d{1,25}$/.test(id)) return { type: "tweet", tweetId: id };
  }

  return { type: "link" };
}

// The preview to store when nothing could be fetched: the URL still
// gets a sensible card (source type from the URL, the host as title).
export function fallbackPreview(url: string): RefPreview {
  const kind = classifyUrl(url);
  if (kind.type !== "link") return kind;
  let siteName: string | undefined;
  try {
    siteName = host(new URL(url));
  } catch {
    // keep undefined
  }
  return { type: "link", siteName };
}

export function displayHost(url: string): string {
  try {
    return host(new URL(url));
  } catch {
    return url;
  }
}

export function arxivLinks(id: string) {
  return { abs: `https://arxiv.org/abs/${id}`, pdf: `https://arxiv.org/pdf/${id}` };
}

export function youtubeThumb(videoId: string) {
  return `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
}

export function youtubeEmbed(videoId: string, startSeconds?: number) {
  const q = new URLSearchParams({ autoplay: "1", rel: "0" });
  if (startSeconds) q.set("start", String(startSeconds));
  return `https://www.youtube-nocookie.com/embed/${videoId}?${q}`;
}

// ---------------------------------------------------------------------------
// Parsing stored JSON (nodes.content) defensively.

const str = (v: unknown, max = 2000) => (typeof v === "string" && v.trim() ? v.slice(0, max) : undefined);
const httpUrl = (v: unknown) => {
  const s = str(v, 2048);
  return s && /^https?:\/\//i.test(s) ? s : undefined;
};

export function parsePreview(raw: unknown, url: string): RefPreview {
  // Older rows stored the preview as plain display text.
  if (typeof raw === "string" && raw.trim()) {
    const base = fallbackPreview(url);
    return base.type === "link" ? { ...base, title: raw.slice(0, 300) } : base;
  }
  if (!raw || typeof raw !== "object") return fallbackPreview(url);
  const p = raw as Record<string, unknown>;
  if (p.type === "youtube" && typeof p.videoId === "string" && YT_ID.test(p.videoId)) {
    return {
      type: "youtube", videoId: p.videoId,
      startSeconds: typeof p.startSeconds === "number" && p.startSeconds > 0 ? Math.floor(p.startSeconds) : undefined,
      title: str(p.title, 300), channel: str(p.channel, 200),
    };
  }
  if (p.type === "arxiv" && typeof p.arxivId === "string" && ARXIV_ID.test(p.arxivId)) {
    return {
      type: "arxiv", arxivId: p.arxivId,
      title: str(p.title, 500), abstract: str(p.abstract, 5000), published: str(p.published, 40),
      authors: Array.isArray(p.authors) ? p.authors.filter((a): a is string => typeof a === "string").slice(0, 100) : undefined,
    };
  }
  if (p.type === "tweet" && typeof p.tweetId === "string" && /^\d{1,25}$/.test(p.tweetId)) {
    return {
      type: "tweet", tweetId: p.tweetId,
      authorName: str(p.authorName, 200), handle: str(p.handle, 100), text: str(p.text, 2000), date: str(p.date, 60),
    };
  }
  if (p.type === "link") {
    return {
      type: "link",
      title: str(p.title, 300), description: str(p.description, 1000), siteName: str(p.siteName, 200),
      image: httpUrl(p.image), favicon: httpUrl(p.favicon),
      format: p.format === "pdf" ? "pdf" : undefined,
    };
  }
  return fallbackPreview(url);
}

export function parseReferences(raw: unknown): Reference[] {
  if (!Array.isArray(raw)) return [];
  const out: Reference[] = [];
  for (const r of raw as Array<Record<string, unknown>>) {
    if (!r || typeof r !== "object") continue;
    const url = typeof r.url === "string" ? normalizeUrl(r.url) : null;
    if (!url) continue;
    out.push({
      id: typeof r.id === "string" ? r.id : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`,
      url,
      note: str(r.note, 500),
      preview: parsePreview(r.preview, url),
    });
  }
  return out;
}
