/**
 * The one example the home page proves itself with: an AI wired a 5 V sensor's
 * Echo pin straight to a 3.3 V board pin. Kept in its own small file so the
 * home box can link to it without importing the checker.
 */
export const DEMO_EXAMPLE_ID = "ultrasonic-no-divider";

/** Where "See IGOR fix an AI's wiring mistake" goes: the example's wiring sheets, with the strip saying what IGOR fixed. */
export const DEMO_SHEETS_HREF = `/sheets/${DEMO_EXAMPLE_ID}`;

/** What a person could have typed to get this example. The only line in the home panel no checker wrote. */
export const DEMO_SENTENCE = "A distance alarm with an ultrasonic sensor and an LED";
