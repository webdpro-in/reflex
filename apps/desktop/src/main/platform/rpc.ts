import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { createInterface } from "node:readline";

type Pending = { resolve: (v: Record<string, unknown>) => void; reject: (e: Error) => void; timer: NodeJS.Timeout };

/**
 * JSON-lines RPC client for a persistent native helper process.
 * Restarts the helper on crash (bounded), times out requests, never blocks the main loop.
 */
export class JsonRpcProcess {
  private child?: ChildProcessWithoutNullStreams;
  private pending = new Map<number, Pending>();
  private nextId = 1;
  private ready?: Promise<void>;
  private restarts = 0;
  private lastError = "";
  disposed = false;

  constructor(
    private readonly name: string,
    private readonly command: string,
    private readonly args: string[],
    private readonly env: NodeJS.ProcessEnv = process.env,
  ) {}

  get error(): string {
    return this.lastError;
  }

  private start(): Promise<void> {
    if (this.ready) return this.ready;
    this.ready = new Promise<void>((resolve, reject) => {
      let settled = false;
      const child = spawn(this.command, this.args, { stdio: ["pipe", "pipe", "pipe"], env: this.env, windowsHide: true });
      this.child = child;
      const rl = createInterface({ input: child.stdout });
      rl.on("line", (line) => {
        let msg: Record<string, unknown>;
        try {
          msg = JSON.parse(line);
        } catch {
          return;
        }
        if (msg.event === "ready") {
          settled = true;
          resolve();
          return;
        }
        const id = typeof msg.id === "number" ? msg.id : Number(msg.id);
        const p = this.pending.get(id);
        if (!p) return;
        clearTimeout(p.timer);
        this.pending.delete(id);
        p.resolve(msg);
      });
      child.stderr.on("data", (d: Buffer) => {
        const s = d.toString().trim();
        if (s) this.lastError = s.slice(-500);
      });
      child.on("error", (err) => {
        this.lastError = err.message;
        if (!settled) {
          settled = true;
          reject(err);
        }
      });
      child.on("exit", (code) => {
        this.ready = undefined;
        this.child = undefined;
        for (const [, p] of this.pending) {
          clearTimeout(p.timer);
          p.reject(new Error(`${this.name} helper exited (${code})`));
        }
        this.pending.clear();
        if (!settled) {
          settled = true;
          reject(new Error(`${this.name} helper exited during startup (${code}): ${this.lastError}`));
        }
      });
      setTimeout(() => {
        if (!settled) {
          settled = true;
          reject(new Error(`${this.name} helper did not start: ${this.lastError || "timeout"}`));
        }
      }, 15000);
    });
    return this.ready;
  }

  async request<T = Record<string, unknown>>(cmd: string, params: Record<string, unknown> = {}, timeoutMs = 8000): Promise<T> {
    if (this.disposed) throw new Error(`${this.name} helper disposed`);
    try {
      await this.start();
    } catch (err) {
      if (this.restarts++ < 3) {
        this.ready = undefined;
        await this.start();
      } else throw err;
    }
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`${this.name}.${cmd} timed out after ${timeoutMs} ms`));
        // A helper that stops answering (e.g. stuck on an unresponsive app) would hold every later
        // request hostage: restart it; the next request starts a fresh one.
        this.restartStuck();
      }, timeoutMs);
      this.pending.set(id, { resolve: resolve as (v: Record<string, unknown>) => void, reject, timer });
      this.child!.stdin.write(JSON.stringify({ id, cmd, ...params }) + "\n");
    });
  }

  private restartStuck(): void {
    const child = this.child;
    if (!child || this.disposed) return;
    this.lastError = `${this.name} helper stopped responding and was restarted`;
    try {
      child.kill();
    } catch {
      // already gone
    }
  }

  dispose(): void {
    this.disposed = true;
    try {
      this.child?.stdin.end();
      this.child?.kill();
    } catch {
      // ignore
    }
  }
}
