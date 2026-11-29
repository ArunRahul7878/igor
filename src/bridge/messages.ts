/**
 * User-facing text for protocol failures. Built from `err.code` and the link
 * error kind, never from `err.msg` (steering: firmware-protocol.md).
 */
import type { LinkErrorKind } from "./client";
import type { BoardError, ErrorCode } from "./protocol";
import { isKnownErrorCode } from "./protocol";

const BOARD_ERROR_TEXT: Record<ErrorCode, string> = {
  E_BAD_JSON: "The board could not read what was sent. Unplug it, plug it in again and retry.",
  E_UNKNOWN_CMD: "This board's firmware does not know that command. It may be an older version.",
  E_BAD_PARAM: "The board refused the request because a value was missing or out of range.",
  E_BUSY: "The board is still busy with another test. Wait a moment and try again.",
  E_CANCELLED: "The test was stopped before it finished.",
  E_WRONG_MODE: "The board is running the project. Switch it back to test mode first.",
  E_PIN_FORBIDDEN: "That pin is not usable on this board (it is reserved for the USB link, flash or boot).",
  E_PIN_INPUT_ONLY: "That pin can only read. It cannot drive anything.",
  E_NO_INTERNAL_PULL: "That pin has no built-in pull resistor.",
  E_PIN_STRAPPING: "That pin decides how the board starts. It needs an explicit go-ahead to be used.",
  E_NO_CONFIG: "No project is stored on the board yet.",
  E_CONFIG_INVALID: "The board refused the project settings. Nothing was stored.",
  E_STORAGE: "The board could not save to its memory.",
  E_DEVICE_SILENT: "A part stopped answering.",
  E_DEVICE_ID: "A part answered, but it is not the chip the plan names. Check which board you have.",
  E_INTERNAL: "The board's firmware hit a bug. Unplug it, plug it in again and retry.",
};

export function boardErrorText(err: Pick<BoardError, "code">): string {
  return isKnownErrorCode(err.code) ? BOARD_ERROR_TEXT[err.code] : "The board refused the request for a reason this version of IGOR does not know.";
}

const LINK_TEXT: Record<LinkErrorKind, string> = {
  closed: "The connection was closed.",
  link_lost: "The board stopped answering, or the cable came out. Plug it back in and connect again.",
  timeout: "The board did not answer that request. It is still connected.",
  send_failed: "Could not write to the serial port. Connect again.",
  bad_response: "The board answered in a way this version of IGOR does not understand.",
  bad_request: "IGOR built a request the protocol does not allow. This is a bug in IGOR.",
  not_connected: "Not connected yet.",
  not_supported: "This board's firmware does not support that action.",
  proto_mismatch: "This board's firmware speaks a different protocol version. It needs to be flashed again.",
};

export function linkErrorText(kind: LinkErrorKind): string {
  return LINK_TEXT[kind];
}
