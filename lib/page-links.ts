// Links from a text block to another page (a node), written in Markdown
// as an ordinary link to `/nodes/<id>`: `[gradient descent](/nodes/<id>)`.
// The target names the page, not a goal, so the same text works in
// every goal that uses it. The learner view (lib/markdown.ts) turns it
// into a link to that page (within the goal being read, when it is on
// that goal's path), or plain text when the reader cannot open it. Linking a page from the
// Studio editor also makes it a prerequisite (components/studio/MarkdownEditor.tsx).

export const pageLinkHref = (id: string) => `/nodes/${id}`;

export function pageLinkId(href: string | null | undefined): string | null {
  const m = /^\/nodes\/([0-9A-Za-z-]+)\/?$/.exec((href ?? "").trim());
  return m ? m[1] : null;
}

// Where a page link goes for this reader, or null to show plain text.
export type PageLinkResolver = (id: string) => { href: string; done?: boolean } | null;

// Resolver for learner pages: a page the reader can see links to its
// node page, keeping `?goal=` when the page is on that goal's path.
export function pageLinkResolver(opts: {
  visible: (id: string) => boolean;
  onGoalPath?: (id: string) => boolean;
  goalId?: string | null;
  done?: (id: string) => boolean;
}): PageLinkResolver {
  return (id) => {
    if (!opts.visible(id)) return null;
    const inGoal = opts.goalId && opts.onGoalPath?.(id);
    return {
      href: inGoal ? `/nodes/${id}?goal=${opts.goalId}` : `/nodes/${id}`,
      done: opts.done?.(id),
    };
  };
}
