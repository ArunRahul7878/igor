"use client";

/**
 * Hands the one-file Arduino sketch to the browser as a download. The file is built
 * in the browser from text the page already has: no server route, no package.
 */
export function downloadSketchFile(fileName: string, text: string): void {
  const blob = new Blob([text], { type: "text/plain" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.rel = "noopener";
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  // Keep the Blob URL alive long enough for mobile browsers to hand off the download.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** The quiet line the sheets page shows in place of the button when IGOR cannot write the sketch. */
export function sketchFallbackLine(reason: string): string {
  return `IGOR cannot write a sketch for this plan: ${reason}. Use Copy for AI and ask your coding AI.`;
}
