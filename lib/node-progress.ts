// Learner "mark done" state in demo mode (no backend): kept in this
// browser only, keyed by node id. Live mode uses Supabase
// (node_progress, via lib/nodes-api.ts) and never touches this.
// Replaces lib/lesson-progress.ts from the courses/sections/lessons era;
// the key changed with the model, so old lesson ids are not carried over.

const PROGRESS_KEY = "curi-node-progress-v1";

function readAll(): Record<string, boolean> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(PROGRESS_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return {};
    const out: Record<string, boolean> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof v === "boolean") out[k] = v;
    }
    return out;
  } catch {
    return {};
  }
}

export function readLocalNodeProgress(): Record<string, boolean> {
  return readAll();
}

export function readLocalDoneIds(): Set<string> {
  return new Set(
    Object.entries(readAll())
      .filter(([, done]) => done)
      .map(([id]) => id),
  );
}

export function writeLocalNodeDone(nodeId: string, done: boolean): void {
  try {
    const all = readAll();
    if (done) all[nodeId] = true;
    else delete all[nodeId];
    window.localStorage.setItem(PROGRESS_KEY, JSON.stringify(all));
  } catch {
    // Private mode / quota: the toggle still works for this page view.
  }
}
