import { Suspense } from "react";
import NodeDetail from "@/components/NodeDetail";

// Server route page (Next 16 + Cache Components): params are a Promise.
// NodeDetail reads the ?goal= context via useSearchParams, which needs
// this Suspense boundary at prerender time.
async function NodeLoader({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <NodeDetail nodeId={id} />;
}

export default function NodePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  return (
    <Suspense fallback={<p>Loading…</p>}>
      <NodeLoader params={params} />
    </Suspense>
  );
}
