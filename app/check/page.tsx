import type { Metadata } from "next";
import CheckClient from "./check-client";

export const metadata: Metadata = {
  title: "Check a plan | IGOR",
  description: "Run IGOR's rules over an ESP32 wiring plan before you touch a wire.",
};

export default function CheckPage() {
  return <CheckClient />;
}
