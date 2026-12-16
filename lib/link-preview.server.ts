import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import {
  classifyUrl, fallbackPreview,
  type ArxivPreview, type LinkPreview, type RefPreview, type TweetPreview, type YouTubePreview,
} from "@/lib/references";

// Server-side link previews for the References block.
//
// The browser cannot read other sites (CORS), so the Studio asks
// /api/link-preview, which calls fetchPreview() here:
//   YouTube → oEmbed (title, channel); thumbnail comes from i.ytimg.com
//   arXiv   → the arXiv export API (title, authors, abstract, date)
//   X/Twitter → publish.twitter.com oEmbed (text, author, date)
//   anything else → the page's Open Graph / Twitter-card tags, then
//     JSON-LD, oEmbed discovery, <title>/<h1>, the first sizeable image
//     and the best declared icon. A bot-wall page ("Just a moment…") is
//     not taken as the page: the link falls back to a plain card.
// Every failure degrades to fallbackPreview(url); nothing throws to the
// caller for an unreachable or odd site.
//
// SSRF guard: this fetches URLs typed by users, so safeFetch() only
// allows http(s) on ports 80/443, resolves the host and refuses
// private, loopback, link-local and other non-public addresses, checks
// again on every redirect (at most 4), times out after 6 s and reads at
// most 1.5 MB. Known gap: the address is checked before the request,
// not pinned for it, so a DNS-rebinding host could still switch
// addresses in between. The route is limited to signed-in creators.

const UA = "Mozilla/5.0 (compatible; CuriLinkPreview/1.0)";
const TIMEOUT_MS = 6000;
const MAX_BYTES = 1_500_000;

function privateV4(ip: string): boolean {
  const [a, b] = ip.split(".").map(Number);
  return (
    a === 0 || a === 10 || a === 127 ||
    (a === 100 && b >= 64 && b <= 127) || // CGNAT
    (a === 169 && b === 254) || // link-local, cloud metadata
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 192 && b === 0) ||
    (a === 198 && (b === 18 || b === 19)) ||
    a >= 224 // multicast, reserved, broadcast
  );
}

function privateAddress(ip: string): boolean {
  if (isIP(ip) === 4) return privateV4(ip);
  const v6 = ip.toLowerCase();
  const mapped = v6.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return privateV4(mapped[1]);
  return (
    v6 === "::" || v6 === "::1" ||
    v6.startsWith("fc") || v6.startsWith("fd") || // unique local
    v6.startsWith("fe8") || v6.startsWith("fe9") || v6.startsWith("fea") || v6.startsWith("feb") || // link-local
    v6.startsWith("ff") // multicast
  );
}

export class BlockedUrlError extends Error {}

async function assertPublic(u: URL) {
  if (u.protocol !== "http:" && u.protocol !== "https:") throw new BlockedUrlError("Only http and https links are supported.");
  if (u.port && u.port !== "80" && u.port !== "443") throw new BlockedUrlError("Links on custom ports are not supported.");
  if (u.username || u.password) throw new BlockedUrlError("Links with credentials are not supported.");
  const hostname = u.hostname.replace(/^\[|\]$/g, "");
  if (hostname === "localhost" || hostname.endsWith(".localhost") || hostname.endsWith(".local") || hostname.endsWith(".internal")) {
    throw new BlockedUrlError("That address is not public.");
  }
  const addrs = isIP(hostname) ? [{ address: hostname }] : await lookup(hostname, { all: true });
  if (addrs.length === 0 || addrs.some((a) => privateAddress(a.address))) throw new BlockedUrlError("That address is not public.");
}

type Fetched = { url: string; status: number; contentType: string; body: string };

export async function safeFetch(rawUrl: string, accept = "text/html,application/xhtml+xml;q=0.9,*/*;q=0.5"): Promise<Fetched> {
  let url = new URL(rawUrl);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    for (let hop = 0; hop <= 4; hop++) {
      await assertPublic(url);
      const res = await fetch(url, {
        redirect: "manual",
        signal: controller.signal,
        headers: { "user-agent": UA, accept, "accept-language": "en;q=0.9,*;q=0.5" },
      });
      if (res.status >= 300 && res.status < 400 && res.headers.get("location")) {
        url = new URL(res.headers.get("location")!, url);
        await res.body?.cancel();
        continue;
      }
      const contentType = res.headers.get("content-type") ?? "";
      // Only read text we can parse; a PDF or image just reports its type.
      if (!/text\/|json|xml|html/i.test(contentType)) {
        await res.body?.cancel();
        return { url: url.toString(), status: res.status, contentType, body: "" };
      }
      return { url: url.toString(), status: res.status, contentType, body: await readCapped(res) };
    }
    throw new Error("Too many redirects.");
  } finally {
    clearTimeout(timer);
  }
}

async function readCapped(res: Response): Promise<string> {
  if (!res.body) return "";
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (total < MAX_BYTES) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    total += value.byteLength;
  }
  await reader.cancel().catch(() => {});
  const buf = new Uint8Array(Math.min(total, MAX_BYTES));
  let off = 0;
  for (const c of chunks) {
    const take = Math.min(c.byteLength, buf.length - off);
    buf.set(c.subarray(0, take), off);
    off += take;
    if (off >= buf.length) break;
  }
  return new TextDecoder("utf-8", { fatal: false }).decode(buf);
}

// ---------------------------------------------------------------------------
// HTML helpers (regex over the <head>; no DOM on the server)

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", mdash: "—", ndash: "–", hellip: "…", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“" };

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const code = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

const clean = (s: string | undefined, max: number) => {
  if (!s) return undefined;
  const t = decodeEntities(s.replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();
  return t ? (t.length > max ? `${t.slice(0, max - 1)}…` : t) : undefined;
};

function attrs(tag: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of tag.matchAll(/([a-zA-Z:_-]+)\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/g)) {
    out[m[1].toLowerCase()] = m[3] ?? m[4] ?? m[5] ?? "";
  }
  return out;
}

function absolute(href: string | undefined, base: string): string | undefined {
  if (!href) return undefined;
  try {
    const u = new URL(decodeEntities(href.trim()), base);
    return u.protocol === "http:" || u.protocol === "https:" ? u.toString() : undefined;
  } catch {
    return undefined;
  }
}

type JsonLd = { headline?: string; name?: string; description?: string; image?: string; publisher?: string };

function ldImage(v: unknown): string | undefined {
  if (typeof v === "string") return v;
  if (Array.isArray(v)) return ldImage(v[0]);
  if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    return ldImage(o.url ?? o.contentUrl);
  }
  return undefined;
}

// The most useful JSON-LD object on the page (an article, post, product,
// video… rather than a breadcrumb list or the site itself).
function parseJsonLd(html: string): JsonLd {
  const found: Record<string, unknown>[] = [];
  for (const m of html.matchAll(/<script\b[^>]*type\s*=\s*["']?application\/ld\+json["']?[^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const queue: unknown[] = [JSON.parse(m[1].trim()) as unknown];
      while (queue.length > 0 && found.length < 50) {
        const item = queue.shift();
        if (Array.isArray(item)) queue.push(...item);
        else if (item && typeof item === "object") {
          const o = item as Record<string, unknown>;
          found.push(o);
          if (Array.isArray(o["@graph"])) queue.push(...(o["@graph"] as unknown[]));
        }
      }
    } catch {
      // malformed JSON-LD is common; skip it
    }
  }
  const typeOf = (o: Record<string, unknown>) => String(Array.isArray(o["@type"]) ? o["@type"][0] : o["@type"] ?? "");
  const skip = /^(BreadcrumbList|WebSite|Organization|SearchAction|SiteNavigationElement|ImageObject|Person)$/;
  const best = found.find((o) => !skip.test(typeOf(o)) && (o.headline || o.name)) ?? found.find((o) => o.headline || o.name);
  if (!best) return {};
  const publisher = best.publisher as Record<string, unknown> | undefined;
  return {
    headline: typeof best.headline === "string" ? best.headline : undefined,
    name: typeof best.name === "string" ? best.name : undefined,
    description: typeof best.description === "string" ? best.description : undefined,
    image: ldImage(best.image ?? best.thumbnailUrl),
    publisher: typeof publisher?.name === "string" ? publisher.name : undefined,
  };
}

// First content image that is likely a picture, not a logo or pixel.
function firstBodyImage(html: string, pageUrl: string): string | undefined {
  const bodyStart = html.search(/<body\b/i);
  const body = html.slice(bodyStart > 0 ? bodyStart : 0);
  for (const m of body.matchAll(/<img\b[^>]*>/gi)) {
    const a = attrs(m[0]);
    const src = a.src ?? a["data-src"] ?? a.srcset?.split(/[\s,]+/)[0];
    if (!src || /^data:/i.test(src) || /\.svg(\?|$)/i.test(src)) continue;
    if (/(logo|icon|sprite|pixel|avatar|badge|spacer|tracking|emoji)/i.test(`${src} ${a.class ?? ""} ${a.alt ?? ""}`)) continue;
    const w = Number(a.width);
    const h = Number(a.height);
    if ((w && w < 200) || (h && h < 120)) continue;
    const abs = absolute(src, pageUrl);
    if (abs) return abs;
  }
  return undefined;
}

// Bot walls and consent screens: their tags describe the wall, not the
// page, so they must not become the preview.
export function isInterstitial(html: string): boolean {
  const title = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]?.trim().toLowerCase() ?? "";
  return /^(just a moment|attention required|access denied|are you a robot|please wait|security check|verifying you are human|one more step)/.test(title);
}

export type ParsedPage = { preview: LinkPreview; oembedUrl?: string };

export function parsePage(html: string, pageUrl: string): ParsedPage {
  const headEnd = html.search(/<\/head>/i);
  const head = html.slice(0, headEnd > 0 ? headEnd : 300_000);
  const meta: Record<string, string> = {};
  for (const m of head.matchAll(/<meta\b[^>]*>/gi)) {
    const a = attrs(m[0]);
    const key = (a.property ?? a.name ?? a.itemprop ?? "").toLowerCase();
    if (key && a.content !== undefined && meta[key] === undefined) meta[key] = a.content;
  }
  // Icons: prefer the largest declared; apple-touch-icon over favicon.
  let favicon: string | undefined;
  let faviconScore = -1;
  let imageSrc: string | undefined;
  let oembedUrl: string | undefined;
  for (const m of head.matchAll(/<link\b[^>]*>/gi)) {
    const a = attrs(m[0]);
    const rel = (a.rel ?? "").toLowerCase();
    if (/\bicon\b/.test(rel) && a.href) {
      const size = Number((a.sizes ?? "").match(/(\d+)x\d+/)?.[1] ?? 0);
      const score = size || (/apple-touch-icon/.test(rel) ? 180 : /\.svg/i.test(a.href) ? 64 : 16);
      if (score > faviconScore) {
        faviconScore = score;
        favicon = absolute(a.href, pageUrl);
      }
    }
    if (rel === "image_src" && a.href) imageSrc = absolute(a.href, pageUrl);
    if (/alternate/.test(rel) && /application\/json\+oembed/i.test(a.type ?? "") && a.href) oembedUrl = absolute(a.href, pageUrl);
  }
  if (!favicon) {
    try {
      favicon = new URL("/favicon.ico", pageUrl).toString();
    } catch {
      // ignore
    }
  }
  const ld = parseJsonLd(html);
  const titleTag = head.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1];
  const h1 = html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i)?.[1];
  const preview: LinkPreview = {
    type: "link",
    title: clean(meta["og:title"] ?? meta["twitter:title"] ?? ld.headline ?? ld.name ?? titleTag ?? h1, 300),
    description: clean(meta["og:description"] ?? meta["twitter:description"] ?? meta["description"] ?? ld.description, 400),
    image:
      absolute(
        meta["og:image:secure_url"] ?? meta["og:image"] ?? meta["og:image:url"] ?? meta["twitter:image"] ?? meta["twitter:image:src"] ?? ld.image,
        pageUrl,
      ) ?? imageSrc ?? firstBodyImage(html, pageUrl),
    siteName: clean(meta["og:site_name"] ?? meta["application-name"] ?? meta["apple-mobile-web-app-title"] ?? ld.publisher, 120),
    favicon,
  };
  return { preview, oembedUrl };
}

export function parseHtmlPreview(html: string, pageUrl: string): LinkPreview {
  return parsePage(html, pageUrl).preview;
}

// ---------------------------------------------------------------------------
// Per-source fetchers

async function youtube(base: YouTubePreview): Promise<YouTubePreview> {
  const watch = `https://www.youtube.com/watch?v=${base.videoId}`;
  const res = await safeFetch(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(watch)}`, "application/json");
  if (res.status !== 200) return base;
  const j = JSON.parse(res.body) as { title?: string; author_name?: string };
  return { ...base, title: clean(j.title, 300), channel: clean(j.author_name, 200) };
}

export function parseArxivAtom(xml: string, arxivId: string): ArxivPreview {
  const entry = xml.match(/<entry>([\s\S]*?)<\/entry>/)?.[1] ?? "";
  const tag = (name: string) => entry.match(new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`))?.[1];
  const authors = [...entry.matchAll(/<author>\s*<name>([\s\S]*?)<\/name>/g)].map((m) => clean(m[1], 120)).filter((a): a is string => Boolean(a));
  const title = clean(tag("title"), 500);
  // The API answers an unknown id with an "Error" entry.
  if (!title || title === "Error") return { type: "arxiv", arxivId };
  return {
    type: "arxiv",
    arxivId,
    title,
    authors,
    abstract: clean(tag("summary"), 5000),
    published: tag("published")?.trim().slice(0, 10),
  };
}

async function arxiv(arxivId: string): Promise<ArxivPreview> {
  const res = await safeFetch(`https://export.arxiv.org/api/query?id_list=${encodeURIComponent(arxivId)}`, "application/atom+xml");
  if (res.status !== 200) return { type: "arxiv", arxivId };
  return parseArxivAtom(res.body, arxivId);
}

export function parseTweetOembed(j: { html?: string; author_name?: string; author_url?: string }, tweetId: string): TweetPreview {
  const html = j.html ?? "";
  const p = html.match(/<p[^>]*>([\s\S]*?)<\/p>/)?.[1] ?? "";
  // Keep line breaks, drop the trailing pic.twitter.com / t.co media link text.
  const text = decodeEntities(
    p.replace(/<br\s*\/?>/gi, "\n").replace(/<a [^>]*>(pic\.twitter\.com\/\w+)<\/a>/gi, "").replace(/<[^>]+>/g, ""),
  ).replace(/[ \t]+/g, " ").trim();
  const after = html.slice(html.indexOf("</p>") + 4);
  const byline = decodeEntities(after.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim(); // "— Name (@handle) March 21, 2006"
  const handle = byline.match(/\(@(\w{1,30})\)/)?.[1] ?? j.author_url?.match(/(?:twitter|x)\.com\/(\w{1,30})/)?.[1];
  const date = byline.match(/\)\s*(.+)$/)?.[1]?.trim();
  return {
    type: "tweet",
    tweetId,
    authorName: clean(j.author_name, 200),
    handle,
    text: text ? text.slice(0, 2000) : undefined,
    date: date ? date.slice(0, 60) : undefined,
  };
}

async function tweet(url: string, tweetId: string): Promise<TweetPreview> {
  // oEmbed wants a twitter.com or x.com status URL.
  const canonical = url.replace(/^https?:\/\/(www\.|mobile\.)?(x|twitter|fxtwitter|vxtwitter|fixupx)\.com/i, "https://twitter.com");
  const res = await safeFetch(
    `https://publish.twitter.com/oembed?omit_script=1&dnt=true&url=${encodeURIComponent(canonical)}`,
    "application/json",
  );
  if (res.status !== 200) return { type: "tweet", tweetId };
  return parseTweetOembed(JSON.parse(res.body), tweetId);
}

// Fill gaps from the page's own oEmbed endpoint (title, thumbnail).
async function withOembed(p: LinkPreview, oembedUrl: string): Promise<LinkPreview> {
  try {
    const res = await safeFetch(oembedUrl, "application/json");
    if (res.status !== 200) return p;
    const j = JSON.parse(res.body) as { title?: string; thumbnail_url?: string; author_name?: string; provider_name?: string };
    return {
      ...p,
      title: p.title ?? clean(j.title, 300),
      image: p.image ?? absolute(j.thumbnail_url, oembedUrl),
      siteName: p.siteName ?? clean(j.provider_name, 120),
      description: p.description ?? (j.author_name ? clean(`By ${j.author_name}`, 400) : undefined),
    };
  } catch {
    return p;
  }
}

async function page(url: string): Promise<LinkPreview> {
  const base = fallbackPreview(url) as LinkPreview;
  const res = await safeFetch(url);
  if (/application\/pdf/i.test(res.contentType)) {
    const name = decodeURIComponent(new URL(res.url).pathname.split("/").pop() ?? "").replace(/\.pdf$/i, "");
    return { ...base, title: name || undefined, format: "pdf" };
  }
  if (/^image\//i.test(res.contentType)) return { ...base, image: res.url };
  if (!/html/i.test(res.contentType) || !res.body || isInterstitial(res.body)) return base;
  const parsed = parsePage(res.body, res.url);
  // Some sites answer 4xx yet still send their share tags.
  if (res.status >= 400 && !parsed.preview.title) return base;
  let preview = parsed.preview;
  if (parsed.oembedUrl && (!preview.title || !preview.image)) preview = await withOembed(preview, parsed.oembedUrl);
  return { ...preview, siteName: preview.siteName ?? base.siteName };
}

export async function fetchPreview(url: string): Promise<RefPreview> {
  const kind = classifyUrl(url);
  try {
    if (kind.type === "youtube") return await youtube(kind);
    if (kind.type === "arxiv") return await arxiv(kind.arxivId);
    if (kind.type === "tweet") return await tweet(url, kind.tweetId);
    return await page(url);
  } catch (e) {
    if (e instanceof BlockedUrlError) throw e;
    return fallbackPreview(url);
  }
}
