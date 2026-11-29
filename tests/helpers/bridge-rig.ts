import { BridgeClient, commandApi } from "../../src/bridge/client";
import type { ClientOptions } from "../../src/bridge/client";
import { SimFirmware } from "../../src/bridge/sim-firmware";
import type { SimOptions } from "../../src/bridge/sim-firmware";
import { ManualTimers } from "./manual-timers";

/** A client wired to a simulator on shared manual time, already connected. */
export async function connectedRig(simOptions: SimOptions = {}, clientOptions: ClientOptions = {}) {
  const timers = new ManualTimers();
  const sim = new SimFirmware({ timers, ...simOptions });
  const client = new BridgeClient(sim, { timers, ...clientOptions });
  const api = commandApi(client);
  const connecting = client.connect();
  sim.powerOn();
  timers.advance(100);
  const outcome = await connecting;
  if (outcome.status !== "ready") throw new Error(`rig did not connect: ${outcome.status}`);
  return { timers, sim, client, api, outcome };
}
