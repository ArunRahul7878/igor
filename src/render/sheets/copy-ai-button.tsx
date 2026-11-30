"use client";

import { useEffect, useRef, useState } from "react";

/**
 * Copies plain text to the clipboard using `navigator.clipboard.writeText` first,
 * falling back to an off-screen editable `<textarea>` + `execCommand("copy")` so it
 * works reliably in mobile Safari, Android browsers, and non-HTTPS local previews.
 */
export async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText !== undefined) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to legacy textarea copy (common on iOS Safari / HTTP origins).
  }
  try {
    if (typeof document === "undefined") return false;
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("aria-hidden", "true");
    ta.style.position = "fixed";
    ta.style.top = "0";
    ta.style.left = "0";
    ta.style.width = "2em";
    ta.style.height = "2em";
    ta.style.padding = "0";
    ta.style.border = "none";
    ta.style.outline = "none";
    ta.style.boxShadow = "none";
    ta.style.background = "transparent";
    ta.style.opacity = "0";
    ta.style.fontSize = "16px"; // Prevents iOS Safari auto-zoom on focus
    ta.contentEditable = "true";
    ta.readOnly = false;
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    try {
      ta.setSelectionRange(0, text.length);
    } catch {
      // Some older engines ignore setSelectionRange on detached/hidden elements.
    }
    const ok = document.execCommand("copy");
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

export function CopyAiButton({
  text,
  label = "Copy",
  copiedLabel = "Copied!",
  failedLabel = "Copy failed",
  resetMs = 2000,
  className,
  ariaLabel,
}: {
  text: string;
  label?: string;
  copiedLabel?: string;
  failedLabel?: string;
  resetMs?: number;
  className?: string;
  ariaLabel?: string;
}) {
  const [status, setStatus] = useState<"idle" | "copied" | "failed">("idle");
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) clearTimeout(timerRef.current);
    };
  }, []);

  const handleCopy = async () => {
    const ok = await copyTextToClipboard(text);
    setStatus(ok ? "copied" : "failed");
    if (timerRef.current !== null) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => setStatus("idle"), resetMs);
  };

  return (
    <button
      type="button"
      onClick={handleCopy}
      aria-label={ariaLabel}
      className={className}
    >
      {status === "copied" ? copiedLabel : status === "failed" ? failedLabel : label}
    </button>
  );
}
