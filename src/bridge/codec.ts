/**
 * IGOR firmware protocol codec: pure functions from commands to lines and from
 * lines to frames, with full validation. No DOM or Node APIs.
 */
import {
  EVENT_NAMES,
  MAX_BOARD_LINE_ACCEPTED_BYTES,
  MAX_HOST_LINE_BYTES,
  PARAM_SPECS,
  RESULT_SPECS,
  EVENT_SPECS,
  isCommandName,
} from "./protocol";
import type {
  BoardError,
  BoardEvent,
  CommandName,
  FieldType,
  Json,
  JsonObject,
  KnownEvent,
  ParamsOf,
  ResultOf,
  Spec,
} from "./protocol";

export type ViolationReason = "missing" | "type" | "range" | "enum" | "length" | "format" | "extra";
export interface Violation {
  /** Dotted path from the frame body, e.g. `pins[1]` or `config`. */
  path: string;
  reason: ViolationReason;
}

export type CodecErrorKind =
  | "bad_id"
  | "unknown_command"
  | "bad_params"
  | "line_too_long"
  | "bad_result"
  | "bad_event"
  | "bad_frame";

/** A typed codec failure. Never thrown by the parse functions; they return it. */
export class CodecError extends Error {
  readonly kind: CodecErrorKind;
  readonly violations: readonly Violation[];
  constructor(kind: CodecErrorKind, message: string, violations: readonly Violation[] = []) {
    super(message);
    this.name = "CodecError";
    this.kind = kind;
    this.violations = violations;
  }
}

// ---------------------------------------------------------------------------
// Validation against the spec tables

const HEX_BYTE = /^0x[0-9a-fA-F]{2}$/;

function isPlainObject(v: unknown): v is JsonObject {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function checkType(t: FieldType, value: unknown, path: string, out: Violation[]): void {
  switch (t.t) {
    case "int":
    case "num": {
      if (typeof value !== "number" || !Number.isFinite(value) || (t.t === "int" && !Number.isInteger(value))) {
        out.push({ path, reason: "type" });
        return;
      }
      if ((t.min !== undefined && value < t.min) || (t.max !== undefined && value > t.max)) out.push({ path, reason: "range" });
      return;
    }
    case "bool":
      if (typeof value !== "boolean") out.push({ path, reason: "type" });
      return;
    case "str":
      if (typeof value !== "string") out.push({ path, reason: "type" });
      return;
    case "enum":
      if (typeof value !== "string" && typeof value !== "number") out.push({ path, reason: "type" });
      else if (!t.values.includes(value)) out.push({ path, reason: "enum" });
      return;
    case "hex":
      if (typeof value !== "string") out.push({ path, reason: "type" });
      else if (!HEX_BYTE.test(value)) out.push({ path, reason: "format" });
      return;
    case "array": {
      if (!Array.isArray(value)) {
        out.push({ path, reason: "type" });
        return;
      }
      if ((t.min !== undefined && value.length < t.min) || (t.max !== undefined && value.length > t.max)) {
        out.push({ path, reason: "length" });
      }
      value.forEach((item, i) => checkType(t.of, item, `${path}[${i}]`, out));
      return;
    }
    case "object": {
      if (!isPlainObject(value)) {
        out.push({ path, reason: "type" });
        return;
      }
      if (t.fields !== undefined) checkSpec(t.fields, value, path, out, false);
      if (t.values !== undefined) {
        for (const [k, v] of Object.entries(value)) checkType(t.values, v, path === "" ? k : `${path}.${k}`, out);
      }
      return;
    }
    case "nullable":
      if (value !== null) checkType(t.of, value, path, out);
      return;
    case "json":
      return;
  }
}

function checkSpec(spec: Spec, body: JsonObject, base: string, out: Violation[], strictExtra: boolean): void {
  const at = (k: string): string => (base === "" ? k : `${base}.${k}`);
  for (const [key, field] of Object.entries(spec)) {
    const present = Object.prototype.hasOwnProperty.call(body, key) && body[key] !== undefined;
    const conditional =
      field.requiredIf !== undefined && body[field.requiredIf.field] === field.requiredIf.equals;
    if (!present) {
      if (field.required === true || conditional) out.push({ path: at(key), reason: "missing" });
      continue;
    }
    checkType(field, body[key], at(key), out);
  }
  if (strictExtra) {
    for (const key of Object.keys(body)) if (!(key in spec)) out.push({ path: at(key), reason: "extra" });
  }
}

/** Cross-field rules of the contract that a per-field table cannot say. */
function extraParamChecks(cmd: CommandName, body: JsonObject, out: Violation[]): void {
  if (cmd === "count_pulses") {
    const p = body.progress_ms;
    // Contract section 9: "0, or 100..1000".
    if (typeof p === "number" && p !== 0 && p < 100) out.push({ path: "progress_ms", reason: "range" });
  }
}

/** Validate request parameters. Returns every violation; empty means valid. */
export function validateParams(cmd: CommandName, params: Record<string, unknown>, strictExtra = false): Violation[] {
  const out: Violation[] = [];
  checkSpec(PARAM_SPECS[cmd], params as JsonObject, "", out, strictExtra);
  if (out.length === 0) extraParamChecks(cmd, params as JsonObject, out);
  return out;
}

/** Validate a result object against the table for its command. Unknown fields are fine. */
export function validateResult(cmd: CommandName, res: unknown): Violation[] {
  if (!isPlainObject(res)) return [{ path: "", reason: "type" }];
  const out: Violation[] = [];
  checkSpec(RESULT_SPECS[cmd], res, "", out, false);
  return out;
}

export type Checked<T> = { ok: true; value: T } | { ok: false; error: CodecError };

/** Check that a `res` object has the shape the contract gives for `cmd`. */
export function parseResult<C extends CommandName>(cmd: C, res: unknown): Checked<ResultOf<C>> {
  const v = validateResult(cmd, res);
  if (v.length > 0) return { ok: false, error: new CodecError("bad_result", `bad ${cmd} result at ${v[0]!.path || "res"}: ${v[0]!.reason}`, v) };
  return { ok: true, value: res as ResultOf<C> };
}

// ---------------------------------------------------------------------------
// Sizes

/** UTF-8 length of a string, without TextEncoder. */
export function utf8Length(s: string): number {
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 0x80) n += 1;
    else if (c < 0x800) n += 2;
    else if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length) {
      n += 4;
      i++;
    } else n += 3;
  }
  return n;
}

export const MAX_REQUEST_ID = 2_147_483_647;
export function isValidId(id: unknown): id is number {
  return typeof id === "number" && Number.isInteger(id) && id >= 1 && id <= MAX_REQUEST_ID;
}

// ---------------------------------------------------------------------------
// Host to board

/**
 * Encode one request as a line (no newline). Validates the id, the command, the
 * parameters (unknown parameter names are refused, which catches typos) and the
 * 12 000 byte limit. Throws `CodecError`.
 */
export function encodeRequest<C extends CommandName>(id: number, cmd: C, params: ParamsOf<C>): string {
  if (!isValidId(id)) throw new CodecError("bad_id", `request id must be an integer from 1 to ${MAX_REQUEST_ID}`);
  if (!isCommandName(cmd)) throw new CodecError("unknown_command", `unknown command ${String(cmd)}`);
  const p = params as Record<string, unknown>;
  if (!isPlainObject(p)) throw new CodecError("bad_params", "parameters must be an object", [{ path: "", reason: "type" }]);
  if ("id" in p || "cmd" in p) throw new CodecError("bad_params", "parameters may not be named id or cmd", [{ path: "id", reason: "extra" }]);
  const v = validateParams(cmd, p, true);
  if (v.length > 0) throw new CodecError("bad_params", `bad ${cmd} parameter ${v[0]!.path}: ${v[0]!.reason}`, v);
  const line = JSON.stringify({ id, cmd, ...p });
  if (utf8Length(line) > MAX_HOST_LINE_BYTES) throw new CodecError("line_too_long", `request is longer than ${MAX_HOST_LINE_BYTES} bytes`);
  return line;
}

/** Encode without validation. For diagnostics and tests that must send a bad request. */
export function encodeRawRequest(id: number, cmd: string, params: Record<string, unknown>): string {
  return JSON.stringify({ id, cmd, ...params });
}

export type RequestEnvelope =
  | { ok: true; id: number; cmd: CommandName; params: JsonObject }
  | { ok: false; id: number | null; code: "E_BAD_JSON" | "E_UNKNOWN_CMD" | "E_BAD_PARAM"; detail: JsonObject };

/** Parse the frame of a request line (id and command) without checking the parameters. */
export function parseRequestEnvelope(line: string): RequestEnvelope {
  if (utf8Length(line) > MAX_HOST_LINE_BYTES) return { ok: false, id: null, code: "E_BAD_JSON", detail: { reason: "line_too_long" } };
  let obj: unknown;
  try {
    obj = JSON.parse(line);
  } catch {
    return { ok: false, id: null, code: "E_BAD_JSON", detail: {} };
  }
  if (!isPlainObject(obj)) return { ok: false, id: null, code: "E_BAD_JSON", detail: { reason: "not_an_object" } };
  const { id, cmd, ...params } = obj;
  if (!isValidId(id)) return { ok: false, id: null, code: "E_BAD_PARAM", detail: { param: "id" } };
  if (typeof cmd !== "string") return { ok: false, id, code: "E_BAD_PARAM", detail: { param: "cmd" } };
  if (!isCommandName(cmd)) return { ok: false, id, code: "E_UNKNOWN_CMD", detail: { cmd } };
  return { ok: true, id, cmd, params };
}

/** First violation of a parameter object as the `E_BAD_PARAM` detail, or null. */
export function badParamDetail(cmd: CommandName, params: JsonObject): JsonObject | null {
  const v = validateParams(cmd, params);
  if (v.length === 0) return null;
  const first = v[0]!;
  return { param: first.path.split(/[.[]/)[0] ?? first.path, path: first.path, reason: first.reason };
}

export type ParsedRequest = RequestEnvelope;

/** Parse and validate a request line, the way a board must. */
export function parseRequestLine(line: string): ParsedRequest {
  const env = parseRequestEnvelope(line);
  if (!env.ok) return env;
  const detail = badParamDetail(env.cmd, env.params);
  if (detail !== null) return { ok: false, id: env.id, code: "E_BAD_PARAM", detail };
  return env;
}

// ---------------------------------------------------------------------------
// Board to host

export type ParsedLine =
  | { kind: "response"; id: number | null; ok: true; res: JsonObject }
  | { kind: "response"; id: number | null; ok: false; err: BoardError }
  | { kind: "event"; event: BoardEvent }
  /** Not a JSON object (empty line, boot ROM text). The host ignores these. */
  | { kind: "ignored"; reason: "empty" | "not_json_object" }
  /** A JSON object that breaks the contract. The host does not act on it. */
  | { kind: "invalid"; error: CodecError };

/** Parse one line from the board. Never throws. */
export function parseBoardLine(rawLine: string): ParsedLine {
  const line = rawLine.replace(/[\r\n]+$/, "").trim();
  if (line === "") return { kind: "ignored", reason: "empty" };
  if (!line.startsWith("{")) return { kind: "ignored", reason: "not_json_object" };
  if (utf8Length(line) > MAX_BOARD_LINE_ACCEPTED_BYTES) {
    return { kind: "invalid", error: new CodecError("line_too_long", `board line longer than ${MAX_BOARD_LINE_ACCEPTED_BYTES} bytes`) };
  }
  let obj: unknown;
  try {
    obj = JSON.parse(line);
  } catch {
    return { kind: "ignored", reason: "not_json_object" };
  }
  if (!isPlainObject(obj)) return { kind: "ignored", reason: "not_json_object" };

  if (typeof obj.evt === "string") return parseEvent(obj, obj.evt);

  if ("ok" in obj || "id" in obj) {
    const id = obj.id;
    if (id !== null && !isValidId(id)) return bad("bad_id", "response id must be an integer from 1 to 2147483647 or null", "id");
    if (typeof obj.ok !== "boolean") return bad("bad_frame", "response needs a boolean ok", "ok");
    if (obj.ok) {
      if (id === null) return bad("bad_frame", "a successful response needs an id", "id");
      if (!isPlainObject(obj.res)) return bad("bad_frame", "successful response needs a res object", "res");
      return { kind: "response", id, ok: true, res: obj.res };
    }
    const err = obj.err;
    if (!isPlainObject(err) || typeof err.code !== "string" || !/^E_[A-Z0-9_]+$/.test(err.code)) {
      return bad("bad_frame", "error response needs err.code like E_BAD_PARAM", "err.code");
    }
    const msg = typeof err.msg === "string" ? err.msg : "";
    const detail = isPlainObject(err.detail) ? err.detail : undefined;
    return { kind: "response", id, ok: false, err: { code: err.code, msg, ...(detail !== undefined ? { detail } : {}) } };
  }
  return bad("bad_frame", "object is neither a response nor an event", "");
}

function bad(kind: "bad_id" | "bad_frame", message: string, path: string): ParsedLine {
  return { kind: "invalid", error: new CodecError(kind, message, [{ path, reason: "type" }]) };
}

function parseEvent(obj: JsonObject, name: string): ParsedLine {
  if ((EVENT_NAMES as readonly string[]).includes(name)) {
    const spec = EVENT_SPECS[name as keyof typeof EVENT_SPECS];
    const out: Violation[] = [];
    checkSpec(spec, obj, "", out, false);
    if (out.length > 0) return { kind: "invalid", error: new CodecError("bad_event", `bad ${name} event at ${out[0]!.path}: ${out[0]!.reason}`, out) };
    return { kind: "event", event: obj as unknown as KnownEvent };
  }
  return { kind: "event", event: obj as unknown as BoardEvent };
}

// Board-side encoders (used by the simulator; also useful to scripted tests).

export function encodeOk<C extends CommandName>(id: number, cmd: C, res: ResultOf<C>): string {
  const v = validateResult(cmd, res);
  if (v.length > 0) throw new CodecError("bad_result", `refusing to send bad ${cmd} result at ${v[0]!.path}: ${v[0]!.reason}`, v);
  return JSON.stringify({ id, ok: true, res });
}

export function encodeErr(id: number | null, err: BoardError): string {
  return JSON.stringify({ id, ok: false, err });
}

export function encodeEvent(event: KnownEvent | BoardEvent): string {
  return JSON.stringify(event);
}

export type { Json };
