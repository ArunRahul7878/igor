/**
 * Browser wiring of the installer: esptool-js over Web Serial as a
 * `FlashLoader`, and the IGOR link on the same port afterwards. Browser only;
 * esptool-js is loaded on demand, when the person has tapped to install.
 *
 * esptool-js API used (0.7.1, checked against its README and type
 * definitions): `new Transport(port)`, `new ESPLoader({ transport, baudrate,
 * romBaudrate, terminal })`, `loader.main()` (reset into the ROM bootloader,
 * detect the chip, load the flasher stub, change baud), `loader.chip.CHIP_NAME`,
 * `loader.writeFlash({ fileArray, flashMode, flashFreq, flashSize, eraseAll,
 * compress, reportProgress, calculateMD5Hash })`, `loader.after("hard_reset")`,
 * `transport.disconnect()`.
 */
import { BridgeClient } from "./client";
import type { FlashLoader, IgorProbe, InstallDeps } from "./flash";
import { sha256Hex } from "./firmware-manifest";
import { md5Hex } from "./md5";
import type { SerialPortLike } from "./web-serial-transport";
import { WebSerialTransport } from "./web-serial-transport";

/** Flashing speed once the stub runs. The ROM bootloader is always reached at 115200 first. */
export const FLASH_BAUD = 460_800;
const ROM_BAUD = 115_200;

export async function esptoolLoader(port: SerialPortLike, log: (line: string) => void = () => undefined): Promise<FlashLoader> {
  const { ESPLoader, Transport } = await import("esptool-js");
  const transport = new Transport(port as unknown as ConstructorParameters<typeof Transport>[0], false);
  const loader = new ESPLoader({
    transport,
    baudrate: FLASH_BAUD,
    romBaudrate: ROM_BAUD,
    terminal: { clean: () => undefined, writeLine: (d: string) => log(d), write: (d: string) => log(d) },
  });
  return {
    async connect() {
      const description = await loader.main();
      return { chipFamily: loader.chip.CHIP_NAME, description };
    },
    async write(images, onProgress) {
      await loader.writeFlash({
        fileArray: images,
        flashMode: "keep",
        flashFreq: "keep",
        flashSize: "keep",
        eraseAll: false,
        compress: true,
        reportProgress: onProgress,
        calculateMD5Hash: md5Hex,
      });
    },
    async reset() {
      await loader.after("hard_reset");
    },
    async close() {
      await transport.disconnect();
    },
  };
}

async function igorProbe(port: SerialPortLike): Promise<IgorProbe> {
  const transport = await WebSerialTransport.open(port);
  const client = new BridgeClient(transport);
  return { connect: () => client.connect(), close: () => client.close() };
}

/** Everything `installIgor` needs, for one chosen port. */
export function browserInstallDeps(port: SerialPortLike, baseUrl = "/firmware/", log?: (line: string) => void): InstallDeps {
  return {
    baseUrl,
    async fetchBytes(url) {
      const r = await fetch(url, { cache: "no-store" });
      if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
      return new Uint8Array(await r.arrayBuffer());
    },
    async fetchJson(url) {
      const r = await fetch(url, { cache: "no-store" });
      if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
      return (await r.json()) as unknown;
    },
    sha256Hex,
    openLoader: () => esptoolLoader(port, log),
    openIgor: () => igorProbe(port),
  };
}
