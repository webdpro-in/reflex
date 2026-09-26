import type { JsonSchema } from "../types.js";

/**
 * Validator for the JSON-schema subset Reflex uses for model outputs.
 * Model output is untrusted: anything that does not validate is rejected.
 */
export function validateSchema(schema: JsonSchema, value: unknown, path = "$"): string[] {
  const errors: string[] = [];
  if (schema.anyOf) {
    const ok = schema.anyOf.some((s) => validateSchema(s, value, path).length === 0);
    if (!ok) errors.push(`${path}: does not match any allowed shape`);
    return errors;
  }
  if (schema.enum && !schema.enum.includes(value as never)) {
    errors.push(`${path}: ${JSON.stringify(value)} not in enum`);
    return errors;
  }
  switch (schema.type) {
    case undefined:
      return errors;
    case "null":
      if (value !== null) errors.push(`${path}: expected null`);
      return errors;
    case "string":
      if (typeof value !== "string") errors.push(`${path}: expected string`);
      return errors;
    case "boolean":
      if (typeof value !== "boolean") errors.push(`${path}: expected boolean`);
      return errors;
    case "number":
      if (typeof value !== "number" || !Number.isFinite(value)) errors.push(`${path}: expected number`);
      return errors;
    case "integer":
      if (typeof value !== "number" || !Number.isInteger(value)) errors.push(`${path}: expected integer`);
      return errors;
    case "array":
      if (!Array.isArray(value)) {
        errors.push(`${path}: expected array`);
        return errors;
      }
      if (schema.items) value.forEach((v, i) => errors.push(...validateSchema(schema.items!, v, `${path}[${i}]`)));
      return errors;
    case "object": {
      if (typeof value !== "object" || value === null || Array.isArray(value)) {
        errors.push(`${path}: expected object`);
        return errors;
      }
      const obj = value as Record<string, unknown>;
      for (const req of schema.required ?? []) if (!(req in obj)) errors.push(`${path}.${req}: required`);
      for (const [k, v] of Object.entries(obj)) {
        const sub = schema.properties?.[k];
        if (sub) errors.push(...validateSchema(sub, v, `${path}.${k}`));
        else if (schema.additionalProperties === false) errors.push(`${path}.${k}: unexpected property`);
      }
      return errors;
    }
  }
}

/** Parse the first JSON object in a model's text output (tolerates code fences / chatter). */
export function extractJson(text: string): unknown {
  const cleaned = text.replace(/<think>[\s\S]*?<\/think>/g, "").trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    // fall through
  }
  const fence = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fence) {
    try {
      return JSON.parse(fence[1]);
    } catch {
      // fall through
    }
  }
  const start = cleaned.indexOf("{");
  if (start < 0) throw new Error("No JSON object in model output");
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = start; i < cleaned.length; i++) {
    const c = cleaned[i];
    if (inStr) {
      if (esc) esc = false;
      else if (c === "\\") esc = true;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') inStr = true;
    else if (c === "{") depth++;
    else if (c === "}" && --depth === 0) return JSON.parse(cleaned.slice(start, i + 1));
  }
  throw new Error("Unterminated JSON object in model output");
}

/** Helpers to keep inline schema definitions short. */
export const S = {
  str: (description?: string, enumValues?: string[]): JsonSchema => ({
    type: "string",
    ...(description ? { description } : {}),
    ...(enumValues ? { enum: enumValues } : {}),
  }),
  num: (description?: string): JsonSchema => ({ type: "number", ...(description ? { description } : {}) }),
  int: (description?: string): JsonSchema => ({ type: "integer", ...(description ? { description } : {}) }),
  bool: (description?: string): JsonSchema => ({ type: "boolean", ...(description ? { description } : {}) }),
  arr: (items: JsonSchema, description?: string): JsonSchema => ({ type: "array", items, ...(description ? { description } : {}) }),
  obj: (properties: Record<string, JsonSchema>, required?: string[], description?: string): JsonSchema => ({
    type: "object",
    properties,
    required: required ?? Object.keys(properties),
    additionalProperties: false,
    ...(description ? { description } : {}),
  }),
  nullable: (s: JsonSchema): JsonSchema => ({ anyOf: [s, { type: "null" }] }),
  /** A string capped at `max` characters. */
  short: (max: number, description?: string): JsonSchema => ({ type: "string", maxLength: max, ...(description ? { description } : {}) }),
};
