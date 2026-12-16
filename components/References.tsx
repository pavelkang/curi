"use client";

// References block (learner side) and the shared preview card.
// One card per link, drawn per source: a YouTube thumbnail that turns
// into the player on click, an arXiv paper with authors and abstract,
// an X/Twitter post as text, and an Open Graph card for anything else.
// Remote images load straight from the source with no referrer.

/* eslint-disable @next/next/no-img-element -- remote preview images from arbitrary hosts; next/image needs every host allow-listed */

import { useState } from "react";
import { ArrowUpRight, FileText, Globe, Play } from "lucide-react";
import {
  arxivLinks, displayHost, youtubeEmbed, youtubeThumb,
  type ArxivPreview, type LinkPreview, type Reference, type ReferencesBlock, type TweetPreview, type YouTubePreview,
} from "@/lib/references";
import { cn } from "@/lib/utils";

function Source({ children, icon }: { children: React.ReactNode; icon?: React.ReactNode }) {
  return (
    <span className="flex min-w-0 items-center gap-1.5 text-xs font-semibold text-secondary">
      {icon}
      <span className="truncate">{children}</span>
    </span>
  );
}

function Note({ note }: { note?: string }) {
  if (!note) return null;
  return <p className="border-l-2 border-accent pl-3 text-sm leading-6 text-primary">{note}</p>;
}

const card = "flex flex-col overflow-hidden rounded-2xl border border-border bg-surface";

function YouTubeCard({ item, p }: { item: Reference; p: YouTubePreview }) {
  const [playing, setPlaying] = useState(false);
  return (
    <article className={card}>
      <div className="relative aspect-video bg-black">
        {playing ? (
          <iframe
            src={youtubeEmbed(p.videoId, p.startSeconds)}
            title={p.title ?? "YouTube video"}
            className="absolute inset-0 h-full w-full"
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
            allowFullScreen
          />
        ) : (
          <button type="button" onClick={() => setPlaying(true)} className="group absolute inset-0 h-full w-full" aria-label={`Play ${p.title ?? "video"}`}>
            <img src={youtubeThumb(p.videoId)} alt="" loading="lazy" referrerPolicy="no-referrer" className="h-full w-full object-cover opacity-90 transition group-hover:opacity-100" />
            <span className="absolute left-1/2 top-1/2 flex h-14 w-20 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-2xl bg-[#FF0033] text-white shadow-lg transition group-hover:scale-105">
              <Play className="ml-0.5 h-6 w-6 fill-current" aria-hidden />
            </span>
          </button>
        )}
      </div>
      <div className="flex flex-col gap-2 p-4">
        <Source icon={<span className="h-2 w-2 rounded-full bg-[#FF0033]" aria-hidden />}>YouTube{p.channel ? ` · ${p.channel}` : ""}</Source>
        <a href={item.url} target="_blank" rel="noopener noreferrer" className="font-bold leading-snug text-primary hover:text-accent">
          {p.title ?? "Watch on YouTube"}
        </a>
        <Note note={item.note} />
      </div>
    </article>
  );
}

function authorLine(authors: string[] = []) {
  if (authors.length === 0) return null;
  if (authors.length <= 4) return authors.join(", ");
  return `${authors.slice(0, 3).join(", ")} and ${authors.length - 3} others`;
}

function ArxivCard({ item, p }: { item: Reference; p: ArxivPreview }) {
  const [open, setOpen] = useState(false);
  const links = arxivLinks(p.arxivId);
  const year = p.published?.slice(0, 4);
  return (
    <article className={cn(card, "gap-3 p-5")}>
      <span className="flex items-center gap-2">
        <span className="rounded-md bg-[#B31B1B] px-1.5 py-0.5 text-[11px] font-bold text-white">arXiv</span>
        <Source>{p.arxivId}{year ? ` · ${year}` : ""}</Source>
      </span>
      <a href={links.abs} target="_blank" rel="noopener noreferrer" className="text-lg font-bold leading-snug tracking-tight text-primary hover:text-accent">
        {p.title ?? `arXiv:${p.arxivId}`}
      </a>
      {authorLine(p.authors) && <p className="text-sm text-secondary">{authorLine(p.authors)}</p>}
      {p.abstract && (
        <div className="flex flex-col gap-1">
          <p className={cn("text-sm leading-6 text-primary", !open && "line-clamp-3")}>{p.abstract}</p>
          <button type="button" onClick={() => setOpen((o) => !o)} className="w-fit text-sm font-semibold text-accent hover:underline" aria-expanded={open}>
            {open ? "Show less" : "Read abstract"}
          </button>
        </div>
      )}
      <Note note={item.note} />
      <span className="flex flex-wrap gap-4 pt-1 text-sm font-semibold">
        <a href={links.abs} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-accent hover:underline">
          Abstract page <ArrowUpRight className="h-3.5 w-3.5" aria-hidden />
        </a>
        <a href={links.pdf} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-accent hover:underline">
          PDF <ArrowUpRight className="h-3.5 w-3.5" aria-hidden />
        </a>
      </span>
    </article>
  );
}

function TweetCard({ item, p }: { item: Reference; p: TweetPreview }) {
  const name = p.authorName ?? (p.handle ? `@${p.handle}` : "Post on X");
  return (
    <article className={cn(card, "gap-3 p-5")}>
      <span className="flex items-center gap-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary text-sm font-bold uppercase text-surface" aria-hidden>
          {name.replace(/^@/, "").slice(0, 1)}
        </span>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate font-bold text-primary">{name}</span>
          {p.handle && <span className="truncate text-sm text-secondary">@{p.handle}</span>}
        </span>
        <span className="text-lg font-black text-primary" aria-label="X">𝕏</span>
      </span>
      {p.text ? (
        <p className="whitespace-pre-line text-[15px] leading-6 text-primary">{p.text}</p>
      ) : (
        <p className="text-sm text-secondary">Open the post to read it.</p>
      )}
      <Note note={item.note} />
      <span className="flex items-center justify-between gap-3 text-sm text-secondary">
        <span>{p.date}</span>
        <a href={item.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-semibold text-accent hover:underline">
          View on X <ArrowUpRight className="h-3.5 w-3.5" aria-hidden />
        </a>
      </span>
    </article>
  );
}

function LinkCard({ item, p }: { item: Reference; p: LinkPreview }) {
  const [imgOk, setImgOk] = useState(true);
  const [iconOk, setIconOk] = useState(true);
  const host = displayHost(item.url);
  return (
    <article className={cn(card, "sm:flex-row")}>
      {p.image && imgOk && (
        <a href={item.url} target="_blank" rel="noopener noreferrer" className="block aspect-[1.91/1] shrink-0 border-b border-border bg-[#FBFBFD] sm:aspect-auto sm:w-56 sm:border-b-0 sm:border-r" tabIndex={-1} aria-hidden>
          <img src={p.image} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setImgOk(false)} className="h-full w-full object-cover" />
        </a>
      )}
      <div className="flex min-w-0 flex-1 flex-col gap-2 p-4 sm:p-5">
        <Source
          icon={
            p.format === "pdf" ? <FileText className="h-3.5 w-3.5 shrink-0" aria-hidden />
              : p.favicon && iconOk ? <img src={p.favicon} alt="" referrerPolicy="no-referrer" onError={() => setIconOk(false)} className="h-3.5 w-3.5 shrink-0 rounded-sm" />
                : <Globe className="h-3.5 w-3.5 shrink-0" aria-hidden />
          }
        >
          {p.siteName && p.siteName.toLowerCase() !== host ? `${p.siteName} · ${host}` : host}
          {p.format === "pdf" ? " · PDF" : ""}
        </Source>
        <a href={item.url} target="_blank" rel="noopener noreferrer" className="line-clamp-2 font-bold leading-snug text-primary hover:text-accent">
          {p.title ?? item.url}
        </a>
        {p.description && <p className="line-clamp-2 text-sm leading-6 text-secondary">{p.description}</p>}
        <Note note={item.note} />
      </div>
    </article>
  );
}

export function ReferenceCard({ item }: { item: Reference }) {
  const p = item.preview;
  if (p.type === "youtube") return <YouTubeCard item={item} p={p} />;
  if (p.type === "arxiv") return <ArxivCard item={item} p={p} />;
  if (p.type === "tweet") return <TweetCard item={item} p={p} />;
  return <LinkCard item={item} p={p} />;
}

export default function ReferencesBlockView({ block }: { block: ReferencesBlock }) {
  if (block.items.length === 0) return null;
  return (
    <section className="flex flex-col gap-4" aria-label={block.title ?? "References"}>
      <h2 className="flex items-baseline gap-2 text-xl font-bold tracking-tight text-primary">
        {block.title ?? "References"}
        <span className="text-sm font-semibold text-secondary">{block.items.length}</span>
      </h2>
      <div className="flex flex-col gap-4">
        {block.items.map((item) => <ReferenceCard key={item.id} item={item} />)}
      </div>
    </section>
  );
}
