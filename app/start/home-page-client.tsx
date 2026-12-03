"use client";

import { useRouter } from "next/navigation";
import type { ReactNode } from "react";
import HomeClient from "./home-client";

export default function HomePageClient({
  prompt,
  aiEnabled,
  demoPanel,
}: {
  prompt: string | null;
  aiEnabled: boolean;
  demoPanel?: ReactNode;
}) {
  const router = useRouter();
  return (
    <HomeClient
      prompt={prompt}
      aiEnabled={aiEnabled}
      demoPanel={demoPanel}
      onNavigateToSheets={() => router.push("/sheets/plan")}
    />
  );
}
