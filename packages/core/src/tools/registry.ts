import type { JsonSchema, RiskLevel, SensitiveCategory } from "../types.js";
import { RISK_LEVELS } from "../types.js";
import { validateSchema } from "../util/schema.js";

/**
 * Typed tool contract (§31). Every tool defines all of these fields; a tool
 * missing any of them cannot be registered, so the orchestrator can never call it.
 */
export interface ToolContract {
  name: string;
  version: string;
  description: string;
  inputSchema: JsonSchema;
  outputSchema: JsonSchema;
  requiredPermissions: string[];
  risk: RiskLevel;
  categories: SensitiveCategory[];
  timeoutMs: number;
  retry: { max: number; backoffMs: number };
  verification: string;
  audit: { redactInputs: string[] };
  rollback: { kind: "none" | "reversible" | "compensating"; description: string };
  /** Backend ladder level 1–4 when cursor-independent, or "guide" when the user must act. */
  backendLevel: 1 | 2 | 3 | 4 | "guide";
}

export interface Tool<I = unknown, O = unknown> {
  contract: ToolContract;
  run(input: I, signal?: AbortSignal): Promise<O>;
}

const REQUIRED: (keyof ToolContract)[] = [
  "name",
  "version",
  "description",
  "inputSchema",
  "outputSchema",
  "requiredPermissions",
  "risk",
  "categories",
  "timeoutMs",
  "retry",
  "verification",
  "audit",
  "rollback",
  "backendLevel",
];

export function contractProblems(c: Partial<ToolContract>): string[] {
  const problems: string[] = [];
  for (const k of REQUIRED) if (c[k] === undefined || c[k] === null) problems.push(`missing ${k}`);
  if (c.name && !/^[a-z][a-z0-9_.-]{1,63}$/.test(c.name)) problems.push("invalid name");
  if (c.risk && !RISK_LEVELS.includes(c.risk)) problems.push("invalid risk");
  if (c.timeoutMs !== undefined && (!(c.timeoutMs > 0) || c.timeoutMs > 600_000)) problems.push("invalid timeoutMs");
  if (c.retry && (!(c.retry.max >= 0) || c.retry.max > 5)) problems.push("invalid retry.max");
  if (c.inputSchema && c.inputSchema.type !== "object") problems.push("inputSchema must be an object schema");
  if (c.backendLevel !== undefined && ![1, 2, 3, 4, "guide"].includes(c.backendLevel)) problems.push("invalid backendLevel");
  return problems;
}

export class ToolRegistry {
  private tools = new Map<string, Tool>();

  register(tool: Tool): void {
    const problems = contractProblems(tool.contract);
    if (problems.length) throw new Error(`Tool “${tool.contract?.name ?? "?"}” rejected: ${problems.join(", ")}`);
    this.tools.set(tool.contract.name, tool);
  }

  unregister(name: string): void {
    this.tools.delete(name);
  }

  get(name: string): Tool | undefined {
    return this.tools.get(name);
  }

  list(): ToolContract[] {
    return [...this.tools.values()].map((t) => t.contract);
  }

  /** Validate input, run with timeout and bounded retries, validate output. Permission checks happen before this call. */
  async invoke(name: string, input: unknown, signal?: AbortSignal): Promise<unknown> {
    const tool = this.tools.get(name);
    if (!tool) throw new Error(`Unknown tool ${name}`);
    const inErr = validateSchema(tool.contract.inputSchema, input);
    if (inErr.length) throw new Error(`Invalid input for ${name}: ${inErr.join("; ")}`);
    let lastErr: unknown;
    for (let attempt = 0; attempt <= tool.contract.retry.max; attempt++) {
      if (signal?.aborted) throw signal.reason;
      try {
        const out = await Promise.race([
          tool.run(input, signal),
          new Promise<never>((_, rej) => setTimeout(() => rej(new Error(`${name} timed out`)), tool.contract.timeoutMs)),
        ]);
        const outErr = validateSchema(tool.contract.outputSchema, out);
        if (outErr.length) throw new Error(`Invalid output from ${name}: ${outErr.join("; ")}`);
        return out;
      } catch (err) {
        lastErr = err;
        if (attempt < tool.contract.retry.max) await new Promise((r) => setTimeout(r, tool.contract.retry.backoffMs * 2 ** attempt));
      }
    }
    throw lastErr;
  }
}
