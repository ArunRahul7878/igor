/**
 * The IGOR prompt, taken from `docs/igor-prompt.md` (the doc stays the single
 * source; this file only finds the prompt block in it and fills the site
 * address). Pure.
 */

/** Placeholder in the doc for the deployed site address. */
export const IGOR_URL_PLACEHOLDER = "{{IGOR_URL}}";

/**
 * The text inside the first ```` ```text ```` (or ```` ````text ````) block after
 * the "## The prompt" heading, or null when the doc has no such block.
 */
export function promptFromDoc(markdown: string): string | null {
  const at = markdown.indexOf("## The prompt");
  const from = at === -1 ? markdown : markdown.slice(at);
  const m = /(`{3,})text[^\n]*\n([\s\S]*?)\n\1(?:\s|$)/.exec(from);
  return m === null ? null : m[2];
}

/** The prompt with every placeholder replaced by the site origin (no trailing slash). */
export function fillPromptUrl(prompt: string, origin: string): string {
  const url = origin.replace(/\/+$/, "");
  return prompt.split(IGOR_URL_PLACEHOLDER).join(url);
}
