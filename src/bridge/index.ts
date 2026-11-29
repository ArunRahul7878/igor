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
export { SimFirmware, SIM_BOARD_PROFILE, RUN_MODE_NOTE, FW_VERSION } from "./sim-firmware";
export type { SimOptions, SimObservation } from "./sim-firmware";
export { emptyWorld } from "./sim-world";
export type { PinTie, SimWorld, SimI2cDevice } from "./sim-world";
export { checkConfig, CONFIG_STORE_MAX_BYTES } from "./sim-config";
export { i2cGenericOpts } from "./card-runtime";
export type { CardRuntimeResult } from "./card-runtime";
export { installIgor, loadFirmware, INSTALL_FAILURE_TEXT } from "./flash";
export type { FlashLoader, IgorProbe, InstallDeps, InstallFailure, InstallProgress, InstallResult, InstallStage } from "./flash";
export { parseManifest, sha256Hex } from "./firmware-manifest";
export type { FirmwareManifest, ManifestFile } from "./firmware-manifest";
