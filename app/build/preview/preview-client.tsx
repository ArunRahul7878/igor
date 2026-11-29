"use client";

import BuildPage from "../build-page";

/** `/build/preview`: the Blink + button build from the planner, and the 30-second judge path (`?demo=judge`). */
export default function PreviewClient() {
  return <BuildPage id="blink-button" preview />;
}
