/**
 * Hosted AI route at POST /api/ai. POST only; all logic lives in handler.ts and src/ai.
 */
import { createAiRouteHandler } from "./handler";

export const maxDuration = 60;

const handler = createAiRouteHandler();

export { handler as POST };
