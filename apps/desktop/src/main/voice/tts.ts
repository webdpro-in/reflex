import { execFile, spawn, type ChildProcess } from "node:child_process";
import { PLATFORM } from "../env.js";

export interface VoiceInfo {
  id: string;
  name: string;
  lang: string;
  /** Rough quality hint for the picker. */
  quality: "standard" | "enhanced" | "novelty";
}

export interface SpeakOptions {
  voiceId: string | null;
  /** Multiplier 0.5–2.0. */
  rate: number;
  /** 0–1. */
  volume: number;
}

const NOVELTY_MAC = new Set(["Albert", "Bad News", "Bahh", "Bells", "Boing", "Bubbles", "Cellos", "Wobble", "Good News", "Jester", "Organ", "Superstar", "Trinoids", "Whisper", "Zarvox", "Deranged", "Hysterical", "Pipe Organ", "Junior", "Ralph", "Fred", "Kathy"]);

function run(cmd: string, args: string[], timeout = 10000): Promise<string> {
  return new Promise((resolve, reject) =>
    execFile(cmd, args, { timeout, windowsHide: true, maxBuffer: 4 * 1024 * 1024 }, (err, out) => (err ? reject(err) : resolve(String(out)))),
  );
}

const WIN_TTS_SCRIPT = `
Add-Type -AssemblyName System.Speech
$s = New-Object System.Speech.Synthesis.SpeechSynthesizer
$s.SetOutputToDefaultAudioDevice()
[Console]::InputEncoding = [System.Text.Encoding]::UTF8
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
while ($true) {
  $line = [Console]::In.ReadLine()
  if ($null -eq $line) { break }
  try {
    $m = $line | ConvertFrom-Json
    if ($m.cmd -eq 'cancel') { $s.SpeakAsyncCancelAll(); continue }
    if ($m.cmd -eq 'voices') {
      $v = @($s.GetInstalledVoices() | Where-Object { $_.Enabled } | ForEach-Object { @{ id = $_.VoiceInfo.Name; name = $_.VoiceInfo.Name; lang = $_.VoiceInfo.Culture.Name } })
      [Console]::Out.WriteLine((ConvertTo-Json -InputObject $v -Compress)); [Console]::Out.Flush(); continue
    }
    if ($m.cmd -eq 'speak') {
      $s.SpeakAsyncCancelAll()
      if ($m.voice) { try { $s.SelectVoice([string]$m.voice) } catch { } }
      $s.Rate = [int]$m.rate
      $s.Volume = [int]$m.volume
      [void]$s.SpeakAsync([string]$m.text)
    }
  } catch { }
}
`;

/**
 * Local text-to-speech (§8): macOS `say`, Windows System.Speech (SAPI), Linux speech-dispatcher
 * or espeak-ng. Zero marginal cost, works offline. Every utterance is interruptible.
 */
export class TtsEngine {
  private current?: ChildProcess;
  private win?: ChildProcess;
  private winVoices?: (v: VoiceInfo[]) => void;
  private linuxEngine?: "spd-say" | "espeak-ng" | "none";
  speaking = false;
  lastSpeakStartMs = 0;

  private winProc(): ChildProcess {
    if (this.win && this.win.exitCode === null) return this.win;
    this.win = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", WIN_TTS_SCRIPT], { stdio: ["pipe", "pipe", "ignore"], windowsHide: true });
    let buf = "";
    this.win.stdout?.on("data", (d: Buffer) => {
      buf += d.toString();
      let i: number;
      while ((i = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (!line) continue;
        try {
          const arr = JSON.parse(line) as { id: string; name: string; lang: string }[];
          this.winVoices?.((Array.isArray(arr) ? arr : [arr]).map((v) => ({ ...v, quality: /natural|neural|online/i.test(v.name) ? "enhanced" : "standard" })));
        } catch {
          // ignore
        }
      }
    });
    return this.win;
  }

  private async detectLinux(): Promise<"spd-say" | "espeak-ng" | "none"> {
    if (this.linuxEngine) return this.linuxEngine;
    for (const bin of ["spd-say", "espeak-ng"] as const) {
      try {
        await run("which", [bin], 2000);
        this.linuxEngine = bin;
        return bin;
      } catch {
        // try next
      }
    }
    this.linuxEngine = "none";
    return "none";
  }

  async available(): Promise<{ ok: boolean; detail: string }> {
    if (PLATFORM === "linux") {
      const e = await this.detectLinux();
      return e === "none" ? { ok: false, detail: "Install speech-dispatcher (spd-say) or espeak-ng for spoken updates." } : { ok: true, detail: e };
    }
    return { ok: true, detail: PLATFORM === "macos" ? "macOS voices" : "Windows voices" };
  }

  async listVoices(): Promise<VoiceInfo[]> {
    try {
      if (PLATFORM === "macos") {
        const out = await run("say", ["-v", "?"]);
        const voices: VoiceInfo[] = [];
        for (const line of out.split("\n")) {
          const m = line.match(/^(.*?)\s+([a-z]{2,3}[_-][A-Za-z0-9]{2,4})\s+#/);
          if (!m) continue;
          const name = m[1].trim();
          const base = name.replace(/\s*\(.*\)$/, "");
          voices.push({
            id: name,
            name,
            lang: m[2].replace("_", "-"),
            quality: NOVELTY_MAC.has(base) ? "novelty" : /Enhanced|Premium|Siri/i.test(name) ? "enhanced" : "standard",
          });
        }
        return voices;
      }
      if (PLATFORM === "windows") {
        return await new Promise<VoiceInfo[]>((resolve) => {
          const t = setTimeout(() => resolve([]), 8000);
          this.winVoices = (v) => {
            clearTimeout(t);
            resolve(v);
          };
          this.winProc().stdin?.write(JSON.stringify({ cmd: "voices" }) + "\n");
        });
      }
      const engine = await this.detectLinux();
      if (engine === "spd-say") {
        const out = await run("spd-say", ["-L"]);
        return out
          .split("\n")
          .slice(1)
          .map((l) => l.trim().split(/\s{2,}|\t/))
          .filter((p) => p[0])
          .map((p) => ({ id: p[0], name: p[0], lang: p[1] ?? "", quality: "standard" as const }));
      }
      if (engine === "espeak-ng") {
        const out = await run("espeak-ng", ["--voices"]);
        return out
          .split("\n")
          .slice(1)
          .map((l) => l.trim().split(/\s+/))
          .filter((p) => p.length >= 4)
          .map((p) => ({ id: p[4] ?? p[3], name: p[3], lang: p[1], quality: "standard" as const }));
      }
    } catch (err) {
      console.error("[reflex] voice list failed", err);
    }
    return [];
  }

  /** Speak one sentence, cutting off anything currently being said. */
  speak(text: string, opts: SpeakOptions): void {
    this.cancel();
    const clean = text.replace(/\[\[|\]\]/g, "").replace(/[\r\n]+/g, " ").slice(0, 600);
    if (!clean.trim()) return;
    this.speaking = true;
    this.lastSpeakStartMs = Date.now();
    if (PLATFORM === "macos") {
      const args: string[] = [];
      if (opts.voiceId) args.push("-v", opts.voiceId);
      args.push("-r", String(Math.round(185 * opts.rate)));
      const vol = Math.max(0, Math.min(1, opts.volume));
      args.push("--", vol < 0.99 ? `[[volm ${vol.toFixed(2)}]] ${clean}` : clean);
      this.current = spawn("say", args, { stdio: "ignore" });
      this.current.on("exit", () => (this.speaking = false));
      return;
    }
    if (PLATFORM === "windows") {
      this.winProc().stdin?.write(
        JSON.stringify({ cmd: "speak", text: clean, voice: opts.voiceId, rate: Math.round(Math.max(-10, Math.min(10, (opts.rate - 1) * 10))), volume: Math.round(opts.volume * 100) }) + "\n",
      );
      setTimeout(() => (this.speaking = false), Math.min(15000, clean.length * 70));
      return;
    }
    void this.detectLinux().then((engine) => {
      if (engine === "spd-say") {
        const args = ["-r", String(Math.round((opts.rate - 1) * 100)), "-i", String(Math.round(opts.volume * 200 - 100))];
        if (opts.voiceId) args.push("-y", opts.voiceId);
        args.push("--", clean);
        this.current = spawn("spd-say", args, { stdio: "ignore" });
      } else if (engine === "espeak-ng") {
        const args = ["-s", String(Math.round(175 * opts.rate)), "-a", String(Math.round(opts.volume * 200))];
        if (opts.voiceId) args.push("-v", opts.voiceId);
        args.push("--", clean);
        this.current = spawn("espeak-ng", args, { stdio: "ignore" });
      } else {
        this.speaking = false;
        return;
      }
      this.current.on("exit", () => (this.speaking = false));
    });
  }

  /** Cut speech off instantly (user talking, stop command, new utterance). */
  cancel(): void {
    this.speaking = false;
    if (this.current && this.current.exitCode === null) {
      try {
        this.current.kill();
      } catch {
        // ignore
      }
    }
    this.current = undefined;
    if (PLATFORM === "windows" && this.win && this.win.exitCode === null) this.win.stdin?.write(JSON.stringify({ cmd: "cancel" }) + "\n");
    if (PLATFORM === "linux" && this.linuxEngine === "spd-say") spawn("spd-say", ["-C"], { stdio: "ignore" }).on("error", () => undefined);
  }

  dispose(): void {
    this.cancel();
    this.win?.kill();
  }
}
