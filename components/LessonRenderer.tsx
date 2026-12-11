"use client";

import dynamic from "next/dynamic";
import type { NodeContent } from "@/lib/content";
import { renderMarkdown } from "@/lib/markdown";
import VideoBlock from "./VideoBlock";
import QuizBlock from "./QuizBlock";
import { Card } from "@/components/ui/card";
import { Text } from "@astryxdesign/core/Text";

// TLDraw needs the browser (canvas, window). Load the whiteboard
// block client-only; a student still sees the drawing, rendered
// read-only from the stored snapshot.
const WhiteboardBlock = dynamic(() => import("./WhiteboardBlock"), { ssr: false });

// Custom node-page renderer. Blocks render in stored order.
// No generic LMS chrome, no locking, no auto-advance. (Name kept from
// the lesson era; studio preview imports it too.)
export default function LessonRenderer({ content }: { content: NodeContent }) {
  if (content.blocks.length === 0) {
    return (
      <Card>
        <Text type="supporting">This page has no blocks yet.</Text>
      </Card>
    );
  }
  return (
    <div className="flex flex-col gap-6">
      {content.blocks.map((block) => {
        if (block.kind === "video") return <VideoBlock key={block.id} block={block} />;
        if (block.kind === "quiz") return <QuizBlock key={block.id} block={block} />;
        if (block.kind === "whiteboard") return <WhiteboardBlock key={block.id} snapshot={block.snapshot} />;
        if (block.kind === "references") {
          // Render-only (decision D8; editor support is a follow-up);
          // live goal nodes already carry these blocks. Only http(s)
          // URLs become links — anything else renders as plain text,
          // so a stored javascript: URL can never become clickable.
          if (block.items.length === 0) return null;
          return (
            <Card key={block.id}>
              <Text weight="semibold">References</Text>
              <ul className="mt-2 flex flex-col gap-2">
                {block.items.map((item) => {
                  let host = "";
                  try {
                    const url = new URL(item.url);
                    if (url.protocol === "http:" || url.protocol === "https:") {
                      host = url.hostname;
                    }
                  } catch {
                    host = "";
                  }
                  return (
                    <li key={item.id} className="text-sm">
                      {host ? (
                        <a
                          href={item.url}
                          target="_blank"
                          rel="noreferrer"
                          className="underline underline-offset-2"
                        >
                          {item.preview || item.url}
                        </a>
                      ) : (
                        <span>{item.preview || item.url}</span>
                      )}
                      {host && item.preview && (
                        <span className="text-secondary"> · {host}</span>
                      )}
                    </li>
                  );
                })}
              </ul>
            </Card>
          );
        }
        return (
          <article
            key={block.id}
            className="markdown-body rounded-lg border border-border bg-surface px-6 py-6 shadow-none sm:px-8"
            // Content is escaped in renderMarkdown; this is the one place
            // we intentionally inject the rendered HTML it produces.
            dangerouslySetInnerHTML={{ __html: renderMarkdown(block.markdown) }}
          />
        );
      })}
    </div>
  );
}
