import { bridge } from "../shared/bridge.js";

type Mode = "off" | "command" | "watch" | "wake" | "file";

const SAMPLE_RATE = 16000;
const FRAME = 480; // 30 ms
const PRE_ROLL_FRAMES = 10; // 300 ms kept before speech starts

let mode: Mode = "off";
let modelId = "onnx-community/whisper-base.en";
/** Bundled model location (offline). When null, the model is fetched once from Hugging Face and cached. */
let localBase: string | null = null;
let ctx: AudioContext | null = null;
let stream: MediaStream | null = null;
let node: AudioWorkletNode | null = null;
let asrPromise: Promise<(audio: Float32Array) => Promise<string>> | null = null;
let loadedModel = "";

// VAD state
let pending: number[] = [];
let preRoll: Float32Array[] = [];
let speech: Float32Array[] = [];
let speaking = false;
let speechFrames = 0;
let silenceFrames = 0;
let noiseFloor = 0.004;
let lastLevelSent = 0;

function emit(e: Record<string, unknown>): void {
  bridge.send("voice:event", { ...e, mode });
}

/** Whisper via transformers.js — WebGPU when available, WASM otherwise. Runs fully on-device. */
async function getAsr(): Promise<(audio: Float32Array) => Promise<string>> {
  if (asrPromise && loadedModel === modelId) return asrPromise;
  loadedModel = modelId;
  asrPromise = (async () => {
    const tf = await import("@huggingface/transformers");
    // Bundled with the installer → fully offline; never reaches the network.
    tf.env.allowLocalModels = !!localBase;
    tf.env.allowRemoteModels = !localBase;
    if (localBase) tf.env.localModelPath = localBase;
    tf.env.useBrowserCache = !localBase;
    const wasm = tf.env.backends.onnx.wasm;
    if (wasm) {
      wasm.wasmPaths = new URL("./ort/", location.href).href;
      wasm.numThreads = typeof SharedArrayBuffer === "function" ? Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 2) - 1)) : 1;
    }
    // 8-bit Whisper on WASM runs the same everywhere (macOS, Windows, Linux), with or without a GPU.
    const device = "wasm" as const;
    const model = modelId;
    emit({ type: "loading", progress: 0, detail: `${model} (${device}${localBase ? ", bundled" : ""})` });
    const pipe = await tf.pipeline("automatic-speech-recognition", model, {
      device,
      dtype: "q8",
      progress_callback: (p: { status: string; progress?: number }) => {
        if (p.status === "progress" && typeof p.progress === "number") emit({ type: "loading", progress: p.progress });
      },
    } as never);
    emit({ type: "state", detail: `ready (${device})` });
    return async (audio: Float32Array) => {
      const out = (await (pipe as unknown as (a: Float32Array, o?: object) => Promise<{ text: string } | { text: string }[]>)(audio, {})) as { text: string } | { text: string }[];
      const text = Array.isArray(out) ? out.map((o) => o.text).join(" ") : out.text;
      return text.replace(/\[(BLANK_AUDIO|MUSIC|NOISE)\]|\((?:music|silence|noise)\)/gi, "").trim();
    };
  })().catch((err) => {
    asrPromise = null;
    emit({ type: "error", detail: `Speech recognition couldn't start: ${(err as Error).message}` });
    throw err;
  });
  return asrPromise;
}

function rms(f: Float32Array): number {
  let s = 0;
  for (let i = 0; i < f.length; i++) s += f[i] * f[i];
  return Math.sqrt(s / f.length);
}

function endSilenceFrames(): number {
  return mode === "command" ? 27 : 17; // ~800 ms / ~500 ms
}

function maxFrames(): number {
  return mode === "command" ? 500 : mode === "wake" ? 100 : 134; // 15 s / 3 s / 4 s
}

async function finishSegment(): Promise<void> {
  const frames = speech;
  speech = [];
  speaking = false;
  speechFrames = 0;
  silenceFrames = 0;
  if (frames.length < 8) return; // < 240 ms: noise
  const audio = new Float32Array(frames.length * FRAME);
  frames.forEach((f, i) => audio.set(f, i * FRAME));
  const segMode = mode;
  try {
    const asr = await getAsr();
    const text = await asr(audio);
    if (text) bridge.send("voice:event", { type: "final", text, mode: segMode });
  } catch {
    // error already reported
  }
  if (segMode === "command") await setMode("off");
}

function onFrame(frame: Float32Array): void {
  const level = rms(frame);
  const now = performance.now();
  if (now - lastLevelSent > 80) {
    lastLevelSent = now;
    if (mode === "command") emit({ type: "level", level });
  }
  const threshold = Math.max(0.012, noiseFloor * 3.2);
  const isSpeech = level > threshold;
  if (!speaking) {
    noiseFloor = noiseFloor * 0.97 + Math.min(level, 0.05) * 0.03;
    preRoll.push(frame);
    if (preRoll.length > PRE_ROLL_FRAMES) preRoll.shift();
    if (isSpeech) {
      speechFrames++;
      if (speechFrames >= 3) {
        speaking = true;
        speech = [...preRoll];
        preRoll = [];
        emit({ type: "speech-start" });
      }
    } else speechFrames = 0;
    return;
  }
  speech.push(frame);
  silenceFrames = isSpeech ? 0 : silenceFrames + 1;
  if (silenceFrames >= endSilenceFrames() || speech.length >= maxFrames()) void finishSegment();
}

async function startMic(): Promise<void> {
  if (ctx) return;
  stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
  ctx = new AudioContext({ sampleRate: SAMPLE_RATE });
  await ctx.audioWorklet.addModule(new URL("./worklet.js", location.href).href);
  const src = ctx.createMediaStreamSource(stream);
  node = new AudioWorkletNode(ctx, "reflex-capture");
  node.port.onmessage = (e: MessageEvent<Float32Array>) => {
    for (const v of e.data) pending.push(v);
    while (pending.length >= FRAME) onFrame(Float32Array.from(pending.splice(0, FRAME)));
  };
  src.connect(node);
}

/** Release the microphone entirely when not listening (idle budget, privacy). */
async function stopMic(): Promise<void> {
  node?.disconnect();
  stream?.getTracks().forEach((t) => t.stop());
  await ctx?.close().catch(() => undefined);
  ctx = null;
  stream = null;
  node = null;
  pending = [];
  preRoll = [];
  speech = [];
  speaking = false;
}

async function setMode(next: Mode): Promise<void> {
  mode = next;
  if (next === "off") {
    await stopMic();
    emit({ type: "state", detail: "off" });
    return;
  }
  try {
    await startMic();
    emit({ type: "state", detail: "listening" });
    void getAsr().catch(() => undefined);
  } catch (err) {
    emit({ type: "error", detail: `Microphone unavailable: ${(err as Error).message}` });
    mode = "off";
  }
}

bridge.on<{ mode: Mode; model?: string; localBase?: string | null; samples?: Float32Array }>("voice:cmd", (m) => {
  if (m.model) modelId = m.model;
  if (m.localBase !== undefined) localBase = m.localBase;
  if (m.mode === "file") {
    // Diagnostics: transcribe provided 16 kHz samples without the microphone.
    void (async () => {
      try {
        const t0 = performance.now();
        const asr = await getAsr();
        const text = await asr(m.samples ?? new Float32Array());
        bridge.send("voice:event", { type: "final", text, mode: "file", detail: `${Math.round(performance.now() - t0)} ms` });
      } catch (err) {
        bridge.send("voice:event", { type: "error", mode: "file", detail: (err as Error).message });
      }
    })();
    return;
  }
  void setMode(m.mode);
});
