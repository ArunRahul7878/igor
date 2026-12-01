"use client";

import { useRouter } from "next/navigation";
import HomeClient from "./home-client";

export default function HomePageClient({
  prompt,
  aiEnabled,
}: {
  prompt: string | null;
  aiEnabled: boolean;
}) {
  const router = useRouter();
  return (
    <HomeClient
      prompt={prompt}
      aiEnabled={aiEnabled}
      onNavigateToSheets={() => router.push("/sheets/plan")}
    />
  );
}
