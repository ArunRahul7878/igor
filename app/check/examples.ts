/**
 * The example plans offered on /check. Add a plan here (id, title, one line,
 * imported JSON) and it appears as a button. Order is the order on screen.
 */
import plantAlarm from "../../data/plans/examples/plant-alarm.igor.json";
import weatherStation from "../../data/plans/examples/weather-station.igor.json";
import ultrasonic from "../../data/plans/examples/ultrasonic-distance.igor.json";
import ultrasonicNoDivider from "../../data/plans/examples/ultrasonic-no-divider.igor.json";

export interface ExamplePlan {
  id: string;
  title: string;
  description: string;
  plan: unknown;
}

export const EXAMPLES: readonly ExamplePlan[] = [
  {
    id: "plant-alarm",
    title: "Plant alarm",
    description: "Beeps and lights a red LED when the soil is dry. A button silences it for ten minutes.",
    plan: plantAlarm,
  },
  {
    id: "weather-station",
    title: "Desk weather station",
    description: "Shows temperature, humidity and air pressure on a small OLED display.",
    plan: weatherStation,
  },
  {
    id: "ultrasonic-distance",
    title: "Ultrasonic distance",
    description: "Measures distance with an HC-SR04 and lights an LED when something is closer than 20 cm.",
    plan: ultrasonic,
  },
  {
    id: "ultrasonic-no-divider",
    title: "Ultrasonic, no divider",
    description: "Same build with ECHO wired straight to the board. Watch IGOR catch it.",
    plan: ultrasonicNoDivider,
  },
];
