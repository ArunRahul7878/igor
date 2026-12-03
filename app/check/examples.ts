/**
 * The example plans offered on /check. Add a plan here (id, title, one line,
 * imported JSON) and it appears as a button. Order is the order on screen.
 */
import motionAlarm from "../../data/plans/examples/motion-alarm.igor.json";
import waterLevelAlarm from "../../data/plans/examples/water-level-alarm.igor.json";
import nightLight from "../../data/plans/examples/night-light.igor.json";
import plantAlarm from "../../data/plans/examples/plant-alarm.igor.json";
import weatherStation from "../../data/plans/examples/weather-station.igor.json";
import ultrasonic from "../../data/plans/examples/ultrasonic-distance.igor.json";
import ultrasonicNoDivider from "../../data/plans/examples/ultrasonic-no-divider.igor.json";
import blinkButton from "../../data/plans/examples/blink-button.igor.json";
import servoPot from "../../data/plans/examples/servo-pot.igor.json";
import loadcellScale from "../../data/plans/examples/loadcell-scale.igor.json";
import dualMpu6050 from "../../data/plans/examples/dual-mpu6050.igor.json";
import tiltLight from "../../data/plans/examples/tilt-light.igor.json";

export interface ExamplePlan {
  id: string;
  title: string;
  description: string;
  plan: unknown;
}

export const EXAMPLES: readonly ExamplePlan[] = [
  {
    id: "motion-alarm",
    title: "Motion alarm",
    description: "Beeps and lights a red LED when someone moves in front of a PIR sensor.",
    plan: motionAlarm,
  },
  {
    id: "water-level-alarm",
    title: "Water level alarm",
    description: "Beeps when there is no water at the sensor and lights a red LED while there is water.",
    plan: waterLevelAlarm,
  },
  {
    id: "night-light",
    title: "Night light",
    description: "Lights a red LED automatically when the room gets dark.",
    plan: nightLight,
  },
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
  {
    id: "blink-button",
    title: "LED + button",
    description: "An LED that lights while you hold a push button. The LED has no resistor.",
    plan: blinkButton,
  },
  {
    id: "servo-pot",
    title: "Servo on a knob",
    description: "An SG90 servo that follows a 10k potentiometer, powered from the 5 V pin with no capacitor.",
    plan: servoPot,
  },
  {
    id: "loadcell-scale",
    title: "Kitchen scale",
    description: "A load cell and HX711 weigh up to 5 kg and show the result on an OLED.",
    plan: loadcellScale,
  },
  {
    id: "dual-mpu6050",
    title: "Two motion sensors",
    description: "Two GY-521 boards on one I2C bus, both at the same address.",
    plan: dualMpu6050,
  },
  {
    id: "tilt-light",
    title: "Tilt light",
    description: "Lights a red LED while a tilt switch is tipped over.",
    plan: tiltLight,
  },
];
