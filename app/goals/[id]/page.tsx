import { Suspense } from "react";
import GoalDetail from "@/components/GoalDetail";

// Server route page (Next 16 + Cache Components): params are a Promise.
// Awaiting them inside a Suspense-boundary child lets the route still
// produce a static shell (the fallback) at prerender time, with the
// per-goal content streaming in after.
async function GoalLoader({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <GoalDetail goalId={id} />;
}

export default function GoalPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  return (
    <Suspense fallback={<p>Loading…</p>}>
      <GoalLoader params={params} />
    </Suspense>
  );
}
