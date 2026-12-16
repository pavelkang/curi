import { NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase/server";

// Guard for API routes that spend money or fetch on the server
// (Mux uploads and tracks, link previews): the caller must be signed in
// with creator access. Returns the user's Supabase client (RLS applies)
// or a ready-made error response.
export async function requireCreator(): Promise<
  | { ok: true; supabase: Awaited<ReturnType<typeof createServerSupabaseClient>>; userId: string }
  | { ok: false; response: NextResponse }
> {
  const supabase = await createServerSupabaseClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false, response: NextResponse.json({ error: "Sign in first." }, { status: 401 }) };
  const { data: profile } = await supabase.from("profiles").select("is_creator").eq("id", user.id).single();
  if (!profile?.is_creator) {
    return { ok: false, response: NextResponse.json({ error: "This needs creator access." }, { status: 403 }) };
  }
  return { ok: true, supabase, userId: user.id };
}

// True when this user created the node. (RLS alone is not enough here:
// anyone can read a published node.)
export async function ownsNode(
  supabase: Awaited<ReturnType<typeof createServerSupabaseClient>>,
  userId: string,
  nodeId: string,
): Promise<boolean> {
  const { data } = await supabase
    .from("nodes")
    .select("id")
    .eq("id", nodeId)
    .eq("creator_id", userId)
    .maybeSingle();
  return Boolean(data);
}
