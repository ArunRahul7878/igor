import type fc from "fast-check";

/**
 * Shared fast-check parameters for property tests.
 * IGOR_PBT_SEED replays a run; IGOR_PBT_RUNS raises (never lowers) the 500-run floor.
 * Verbose output reports the seed when a property fails.
 */
export function fcParams(): fc.Parameters<unknown> {
  const seedText = process.env.IGOR_PBT_SEED;
  const seed = seedText !== undefined && seedText !== "" ? Number(seedText) : undefined;
  const runsText = process.env.IGOR_PBT_RUNS;
  const requestedRuns = runsText !== undefined && runsText !== "" ? Number(runsText) : 500;
  const numRuns = Math.max(500, Number.isFinite(requestedRuns) ? Math.floor(requestedRuns) : 500);
  return {
    numRuns,
    verbose: true,
    ...(seed !== undefined && Number.isInteger(seed) ? { seed } : {}),
  };
}
