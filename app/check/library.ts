/**
 * The part library and schema validator for the browser, built from the JSON in
 * data/ at build time through static imports. No file access at runtime.
 */
import { createSchemaValidator, loadLibrary } from "../../src/parts";
import type { NamedDocument, SchemaSources } from "../../src/parts";
import type { RuleContext } from "../../src/rules";

import common from "../../data/schemas/common.schema.json";
import partCardSchema from "../../data/schemas/part-card.schema.json";
import boardProfileSchema from "../../data/schemas/board-profile.schema.json";
import recipeSchema from "../../data/schemas/recipe.schema.json";
import igorPlanSchema from "../../data/schemas/igor-plan.schema.json";
import buildGuideSchema from "../../data/schemas/build-guide.schema.json";

import esp32 from "../../data/boards/esp32-devkit-v1-30pin.json";

import activeBuzzer from "../../data/parts/active-buzzer.json";
import bme280 from "../../data/parts/bme280.json";
import hcSr04 from "../../data/parts/hc-sr04.json";
import hx711 from "../../data/parts/hx711.json";
import led5mm from "../../data/parts/led-5mm.json";
import loadCell from "../../data/parts/load-cell-4wire.json";
import pushButton from "../../data/parts/push-button.json";
import resistor from "../../data/parts/resistor.json";
import sg90 from "../../data/parts/sg90.json";
import soilMoisture from "../../data/parts/soil-moisture-capacitive.json";
import ssd1306 from "../../data/parts/ssd1306-oled-i2c.json";

import buzzerRecipe from "../../data/recipes/buzzer-module-low-trigger.json";
import hx711Recipe from "../../data/recipes/hx711.json";

const doc = (fileName: string, json: unknown): NamedDocument => ({ fileName, json });

const schemas: SchemaSources = {
  common,
  partCard: partCardSchema,
  boardProfile: boardProfileSchema,
  recipe: recipeSchema,
  igorPlan: igorPlanSchema,
  buildGuide: buildGuideSchema,
};

const loaded = loadLibrary({
  schemas,
  boardProfiles: [doc("esp32-devkit-v1-30pin.json", esp32)],
  partCards: [
    doc("active-buzzer.json", activeBuzzer),
    doc("bme280.json", bme280),
    doc("hc-sr04.json", hcSr04),
    doc("hx711.json", hx711),
    doc("led-5mm.json", led5mm),
    doc("load-cell-4wire.json", loadCell),
    doc("push-button.json", pushButton),
    doc("resistor.json", resistor),
    doc("sg90.json", sg90),
    doc("soil-moisture-capacitive.json", soilMoisture),
    doc("ssd1306-oled-i2c.json", ssd1306),
  ],
  recipes: [
    doc("buzzer-module-low-trigger.json", buzzerRecipe),
    doc("hx711.json", hx711Recipe),
  ],
});

export const context: RuleContext = {
  library: loaded.library,
  validator: createSchemaValidator(schemas),
};
