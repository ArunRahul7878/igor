/**
 * Board profile integrity checks (requirement 4). Each check runs on every
 * Board_Profile in the Library and reports one issue per violation. The checks
 * are not registered here; the registry in index.ts does that.
 */
import type { IGORBoardProfile } from "../generated/board-profile";
import type { Library } from "../load/library";
import type { IntegrityIssue } from "../schema/issues";
import type { IntegrityCheck } from "./index";

type BoardRunner = (board: IGORBoardProfile, file: string) => IntegrityIssue[];

function issue(
  check: string,
  file: string,
  path: string,
  message: string,
  value: unknown,
): IntegrityIssue {
  return { check, file, path, message, value, severity: "error" };
}

/** Builds a check that runs `runner` on every board profile in the library. */
function boardCheck(name: string, runner: BoardRunner): IntegrityCheck {
  return {
    name,
    run(library: Library): IntegrityIssue[] {
      const issues: IntegrityIssue[] = [];
      for (const entry of library.boardProfiles.values()) {
        issues.push(...runner(entry.board, entry.fileName));
      }
      return issues;
    },
  };
}

export const headersMatchPinTable: IntegrityCheck = boardCheck(
  "headers-match-pin-table",
  (board, file) => {
    const name = "headers-match-pin-table";
    const issues: IntegrityIssue[] = [];
    const headerIds = new Set<string>();
    board.headers.forEach((header, h) => {
      headerIds.add(header.id);
      const entries = board.pins
        .map((pin, index) => ({ pin, index }))
        .filter((e) => e.pin.header === header.id)
        .sort((a, b) => a.pin.position - b.pin.position || a.index - b.index);
      entries.forEach((e, i) => {
        if (e.pin.position !== i + 1) {
          issues.push(
            issue(
              name,
              file,
              `/pins/${e.index}/position`,
              `Header "${header.id}" positions must run 1 to ${entries.length} without gaps or repeats; expected ${i + 1}.`,
              e.pin.position,
            ),
          );
        }
      });
      const labels = entries.map((e) => e.pin.label);
      const same =
        labels.length === header.pins.length &&
        labels.every((label, i) => label === header.pins[i]);
      if (!same) {
        issues.push(
          issue(
            name,
            file,
            `/headers/${h}/pins`,
            `Header "${header.id}" pins do not equal the pin table labels ordered by position (${labels.join(", ")}).`,
            header.pins,
          ),
        );
      }
    });
    board.pins.forEach((pin, index) => {
      if (!headerIds.has(pin.header)) {
        issues.push(
          issue(
            name,
            file,
            `/pins/${index}/header`,
            `Pin "${pin.label}" names header "${pin.header}", which is not in headers.`,
            pin.header,
          ),
        );
      }
    });
    return issues;
  },
);

export const gpioUnique: IntegrityCheck = boardCheck(
  "gpio-unique",
  (board, file) => {
    const seen = new Set<number>();
    const issues: IntegrityIssue[] = [];
    board.pins.forEach((pin, index) => {
      if (pin.gpio === null) return;
      if (seen.has(pin.gpio)) {
        issues.push(
          issue(
            "gpio-unique",
            file,
            `/pins/${index}/gpio`,
            `GPIO ${pin.gpio} appears in more than one pin entry.`,
            pin.gpio,
          ),
        );
      }
      seen.add(pin.gpio);
    });
    return issues;
  },
);

export const pinLabelsUnique: IntegrityCheck = boardCheck(
  "pin-labels-unique",
  (board, file) => {
    // A label may repeat only when every entry sharing it is a ground pin
    // (boards print GND once per header).
    const nonGroundLabels = new Set(
      board.pins.filter((pin) => pin.kind !== "ground").map((pin) => pin.label),
    );
    const seen = new Set<string>();
    const issues: IntegrityIssue[] = [];
    board.pins.forEach((pin, index) => {
      if (seen.has(pin.label) && nonGroundLabels.has(pin.label)) {
        issues.push(
          issue(
            "pin-labels-unique",
            file,
            `/pins/${index}/label`,
            `Label "${pin.label}" appears in more than one pin entry.`,
            pin.label,
          ),
        );
      }
      seen.add(pin.label);
    });
    return issues;
  },
);

export const flashGpioNotOnHeader: IntegrityCheck = boardCheck(
  "flash-gpio-not-on-header",
  (board, file) => {
    const flash = new Set(board.mcu.flash_gpio);
    const issues: IntegrityIssue[] = [];
    board.pins.forEach((pin, index) => {
      if (pin.gpio !== null && flash.has(pin.gpio)) {
        issues.push(
          issue(
            "flash-gpio-not-on-header",
            file,
            `/pins/${index}/gpio`,
            `GPIO ${pin.gpio} is wired to the flash chip and must not be on a header.`,
            pin.gpio,
          ),
        );
      }
    });
    return issues;
  },
);

export const strappingNeverSafe: IntegrityCheck = boardCheck(
  "strapping-never-safe",
  (board, file) => {
    const strapping = new Set(board.mcu.strapping_gpio);
    const issues: IntegrityIssue[] = [];
    board.pins.forEach((pin, index) => {
      if (pin.gpio !== null && strapping.has(pin.gpio) && pin.class === "safe") {
        issues.push(
          issue(
            "strapping-never-safe",
            file,
            `/pins/${index}/class`,
            `Strapping pin "${pin.label}" (GPIO ${pin.gpio}) must not have class "safe".`,
            pin.class,
          ),
        );
      }
    });
    return issues;
  },
);

const OUTPUT_ROLES: ReadonlySet<string> = new Set([
  "digital-out",
  "pwm-out",
  "clock-out",
  "i2c-sda",
  "i2c-scl",
  "uart-tx",
  "onewire",
  "digital-in-pullup",
]);

export const inputOnlyRoles: IntegrityCheck = boardCheck(
  "input-only-roles",
  (board, file) => {
    const issues: IntegrityIssue[] = [];
    board.pins.forEach((pin, index) => {
      if (pin.input_only !== true) return;
      pin.roles.forEach((role, r) => {
        if (OUTPUT_ROLES.has(role)) {
          issues.push(
            issue(
              "input-only-roles",
              file,
              `/pins/${index}/roles/${r}`,
              `Input-only pin "${pin.label}" must not have role "${role}".`,
              role,
            ),
          );
        }
      });
    });
    return issues;
  },
);

export const assignmentOrderSafe: IntegrityCheck = boardCheck(
  "assignment-order-safe",
  (board, file) => {
    const byLabel = new Map(board.pins.map((pin) => [pin.label, pin]));
    const issues: IntegrityIssue[] = [];
    board.planner.assignment_order.forEach((label, i) => {
      const pin = byLabel.get(label);
      if (pin === undefined || pin.class !== "safe") {
        issues.push(
          issue(
            "assignment-order-safe",
            file,
            `/planner/assignment_order/${i}`,
            pin === undefined
              ? `Label "${label}" is not a pin of the board.`
              : `Pin "${label}" has class "${pin.class}"; assignment order allows only "safe" pins.`,
            label,
          ),
        );
      }
    });
    return issues;
  },
);

export const analogPinsAdc1: IntegrityCheck = boardCheck(
  "analog-pins-adc1",
  (board, file) => {
    const byLabel = new Map(board.pins.map((pin) => [pin.label, pin]));
    const issues: IntegrityIssue[] = [];
    board.planner.analog_pins.forEach((label, i) => {
      const pin = byLabel.get(label);
      if (pin === undefined || !pin.adc || pin.adc.unit !== 1) {
        issues.push(
          issue(
            "analog-pins-adc1",
            file,
            `/planner/analog_pins/${i}`,
            pin === undefined
              ? `Label "${label}" is not a pin of the board.`
              : `Pin "${label}" is not on ADC1; analog pins must have adc.unit 1.`,
            label,
          ),
        );
      }
    });
    return issues;
  },
);

export const boardReferencesExist: IntegrityCheck = boardCheck(
  "board-references-exist",
  (board, file) => {
    const labels = new Set(board.pins.map((pin) => pin.label));
    const issues: IntegrityIssue[] = [];
    const ref = (path: string, label: string | null | undefined): void => {
      if (label === null || label === undefined) return;
      if (!labels.has(label)) {
        issues.push(
          issue(
            "board-references-exist",
            file,
            path,
            `Label "${label}" is not a pin of the board.`,
            label,
          ),
        );
      }
    };
    ref("/buses/i2c/sda", board.buses.i2c.sda);
    ref("/buses/i2c/scl", board.buses.i2c.scl);
    (board.buses.uart ?? []).forEach((uart, i) => {
      ref(`/buses/uart/${i}/tx`, uart.tx);
      ref(`/buses/uart/${i}/rx`, uart.rx);
    });
    const spi = board.buses.spi;
    if (spi) {
      ref("/buses/spi/sck", spi.sck);
      ref("/buses/spi/mosi", spi.mosi);
      ref("/buses/spi/miso", spi.miso);
      ref("/buses/spi/cs", spi.cs);
    }
    board.onboard.forEach((item, i) => ref(`/onboard/${i}/pin`, item.pin));
    board.planner.rules.forEach((rule, i) => {
      rule.pins.forEach((label, p) => ref(`/planner/rules/${i}/pins/${p}`, label));
    });
    board.power.rails.forEach((rail, i) => ref(`/power/rails/${i}/pin`, rail.pin));
    return issues;
  },
);

export const BOARD_CHECKS: readonly IntegrityCheck[] = [
  headersMatchPinTable,
  gpioUnique,
  pinLabelsUnique,
  flashGpioNotOnHeader,
  strappingNeverSafe,
  inputOnlyRoles,
  assignmentOrderSafe,
  analogPinsAdc1,
  boardReferencesExist,
];
