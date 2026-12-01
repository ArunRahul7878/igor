"use client";

import { useRouter } from "next/navigation";
import MakeClient from "./make-client";

export default function MakePageClient({ aiEnabled }: { aiEnabled: boolean }) {
  const router = useRouter();
  return (
    <MakeClient
      aiEnabled={aiEnabled}
      onNavigateToSheets={() => router.push("/sheets/plan")}
    />
  );
}
