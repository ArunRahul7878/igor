/**
 * Public API of the bridge: firmware protocol codec, client, simulator and Web
 * Serial transport. The web serial transport is browser only; import it from
 * `./web-serial-transport` where it is used, not from this barrel.
 */
export * from "./protocol";
export * from "./codec";
export * from "./client";
export * from "./pin-policy";
export * from "./pin-sync";
export * from "./timers";
export * from "./transport";
export * from "./line-splitter";
export { SimFirmware, SIM_BOARD_PROFILE, RUN_MODE_NOTE } from "./sim-firmware";
export type { SimOptions, SimObservation } from "./sim-firmware";
export { emptyWorld } from "./sim-world";
export type { PinTie, SimWorld, SimI2cDevice } from "./sim-world";
export { checkConfig } from "./sim-config";
