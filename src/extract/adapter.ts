/**
 * Deterministic adapter from the simplified Gemini-facing response shape
 * (GEMINI_EXTRACTION_SCHEMA, src/extract/json-schema.ts) into the strict BehavioralModel body.
 *
 * Rules:
 *   - Nothing is invented: missing required fields stay missing and fail strict validation.
 *   - Nothing meaningful is discarded: unknown fields are reported as errors, except the
 *     redundant non-contract `id` on variables/derived entries, which is dropped and recorded
 *     as normalization provenance.
 *   - No renaming of identifiers, no disambiguation: duplicate or conflicting identifiers are
 *     reported instead of being merged or renamed.
 *   - Every transformation is returned as a NormalizationNote so the caller can surface it.
 */

export type AdapterDiagnostic = { path: string; message: string; code: string };

export type NormalizationNote = { path: string; message: string; code: string };

export type AdaptResult =
  | { ok: true; body: Record<string, unknown>; notes: NormalizationNote[] }
  | { ok: false; diagnostics: AdapterDiagnostic[]; notes: NormalizationNote[] };

const TOP_LEVEL_ALIASES: ReadonlyArray<{ alias: string; canonical: string }> = [
  { alias: "initial", canonical: "initialScreen" },
  { alias: "vars", canonical: "variables" },
  { alias: "hypotheses", canonical: "branchHypotheses" },
];

const CANONICAL_TOP_LEVEL = [
  "initialScreen",
  "screens",
  "actions",
  "variables",
  "derived",
  "transitions",
  "unsupported",
  "branchHypotheses",
] as const;

const TOP_LEVEL_KEYS = new Set<string>(["initial", "vars", "hypotheses", ...CANONICAL_TOP_LEVEL]);

const NESTED_KEYS: Record<string, ReadonlySet<string>> = {
  screens: new Set(["id", "title", "kind", "elements"]),
  elements: new Set(["id", "label", "kind", "variable"]),
  actions: new Set(["id", "screenId", "kind", "label", "variable", "inputType"]),
  variables: new Set(["id", "name", "type", "initial", "domain"]),
  domain: new Set(["min", "max", "allowed"]),
  derived: new Set(["id", "name", "expr"]),
  transitions: new Set(["id", "from", "actionId", "guards", "to", "effects", "message", "messagePersists", "evidence", "status"]),
  effects: new Set(["target", "expr"]),
  message: new Set(["kind", "text"]),
  evidence: new Set(["recordingId", "tStartMs", "tEndMs"]),
  unsupported: new Set(["id", "description", "reason", "relatedTransitionId"]),
  branchHypotheses: new Set(["id", "description", "expr", "status", "transitionId"]),
};

/** Non-contract fields the model is known to add redundantly; dropping them is recorded. */
const REDUNDANT_KEYS: Record<string, string> = { variables: "id", derived: "id" };

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function canonicalPath(collection: string, index: number, key: string): string {
  return `${collection}[${index}].${key}`;
}

/**
 * Adapts a raw model body (simplified or legacy-canonical field names) into the canonical
 * BehavioralModel body, returning normalization provenance or located diagnostics.
 */
export function adaptGeminiModelResponse(raw: unknown): AdaptResult {
  const notes: NormalizationNote[] = [];
  const diagnostics: AdapterDiagnostic[] = [];
  if (!isPlainObject(raw)) {
    return {
      ok: false,
      notes,
      diagnostics: [{ path: "(root)", message: "model response must be a JSON object", code: "MODEL_SCHEMA" }],
    };
  }

  for (const key of Object.keys(raw)) {
    if (!TOP_LEVEL_KEYS.has(key)) {
      diagnostics.push({
        path: key,
        message: `unexpected field "${key}" is not part of the extraction schema; refusing to discard it silently`,
        code: "EXTRACTION_UNEXPECTED_FIELD",
      });
    }
  }

  const source: Record<string, unknown> = { ...raw };
  for (const { alias, canonical } of TOP_LEVEL_ALIASES) {
    if (!(alias in raw)) continue;
    if (canonical in raw) {
      diagnostics.push({
        path: canonical,
        message: `both "${alias}" and "${canonical}" are present; refusing to guess which one applies`,
        code: "EXTRACTION_AMBIGUOUS_FIELD",
      });
      continue;
    }
    source[canonical] = raw[alias];
    delete source[alias];
    notes.push({
      path: canonical,
      message: `mapped simplified key "${alias}" to "${canonical}"`,
      code: "EXTRACTION_ALIAS_MAPPED",
    });
  }

  // Drop the redundant non-contract `id` on variables/derived and record provenance.
  for (const [collection, redundant] of Object.entries(REDUNDANT_KEYS)) {
    const entries = source[collection];
    if (!Array.isArray(entries)) continue;
    source[collection] = entries.map((entry, index) => {
      if (isPlainObject(entry) && redundant in entry) {
        const copy = { ...entry };
        delete copy[redundant];
        notes.push({
          path: canonicalPath(collection, index, redundant),
          message: `dropped a non-contract "${redundant}" field returned by the model`,
          code: "EXTRACTION_NORMALIZED",
        });
        return copy;
      }
      return entry;
    });
  }

  checkCollectionKeys(source, "screens", diagnostics, (entry, index) => {
    checkNestedKeys(entry["elements"], "elements", diagnostics, `screens[${index}].elements`);
  });
  checkCollectionKeys(source, "actions", diagnostics);
  checkCollectionKeys(source, "variables", diagnostics, (entry, index) => {
    checkNestedKeys(entry["domain"], "domain", diagnostics, `variables[${index}].domain`);
  });
  checkCollectionKeys(source, "derived", diagnostics);
  checkCollectionKeys(source, "transitions", diagnostics, (entry, index) => {
    checkNestedKeys(entry["effects"], "effects", diagnostics, `transitions[${index}].effects`);
    checkNestedKeys(entry["message"], "message", diagnostics, `transitions[${index}].message`);
    checkNestedKeys(entry["evidence"], "evidence", diagnostics, `transitions[${index}].evidence`);
  });
  checkCollectionKeys(source, "unsupported", diagnostics);
  checkCollectionKeys(source, "branchHypotheses", diagnostics);

  checkAmbiguousIdentifiers(source, diagnostics);
  normalizeExpressionEscapesInModel(source, notes);

  if (diagnostics.length > 0) return { ok: false, diagnostics, notes };

  const body: Record<string, unknown> = {};
  for (const key of CANONICAL_TOP_LEVEL) body[key] = source[key];
  return { ok: true, body, notes };
}

type EntryVisitor = (entry: Record<string, unknown>, index: number) => void;

function checkCollectionKeys(
  source: Record<string, unknown>,
  collection: string,
  diagnostics: AdapterDiagnostic[],
  visitor?: EntryVisitor,
): void {
  const entries = source[collection];
  if (!Array.isArray(entries)) return;
  const allowed = NESTED_KEYS[collection];
  if (allowed === undefined) return;
  entries.forEach((entry, index) => {
    if (!isPlainObject(entry)) return;
    checkObjectKeys(entry, allowed, collection, index, diagnostics);
    visitor?.(entry, index);
  });
}

function checkNestedKeys(value: unknown, kind: string, diagnostics: AdapterDiagnostic[], pathPrefix: string): void {
  const allowed = NESTED_KEYS[kind];
  if (allowed === undefined) return;
  const items = Array.isArray(value) ? value : value === null || value === undefined ? [] : [value];
  items.forEach((item, itemIndex) => {
    if (!isPlainObject(item)) return;
    const prefix = Array.isArray(value) ? `${pathPrefix}[${itemIndex}]` : pathPrefix;
    checkObjectKeys(item, allowed, prefix, -1, diagnostics);
  });
}

function checkObjectKeys(
  entry: Record<string, unknown>,
  allowed: ReadonlySet<string>,
  pathPrefix: string,
  index: number,
  diagnostics: AdapterDiagnostic[],
): void {
  const path = index < 0 ? pathPrefix : `${pathPrefix}[${index}]`;
  for (const key of Object.keys(entry)) {
    if (!allowed.has(key)) {
      diagnostics.push({
        path: `${path}.${key}`,
        message: `unexpected field "${key}" is not part of the extraction schema; refusing to discard it silently`,
        code: "EXTRACTION_UNEXPECTED_FIELD",
      });
    }
  }
}

type IdentitySpec = { collection: string; key: string; label: string };

const IDENTITY_SPECS: ReadonlyArray<IdentitySpec> = [
  { collection: "screens", key: "id", label: "screen" },
  { collection: "actions", key: "id", label: "action" },
  { collection: "variables", key: "name", label: "variable" },
  { collection: "derived", key: "name", label: "derived value" },
  { collection: "transitions", key: "id", label: "transition" },
  { collection: "unsupported", key: "id", label: "unsupported entry" },
  { collection: "branchHypotheses", key: "id", label: "branch hypothesis" },
];

/**
 * Reports duplicate identifiers (and derived/variable name collisions) instead of renaming or
 * merging them. The strict compiler performs the same checks; doing it here makes the failure
 * explicit at the adapter boundary.
 */
function checkAmbiguousIdentifiers(source: Record<string, unknown>, diagnostics: AdapterDiagnostic[]): void {
  for (const spec of IDENTITY_SPECS) {
    const entries = source[spec.collection];
    if (!Array.isArray(entries)) continue;
    const seen = new Map<string, number>();
    entries.forEach((entry, index) => {
      if (!isPlainObject(entry)) return;
      const identifier = entry[spec.key];
      if (typeof identifier !== "string") return;
      const first = seen.get(identifier);
      if (first === undefined) {
        seen.set(identifier, index);
        return;
      }
      diagnostics.push({
        path: canonicalPath(spec.collection, index, spec.key),
        message: `${spec.label} identifier "${identifier}" is ambiguous: declared at ${spec.collection}[${first}] and ${spec.collection}[${index}]`,
        code: "EXTRACTION_AMBIGUOUS_IDENTIFIER",
      });
    });
  }
  const variableNames = new Set<string>();
  if (Array.isArray(source["variables"])) {
    for (const entry of source["variables"]) {
      if (isPlainObject(entry) && typeof entry["name"] === "string") variableNames.add(entry["name"]);
    }
  }
  if (Array.isArray(source["derived"])) {
    source["derived"].forEach((entry, index) => {
      if (!isPlainObject(entry) || typeof entry["name"] !== "string") return;
      if (variableNames.has(entry["name"])) {
        diagnostics.push({
          path: canonicalPath("derived", index, "name"),
          message: `derived value "${entry["name"]}" is ambiguous: it collides with a declared variable of the same name`,
          code: "EXTRACTION_AMBIGUOUS_IDENTIFIER",
        });
      }
    });
  }
}

export { TOP_LEVEL_ALIASES, CANONICAL_TOP_LEVEL };

const DSL_STRING_ESCAPES = new Set(["\\", '"', "'", "n", "t", "r"]);

/**
 * Inside expression string literals, an unknown backslash escape (for example `\.` or `\(`)
 * is unambiguous: the model is writing a literal backslash for the inner regex engine but did
 * not double it for the DSL lexer. Preserve the backslash by doubling it so the DSL tokenizer
 * yields the literal regex escape. Known DSL escapes are left untouched.
 */
export function normalizeExpressionStringEscapes(expression: string): { value: string; changed: number } {
  let out = "";
  let index = 0;
  let changed = 0;
  while (index < expression.length) {
    const ch = expression[index] as string;
    if (ch !== '"' && ch !== "'") {
      out += ch;
      index += 1;
      continue;
    }
    const quote = ch;
    out += quote;
    index += 1;
    while (index < expression.length) {
      const current = expression[index] as string;
      if (current === quote) {
        out += current;
        index += 1;
        break;
      }
      if (current === "\\") {
        const next = expression[index + 1];
        if (next === undefined) {
          out += current;
          index += 1;
          break;
        }
        if (DSL_STRING_ESCAPES.has(next)) {
          out += `\\${next}`;
        } else {
          out += `\\\\${next}`;
          changed += 1;
        }
        index += 2;
        continue;
      }
      out += current;
      index += 1;
    }
  }
  return { value: out, changed };
}

function normalizedExpression(value: unknown, path: string, notes: NormalizationNote[]): unknown {
  if (typeof value !== "string") return value;
  const result = normalizeExpressionStringEscapes(value);
  if (result.changed === 0) return value;
  notes.push({
    path,
    message: `normalized ${result.changed} unknown backslash escape(s) in expression string literal(s) by preserving the literal backslash`,
    code: "EXPR_ESCAPE_NORMALIZED",
  });
  return result.value;
}

function normalizeExpressionEscapesInModel(source: Record<string, unknown>, notes: NormalizationNote[]): void {
  if (Array.isArray(source["derived"])) {
    source["derived"] = source["derived"].map((entry, index) => {
      if (!isPlainObject(entry)) return entry;
      return { ...entry, expr: normalizedExpression(entry["expr"], canonicalPath("derived", index, "expr"), notes) };
    });
  }
  if (Array.isArray(source["transitions"])) {
    source["transitions"] = source["transitions"].map((entry, index) => {
      if (!isPlainObject(entry)) return entry;
      const clone: Record<string, unknown> = { ...entry };
      if (Array.isArray(entry["guards"])) {
        clone["guards"] = entry["guards"].map((guard, guardIndex) =>
          normalizedExpression(guard, `${canonicalPath("transitions", index, "guards")}[${guardIndex}]`, notes),
        );
      }
      if (Array.isArray(entry["effects"])) {
        clone["effects"] = entry["effects"].map((effect, effectIndex) => {
          if (!isPlainObject(effect)) return effect;
          return { ...effect, expr: normalizedExpression(effect["expr"], `${canonicalPath("transitions", index, "effects")}[${effectIndex}].expr`, notes) };
        });
      }
      return clone;
    });
  }
  if (Array.isArray(source["branchHypotheses"])) {
    source["branchHypotheses"] = source["branchHypotheses"].map((entry, index) => {
      if (!isPlainObject(entry)) return entry;
      return { ...entry, expr: normalizedExpression(entry["expr"], canonicalPath("branchHypotheses", index, "expr"), notes) };
    });
  }
}
