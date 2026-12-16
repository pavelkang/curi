"use client";

import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import type { NodeContent } from "@/lib/content";
import { previewFor, splitLinkCards } from "@/lib/link-cards";
import { renderMarkdown } from "@/lib/markdown";
import type { PageLinkResolver } from "@/lib/page-links";
import VideoBlock from "./VideoBlock";
import QuizBlock from "./QuizBlock";
import ReferencesBlockView, { ReferenceCard } from "./References";
import { Card } from "@/components/ui/card";
import { Text } from "@astryxdesign/core/Text";

// TLDraw needs the browser (canvas, window). Load the whiteboard
// block client-only; a student still sees the drawing, rendered
// read-only from the stored snapshot.
const WhiteboardBlock = dynamic(() => import("./WhiteboardBlock"), { ssr: false });

// Custom node-page renderer. Blocks render in stored order.
// No generic LMS chrome, no locking, no auto-advance. (Name kept from
// the lesson era.) `pageLink` resolves links to other pages written in
// text blocks (lib/page-links.ts); without it they show as plain text.
export default function LessonRenderer({ content, pageLink }: { content: NodeContent; pageLink?: PageLinkResolver }) {
  const router = useRouter();
  if (content.blocks.length === 0) {
    return (
      <Card>
        <Text type="supporting">This page has no blocks yet.</Text>
      </Card>
    );
  }
  return (
    <div
      className="flex flex-col gap-8"
      // Page links live in injected HTML: navigate client-side.
      onClick={(e) => {
        const a = (e.target as HTMLElement).closest?.("a[data-page-link]");
        if (!a || e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
        e.preventDefault();
        router.push(a.getAttribute("href") ?? "/");
      }}
    >
      {content.blocks.map((block) => {
        if (block.kind === "video") return <VideoBlock key={block.id} block={block} />;
        if (block.kind === "quiz") return <QuizBlock key={block.id} block={block} />;
        if (block.kind === "whiteboard") return <WhiteboardBlock key={block.id} snapshot={block.snapshot} />;
        if (block.kind === "references") return <ReferencesBlockView key={block.id} block={block} />;
        // Text, with link cards (a URL alone on its line) drawn as rich
        // previews from the previews stored on the block.
        return (
          <article
            key={block.id}
            className="flex flex-col gap-5 rounded-lg border border-border bg-surface px-6 py-6 shadow-none sm:px-8"
          >
            {splitLinkCards(block.markdown).map((seg, i) =>
              seg.kind === "card" ? (
                <ReferenceCard key={`card-${i}`} item={{ id: seg.url, url: seg.url, preview: previewFor(block.previews, seg.url) }} />
              ) : (
                <div
                  key={`md-${i}`}
                  className="markdown-body"
                  // Content is escaped in renderMarkdown; this is the one place
                  // we intentionally inject the rendered HTML it produces.
                  dangerouslySetInnerHTML={{ __html: renderMarkdown(seg.text, { pageLink }) }}
                />
              ),
            )}
          </article>
        );
      })}
    </div>
  );
}
