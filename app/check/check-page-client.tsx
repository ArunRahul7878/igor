"use client";

import { useRouter } from "next/navigation";
import PasteFlow from "./paste-flow";

export default function CheckPageClient({
  prompt,
  aiEnabled,
}: {
  prompt: string | null;
  aiEnabled: boolean;
}) {
  const router = useRouter();
  return (
    <PasteFlow
      prompt={prompt}
      aiEnabled={aiEnabled}
      onNavigateToSheets={() => router.push("/sheets/plan")}
    />
  );
}
