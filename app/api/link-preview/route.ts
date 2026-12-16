import { NextResponse } from "next/server";
import { BlockedUrlError, fetchPreview } from "@/lib/link-preview.server";
import { normalizeUrl } from "@/lib/references";
import { requireCreator } from "@/lib/supabase/require-creator";

// POST /api/link-preview { url } → { url, preview }
// Fetches a link's preview on the server (sites block browser reads via
// CORS). Creators only: this fetches arbitrary URLs, so it must not be
// an open proxy. See lib/link-preview.server.ts for the SSRF guard.
export async function POST(req: Request) {
  const auth = await requireCreator();
  if (!auth.ok) return auth.response;

  const body = (await req.json().catch(() => ({}))) as { url?: unknown };
  const url = typeof body.url === "string" ? normalizeUrl(body.url) : null;
  if (!url) return NextResponse.json({ error: "That does not look like a web link." }, { status: 400 });

  try {
    const preview = await fetchPreview(url);
    return NextResponse.json({ url, preview });
  } catch (e) {
    if (e instanceof BlockedUrlError) return NextResponse.json({ error: e.message }, { status: 400 });
    return NextResponse.json({ error: "Could not load a preview." }, { status: 502 });
  }
}
