"use client";

// Block editor for one node: video, text, whiteboard, quiz, references.
// Blocks render in order as cards; each can move up/down or be deleted.
// Text and references are edited flat: the formatting bar (or the
// references header) is the card's header, and the content sits right
// in the card, no box inside a box.
//
// Video in demo mode: a picked file or a recorded take is saved in this
// browser (IndexedDB, lib/local-video.ts). Live mode uploads go to Mux;
// the upload passthrough is the node id, which the Mux webhook uses to
// store the playback id back on this node.

import dynamic from "next/dynamic";
import { useEffect, useState, type Dispatch, type SetStateAction } from "react";
import { ArrowDown, ArrowUp, Link2, ListChecks, PenLine, PlayCircle, Text as TextIcon, Trash2 } from "lucide-react";
import { IconButton } from "@astryxdesign/core/IconButton";
import { Text } from "@astryxdesign/core/Text";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import Recorder from "@/components/Recorder";
import ReferencesEditor from "@/components/studio/ReferencesEditor";
import { cardUrls } from "@/lib/link-cards";
import { deleteLocalVideo, getLocalVideoUrl, LOCAL_VIDEO_NOTE, saveLocalVideo } from "@/lib/local-video";
import type { RefPreview } from "@/lib/references";
import { newId, type LessonBlock, type NodeContent } from "@/lib/content";

// TLDraw needs the browser; load whiteboard UI client-only.
const WhiteboardEditor = dynamic(() => import("@/components/WhiteboardEditor"), { ssr: false });
const WhiteboardRecorder = dynamic(() => import("@/components/WhiteboardRecorder"), { ssr: false });
// Milkdown (ProseMirror) needs the DOM too.
const MarkdownEditor = dynamic(() => import("@/components/studio/MarkdownEditor"), {
  ssr: false,
  loading: () => <div className="h-40 animate-pulse rounded-2xl bg-skeleton" aria-label="Loading editor" />,
});

export type BlockKind = LessonBlock["kind"];

const KIND_LABEL: Record<BlockKind, string> = { video: "Video", markdown: "Text", whiteboard: "Whiteboard", quiz: "Quiz", references: "References" };
const KIND_ICON: Record<BlockKind, typeof PlayCircle> = { video: PlayCircle, markdown: TextIcon, whiteboard: PenLine, quiz: ListChecks, references: Link2 };
const KIND_HINT: Record<BlockKind, string> = {
  video: "Upload or record",
  markdown: "Formatted text, math, links to other pages",
  whiteboard: "Draw, or record a talk",
  quiz: "Multiple choice check",
  references: "Links with previews",
};
export const BLOCK_KINDS: BlockKind[] = ["markdown", "video", "whiteboard", "quiz", "references"];

export function newBlock(kind: BlockKind): LessonBlock {
  if (kind === "markdown") return { kind, id: newId(), markdown: "" };
  if (kind === "references") return { kind, id: newId(), items: [] };
  if (kind === "quiz") {
    // No correct answer chosen yet (-1): never a silent "Option 1" default.
    return { kind, id: newId(), questions: [{ id: newId(), prompt: "", options: ["", "", "", ""], correct_index: -1, explanation: "" }] };
  }
  return { kind, id: newId() };
}

// Drop stored link-card previews whose card is gone from the text.
function keepUsedPreviews(previews: Record<string, RefPreview> | undefined, markdown: string) {
  if (!previews) return previews;
  const used = cardUrls(markdown);
  const kept = Object.fromEntries(Object.entries(previews).filter(([url]) => used.has(url)));
  return Object.keys(kept).length > 0 ? kept : undefined;
}

export function AddBlockPanel({ onAdd, empty }: { onAdd: (kind: BlockKind) => void; empty: boolean }) {
  // One row of pill buttons, no box around them: blocks above are the cards.
  return (
    <div className="flex flex-col gap-2">
      <span className="text-xs font-bold uppercase tracking-wider text-secondary">{empty ? "Add the first block" : "Add a block"}</span>
      <div className="flex flex-wrap gap-2">
        {BLOCK_KINDS.map((k) => {
          const Icon = KIND_ICON[k];
          return (
            <button
              key={k}
              type="button"
              onClick={() => onAdd(k)}
              title={KIND_HINT[k]}
              className="group inline-flex items-center gap-2 rounded-full border border-border bg-surface py-1.5 pl-1.5 pr-4 text-sm font-semibold text-primary transition hover:border-accent hover:text-accent focus-visible:outline-2 focus-visible:outline-accent"
            >
              <span className="flex h-7 w-7 items-center justify-center rounded-full bg-accent-muted text-accent">
                <Icon className="h-4 w-4" aria-hidden />
              </span>
              {KIND_LABEL[k]}
            </button>
          );
        })}
      </div>
    </div>
  );
}

// Preview of a locally saved take inside the editor (demo mode).
function LocalTakePreview({ videoId, onRemove }: { videoId: string; onRemove: () => void }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    let objectUrl: string | null = null;
    getLocalVideoUrl(videoId)
      .then((u) => {
        if (!cancelled) {
          objectUrl = u;
          setUrl(u);
        }
      })
      .catch(() => {
        if (!cancelled) setUrl(null);
      });
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [videoId]);
  if (!url) return <Text type="supporting">Loading saved take…</Text>;
  return (
    <div className="space-y-2">
      <video src={url} controls className="w-full max-w-2xl rounded-lg" />
      <div>
        <Button label="Remove video" variant="ghost" size="sm" onClick={onRemove} />
      </div>
    </div>
  );
}

async function muxUpload(nodeId: string, body: Blob, setStatus: (s: string) => void) {
  setStatus("Creating upload…");
  const res = await fetch("/api/mux/uploads", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ nodeId }),
  });
  if (!res.ok) throw new Error(`Upload creation failed (${res.status}): ${await res.text()}`);
  const { uploadUrl } = (await res.json()) as { uploadUrl: string; uploadId: string };
  setStatus("Uploading…");
  const put = await fetch(uploadUrl, { method: "PUT", body });
  if (!put.ok) throw new Error(`Upload failed (${put.status})`);
  setStatus("Uploaded. Processing takes a few minutes.");
}

export default function BlockEditor({
  nodeId, demoMode, content, setContent,
}: {
  nodeId: string;
  demoMode: boolean;
  content: NodeContent;
  setContent: Dispatch<SetStateAction<NodeContent>>;
}) {
  const [error, setError] = useState("");
  const [uploadStatus, setUploadStatus] = useState("");
  // Block index in record-whiteboard mode, or null. While open, the
  // inline whiteboard editor is hidden (two editors would fight).
  const [recordingWhiteboard, setRecordingWhiteboard] = useState<number | null>(null);

  const moveBlock = (index: number, dir: -1 | 1) => {
    setContent((c) => {
      const blocks = [...c.blocks];
      const j = index + dir;
      if (j < 0 || j >= blocks.length) return c;
      [blocks[index], blocks[j]] = [blocks[j], blocks[index]];
      return { ...c, blocks };
    });
  };

  const updateBlock = (index: number, patch: Partial<LessonBlock>) => {
    setContent((c) => ({
      ...c,
      blocks: c.blocks.map((b, i) => (i === index ? ({ ...b, ...patch } as LessonBlock) : b)),
    }));
  };

  // Attach a video file or recorded take to this block. Demo mode:
  // saved in this browser (IndexedDB). Live mode: Mux direct upload.
  const attachVideo = async (blockIndex: number, body: Blob) => {
    setError("");
    try {
      if (demoMode) {
        setUploadStatus("Saving video in this browser…");
        const localId = await saveLocalVideo(body);
        updateBlock(blockIndex, { local_video_id: localId });
        setUploadStatus("Video saved in this browser.");
        return;
      }
      await muxUpload(nodeId, body, setUploadStatus);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Upload failed.");
      setUploadStatus("");
    }
  };

  // A whiteboard recording becomes a NEW video block right after the
  // whiteboard it was recorded from, so drawing and talk stay paired.
  const attachWhiteboardTake = async (blockIndex: number, blob: Blob) => {
    setError("");
    try {
      if (demoMode) {
        const localId = await saveLocalVideo(blob);
        setContent((c) => {
          const blocks = [...c.blocks];
          blocks.splice(blockIndex + 1, 0, { kind: "video", id: newId(), local_video_id: localId });
          return { ...c, blocks };
        });
        setUploadStatus("Take saved in this browser as a video block.");
        return;
      }
      // Added first so the webhook finds it empty and fills it.
      setContent((c) => {
        const blocks = [...c.blocks];
        blocks.splice(blockIndex + 1, 0, { kind: "video", id: newId() });
        return { ...c, blocks };
      });
      await muxUpload(nodeId, blob, setUploadStatus);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save the whiteboard take.");
      setUploadStatus("");
    }
  };

  const removeLocalVideo = async (blockIndex: number, localVideoId: string) => {
    try {
      await deleteLocalVideo(localVideoId);
    } catch {
      // The blob may already be gone; clearing the reference is enough.
    }
    updateBlock(blockIndex, { local_video_id: undefined });
  };

  return (
    <div className="flex flex-col gap-4">
      {error && <p className="rounded-xl bg-error-muted px-4 py-3 text-sm text-on-error-muted">{error}</p>}
      {content.blocks.map((block, bi) => {
        const Icon = KIND_ICON[block.kind];
        const controls = (
          <>
            <IconButton label="Move block up" variant="ghost" size="sm" isDisabled={bi === 0} onClick={() => moveBlock(bi, -1)} icon={<ArrowUp className="h-4 w-4" aria-hidden />} />
            <IconButton label="Move block down" variant="ghost" size="sm" isDisabled={bi === content.blocks.length - 1} onClick={() => moveBlock(bi, 1)} icon={<ArrowDown className="h-4 w-4" aria-hidden />} />
            <IconButton
              label="Delete block"
              variant="ghost"
              size="sm"
              onClick={() => setContent((c) => ({ ...c, blocks: c.blocks.filter((_, i) => i !== bi) }))}
              icon={<Trash2 className="h-4 w-4" aria-hidden />}
            />
          </>
        );
        if (block.kind === "references") {
          return (
            <section key={block.id} aria-label="References block" className="rounded-2xl border border-border bg-surface transition focus-within:border-accent">
              <ReferencesEditor block={block} onChange={(patch) => updateBlock(bi, patch)} actions={controls} />
            </section>
          );
        }
        if (block.kind === "markdown") {
          return (
            <section
              key={block.id}
              aria-label="Text block"
              className="rounded-2xl border border-border bg-surface transition focus-within:border-accent focus-within:ring-4 focus-within:ring-accent/15"
            >
              <MarkdownEditor
                nodeId={nodeId}
                label="Text"
                value={block.markdown}
                previews={block.previews}
                onChange={(markdown) =>
                  setContent((c) => ({
                    ...c,
                    blocks: c.blocks.map((b) => (b.id === block.id && b.kind === "markdown" ? { ...b, markdown, previews: keepUsedPreviews(b.previews, markdown) } : b)),
                  }))
                }
                onPreview={(url, preview) =>
                  setContent((c) => ({
                    ...c,
                    blocks: c.blocks.map((b) => (b.id === block.id && b.kind === "markdown" ? { ...b, previews: { ...b.previews, [url]: preview } } : b)),
                  }))
                }
                actions={controls}
              />
            </section>
          );
        }
        return (
          <section key={block.id} aria-label={`${KIND_LABEL[block.kind]} block`} className="overflow-hidden rounded-2xl border border-border bg-surface">
            <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-2">
              <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-accent-muted text-accent">
                <Icon className="h-4 w-4" aria-hidden />
              </span>
              <span className="text-sm font-bold text-primary">{KIND_LABEL[block.kind]}</span>
              <span className="ml-auto flex items-center gap-1">{controls}</span>
            </div>
            <div className="p-4 sm:p-5">
              {block.kind === "video" && (
                <div className="space-y-3">
                  <Input label="Video title" placeholder="Optional" value={block.title ?? ""} onChange={(e) => updateBlock(bi, { title: e.target.value })} />
                  {block.local_video_id ? (
                    <LocalTakePreview videoId={block.local_video_id} onRemove={() => void removeLocalVideo(bi, block.local_video_id!)} />
                  ) : block.mux_playback_id ? (
                    <Text type="supporting">Video attached.</Text>
                  ) : (
                    <Text type="supporting">No video yet. Upload a file or record one.</Text>
                  )}
                  <div className="space-y-2">
                    <div className="text-sm font-semibold text-primary">
                      {block.local_video_id || block.mux_playback_id ? "Replace with a file" : "Upload a file"}
                    </div>
                    <Input type="file" accept="video/*" onChange={(e) => { const f = e.target.files?.[0]; if (f) void attachVideo(bi, f); }} />
                    <Text type="supporting">{demoMode ? LOCAL_VIDEO_NOTE : "Playback appears a few minutes after upload."}</Text>
                  </div>
                  {uploadStatus && <Text type="supporting">{uploadStatus}</Text>}
                  <Recorder nodeId={nodeId} onLocalVideo={demoMode ? (blob) => void attachVideo(bi, blob) : undefined} />
                  <details className="border-t border-border pt-3">
                    <summary className="cursor-pointer text-sm font-semibold text-secondary hover:text-primary">Advanced video settings</summary>
                    <div className="space-y-3 pt-3">
                      <Input label="Video ID (Mux)" value={block.mux_playback_id ?? ""} onChange={(e) => updateBlock(bi, { mux_playback_id: e.target.value })} />
                      <Input label="Asset ID (Mux, optional)" value={block.mux_asset_id ?? ""} onChange={(e) => updateBlock(bi, { mux_asset_id: e.target.value })} />
                      <Input label="Caption file URL (optional)" value={block.caption_track_url ?? ""} onChange={(e) => updateBlock(bi, { caption_track_url: e.target.value })} />
                      <Textarea label="Captions (optional, WebVTT)" rows={6} value={block.caption_text ?? ""} onChange={(e) => updateBlock(bi, { caption_text: e.target.value })} />
                      <Text type="supporting">Captions here stay in this node; they are not sent to Mux.</Text>
                    </div>
                  </details>
                </div>
              )}

              {block.kind === "whiteboard" && (
                <div className="space-y-3">
                  <Input label="Whiteboard title" placeholder="Optional" value={block.title ?? ""} onChange={(e) => updateBlock(bi, { title: e.target.value })} />
                  {recordingWhiteboard === bi ? (
                    <WhiteboardRecorder
                      snapshot={block.snapshot}
                      onSnapshot={(doc) => updateBlock(bi, { snapshot: doc })}
                      onTake={(blob) => void attachWhiteboardTake(bi, blob)}
                      onClose={() => setRecordingWhiteboard(null)}
                    />
                  ) : (
                    <>
                      <WhiteboardEditor key={block.id} snapshot={block.snapshot} onSnapshot={(doc) => updateBlock(bi, { snapshot: doc })} />
                      <div className="flex flex-wrap items-center gap-3">
                        <Button label="Record whiteboard" variant="secondary" size="sm" onClick={() => setRecordingWhiteboard(bi)} />
                        <Text type="supporting">The recording is added as a video right after this block.</Text>
                      </div>
                    </>
                  )}
                </div>
              )}

              {block.kind === "quiz" && (
                <div className="flex flex-col gap-5">
                  <Input label="Quiz title" placeholder="Optional" value={block.title ?? ""} onChange={(e) => updateBlock(bi, { title: e.target.value })} />
                  {block.questions.map((q, qi) => {
                    const setQ = (patch: Partial<typeof q>) =>
                      updateBlock(bi, { questions: block.questions.map((qq, j) => (j === qi ? { ...qq, ...patch } : qq)) });
                    return (
                      // Questions are separated by a rule, not boxed: one card per block, nothing nested.
                      <div key={q.id} className="flex flex-col gap-3 border-t border-border pt-5">
                        <div className="flex items-end gap-2">
                          <div className="flex-1">
                            <Input label={`Question ${qi + 1}`} placeholder="What do you want to check?" value={q.prompt} onChange={(e) => setQ({ prompt: e.target.value })} />
                          </div>
                          {block.questions.length > 1 && (
                            <IconButton
                              label={`Delete question ${qi + 1}`}
                              variant="ghost"
                              size="sm"
                              onClick={() => updateBlock(bi, { questions: block.questions.filter((_, j) => j !== qi) })}
                              icon={<Trash2 className="h-4 w-4" aria-hidden />}
                            />
                          )}
                        </div>
                        <div className="flex flex-col gap-2">
                          <span className="text-sm text-secondary">Answers. Pick the correct one.</span>
                          {q.options.map((opt, oi) => (
                            <div key={oi} className="flex items-center gap-3">
                              <input
                                type="radio"
                                name={`correct-${q.id}`}
                                aria-label={`Answer ${oi + 1} is correct`}
                                checked={q.correct_index === oi}
                                onChange={() => setQ({ correct_index: oi })}
                                className="h-4 w-4 shrink-0 cursor-pointer accent-[var(--color-accent)]"
                              />
                              <div className="flex-1">
                                <Input label={`Answer ${oi + 1}`} isLabelHidden placeholder={`Answer ${oi + 1}`} value={opt} onChange={(e) => setQ({ options: q.options.map((o, k) => (k === oi ? e.target.value : o)) })} />
                              </div>
                            </div>
                          ))}
                          {q.correct_index < 0 && <p className="text-sm font-medium text-warning">Choose the correct answer.</p>}
                        </div>
                        <Input label="Explanation" placeholder="Shown after answering (optional)" value={q.explanation} onChange={(e) => setQ({ explanation: e.target.value })} />
                      </div>
                    );
                  })}
                  <div className="border-t border-border pt-4">
                    <Button
                      label="+ Add question"
                      variant="secondary"
                      size="sm"
                      onClick={() => updateBlock(bi, {
                        questions: [...block.questions, { id: newId(), prompt: "", options: ["", "", "", ""], correct_index: -1, explanation: "" }],
                      })}
                    />
                  </div>
                </div>
              )}
            </div>
          </section>
        );
      })}
    </div>
  );
}
