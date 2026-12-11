// Get-started checklist progress, shared by the full checklist
// (TeacherChecklist) and the compact sidebar indicator (StudioShell),
// so the two can never disagree about the count.
//
// Steps 1, 2, 3 and 5 are auto-detected from real Studio state
// (nodes schema: a goal is a node with is_goal, content blocks live
// on the node itself). Step 2 ticks ONLY when a node has a playable
// video — a Mux playback id or a locally saved take — never for an
// empty video block. Step 4 (Preview as learner) is recorded, not
// manual-only: clicking a "Preview as learner" link records it, and
// visiting a learner goal/node page in demo mode records it too (in
// demo mode this browser IS the teacher's browser). The circle toggle
// remains for un-ticking it by hand.
//
// Which node the checklist names: the last-touched node — the one the
// teacher most recently created, renamed, published, or edited
// (localStorage `curi-studio-last-node-v1`, kept in the Studio
// store). An empty just-created draft does not steal the naming from
// a node with real work: the last-touched node WITH content (or
// published) wins. Fallback is the first goal, else the first node.

import { isPlayableVideoBlock, type Node } from "@/lib/content";

export const CHECKLIST_TOTAL = 5;
export const CHECKLIST_STORAGE_KEY = "curi-teacher-checklist-v1";

export type ChecklistSteps = {
  hasGoal: boolean;
  hasPlayableVideo: boolean;
  hasQuiz: boolean;
  previewDone: boolean;
  isPublished: boolean;
};

export function computeChecklistSteps(
  ownNodes: Node[],
  previewDone: boolean,
): ChecklistSteps {
  return {
    hasGoal: ownNodes.some((n) => n.is_goal),
    hasPlayableVideo: ownNodes.some((n) =>
      n.content.blocks.some((b) => b.kind === "video" && isPlayableVideoBlock(b)),
    ),
    hasQuiz: ownNodes.some((n) => n.content.blocks.some((b) => b.kind === "quiz")),
    previewDone,
    isPublished: ownNodes.some((n) => n.published),
  };
}

// The node the checklist names and links to: the last-touched one if
// it still exists, else the first goal, else the first node. When a
// hasContent check is given, an empty just-created draft does not
// steal the naming from a node with real work in it — the
// last-touched node WITH content wins, falling back to the
// last-touched one.
export function relevantNode(
  ownNodes: Node[],
  lastNodeId: string | null,
  hasContent?: (node: Node) => boolean,
): Node | undefined {
  const lastTouched = ownNodes.find((n) => n.id === lastNodeId);
  const fallback = ownNodes.find((n) => n.is_goal) ?? ownNodes[0];
  if (!hasContent) return lastTouched ?? fallback;
  if (lastTouched && hasContent(lastTouched)) return lastTouched;
  return ownNodes.find(hasContent) ?? lastTouched ?? fallback;
}

export function checklistDoneCount(steps: ChecklistSteps): number {
  return [steps.hasGoal, steps.hasPlayableVideo, steps.hasQuiz, steps.previewDone, steps.isPublished].filter(
    Boolean,
  ).length;
}

// The manual step-4 tick, stored in this browser only. Read lazily so
// server rendering never touches window.
export function readPreviewDone(): boolean {
  if (typeof window === "undefined") return false;
  try {
    const raw = window.localStorage.getItem(CHECKLIST_STORAGE_KEY);
    if (!raw) return false;
    const parsed = JSON.parse(raw) as { manual?: { preview?: unknown } };
    return Boolean(parsed.manual?.preview);
  } catch {
    return false;
  }
}

export function writePreviewDone(done: boolean): void {
  try {
    const raw = window.localStorage.getItem(CHECKLIST_STORAGE_KEY);
    const parsed = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
    window.localStorage.setItem(
      CHECKLIST_STORAGE_KEY,
      JSON.stringify({ ...parsed, manual: { preview: done } }),
    );
  } catch {
    // Private mode / quota: the tick still works for this session.
  }
}
