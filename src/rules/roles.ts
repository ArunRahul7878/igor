/**
 * Role mapping (design, "Role mapping"): which role the board pin must offer
 * for a card pin that is wired to it. The mapping reads only the card pin's
 * `role` and `direction`; the board pin's `roles` come from the board profile.
 *
 * Card pins with no entry (power, ground, config, terminal, anode, cathode,
 * bridge, nc, SPI) need nothing here: the supply and net rules check them.
 */
import type { BoardPin, Pin } from "../parts";

export type BoardRole = BoardPin["roles"][number];

/** One requirement on the board pin: it must offer at least one of `anyOf`. */
export interface RoleNeed {
  anyOf: readonly BoardRole[];
  /** True when the board pin has to drive the signal (output or bus master). */
  boardDrives: boolean;
}

/** The requirements a card pin puts on the board pin it is wired to. Empty when none. */
export function boardNeeds(pin: Pin): RoleNeed[] {
  const bidir = pin.direction === "bidir";
  switch (pin.role) {
    case "digital-out": {
      const needs: RoleNeed[] = [
        { anyOf: ["digital-in", "digital-in-pullup"], boardDrives: false },
      ];
      if (bidir) needs.push({ anyOf: ["digital-out"], boardDrives: true });
      return needs;
    }
    case "digital-in": {
      const needs: RoleNeed[] = [{ anyOf: ["digital-out"], boardDrives: true }];
      if (bidir) {
        needs.push({ anyOf: ["digital-in", "digital-in-pullup"], boardDrives: false });
      }
      return needs;
    }
    case "analog-out":
      return [{ anyOf: ["analog-in"], boardDrives: false }];
    case "pulse-out":
      return [{ anyOf: ["pulse-in"], boardDrives: false }];
    case "pwm-in":
      return [{ anyOf: ["pwm-out"], boardDrives: true }];
    case "clock-in":
      return [{ anyOf: ["clock-out"], boardDrives: true }];
    case "i2c-sda":
      return [{ anyOf: ["i2c-sda"], boardDrives: true }];
    case "i2c-scl":
      return [{ anyOf: ["i2c-scl"], boardDrives: true }];
    case "uart-tx":
      return [{ anyOf: ["uart-rx"], boardDrives: false }];
    case "uart-rx":
      return [{ anyOf: ["uart-tx"], boardDrives: true }];
    case "onewire":
      return [{ anyOf: ["onewire"], boardDrives: true }];
    default:
      return [];
  }
}

/** True when a need asks for an analog input. */
export function isAnalogNeed(need: RoleNeed): boolean {
  return need.anyOf.includes("analog-in");
}

/** Bus roles that several parts may share on one board pin. */
export function isSharedBusRole(role: Pin["role"]): boolean {
  return role === "i2c-sda" || role === "i2c-scl" || role === "onewire";
}
