/**
 * Server side of the home page's "what IGOR does" panel.
 *
 * Checking the example and drawing its sheet takes a few hundred milliseconds,
 * so it is done once, when the site is built: `getHomePanel` is a cached
 * function, `WarmHomePanel` calls it from the page's static part so the build
 * fills the cache, and a visit only reads the kept result. The same goes for
 * looking in the public folder for a recorded demo (`public/demo-loop.mp4`).
 * The panel streams in behind its own Suspense boundary.
 */
import { cacheLife } from "next/cache";
import { baseContext } from "../check/library";
import { findDemoVideo } from "./demo-video";
import { buildHomeDemo } from "./home-demo";
import type { BuiltHomeDemo } from "./home-demo";
import { LoopPanel } from "./loop-panel";
import type { LoopVideo } from "./loop-panel";

export interface HomePanelData {
  /** The panel's words and its sheet, from the real check of the example. Null when the example no longer checks as "fixed". */
  built: BuiltHomeDemo | null;
  /** The recorded demo, when `public/demo-loop.mp4` was there at build time. */
  video: LoopVideo | null;
}

export async function getHomePanel(): Promise<HomePanelData> {
  "use cache";
  // The example, the rules and the public folder only change with a new build, and a new build has its own cache.
  cacheLife("max");
  let built: BuiltHomeDemo | null = null;
  try {
    built = buildHomeDemo(baseContext);
  } catch {
    built = null;
  }
  return { built, video: findDemoVideo() };
}

/** Draws nothing. It sits in the static part of the home page so that the build does the work above. */
export async function WarmHomePanel() {
  await getHomePanel();
  return null;
}

export default async function DemoPanel() {
  const { built, video } = await getHomePanel();
  // No panel is better than a made-up one: without a checked example nothing is shown.
  if (built === null) return null;
  return <LoopPanel demo={built.demo} sheet={built.sheet} video={video} />;
}
