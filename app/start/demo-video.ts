/**
 * Looks for an optional recorded demo, `public/demo-loop.mp4`. Called while the
 * site is built (from the cached `getHomePanel`), when the public folder is on disk.
 * When the file is there the home panel plays it (muted, looping, inline) in
 * place of its four frames; when it is not, the frames are used. A still next
 * to it (`public/demo-loop.jpg`, `.png` or `.webp`) becomes the poster; with
 * no still, a plain built-in poster is shown until the first frame loads.
 */
import { existsSync } from "node:fs";
import { join } from "node:path";
import type { LoopVideo } from "./loop-panel";

const POSTER_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1280 720">' +
  '<rect width="1280" height="720" fill="#151a18"/>' +
  '<text x="640" y="350" text-anchor="middle" font-family="system-ui,sans-serif" font-size="72" font-weight="700" fill="#ebe7db">IGOR</text>' +
  '<text x="640" y="420" text-anchor="middle" font-family="system-ui,sans-serif" font-size="34" fill="#f2b33d">checks it, fixes it, draws your wiring sheets</text>' +
  "</svg>";

/** A poster that needs no file. */
export const BUILT_IN_POSTER = `data:image/svg+xml,${encodeURIComponent(POSTER_SVG)}`;

/** The demo video and its poster, or null when `public/demo-loop.mp4` does not exist. */
export function findDemoVideo(root: string = process.cwd()): LoopVideo | null {
  try {
    if (!existsSync(join(root, "public", "demo-loop.mp4"))) return null;
    let poster = BUILT_IN_POSTER;
    if (existsSync(join(root, "public", "demo-loop.jpg"))) poster = "/demo-loop.jpg";
    else if (existsSync(join(root, "public", "demo-loop.png"))) poster = "/demo-loop.png";
    else if (existsSync(join(root, "public", "demo-loop.webp"))) poster = "/demo-loop.webp";
    return { src: "/demo-loop.mp4", poster };
  } catch {
    return null;
  }
}
