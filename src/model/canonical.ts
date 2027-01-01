import { createHash } from "node:crypto";

export type JsonValue = JsonScalar | JsonValue[] | { [key: string]: JsonValue };
export type JsonScalar = null | boolean | number | string;

/**
 * Deterministic JSON encoding used for every digest in the project.
 *
 * - object keys are sorted by UTF-16 code unit (independent of insertion order)
 * - no insignificant whitespace
 * - finite numbers use the ECMAScript shortest round-trip representation, `-0` becomes `0`
 * - non-finite numbers (NaN, ±Infinity) are encoded as the strings "NaN", "Infinity", "-Infinity"
 */
export function canonicalJson(value: JsonValue): string {
  if (value === null) return "null";
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "number") return canonicalNumber(value);
  if (typeof value === "string") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const keys = Object.keys(value).sort();
  const parts: string[] = [];
  for (const key of keys) {
    const member = value[key];
    if (member === undefined) continue;
    parts.push(`${JSON.stringify(key)}:${canonicalJson(member)}`);
  }
  return `{${parts.join(",")}}`;
}

function canonicalNumber(value: number): string {
  if (Number.isNaN(value)) return '"NaN"';
  if (value === Number.POSITIVE_INFINITY) return '"Infinity"';
  if (value === Number.NEGATIVE_INFINITY) return '"-Infinity"';
  if (Object.is(value, -0)) return "0";
  return JSON.stringify(value);
}

export function sha256Hex(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

/** SHA-256 of the canonical JSON encoding of a value. */
export function digestOf(value: JsonValue): string {
  return sha256Hex(canonicalJson(value));
}
