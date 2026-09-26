// Fetches the models that ship inside the installers, so Reflex works offline right after install:
//   resources/models/Qwen3-0.6B-Q8_0.gguf                         (local AI, ~640 MB)
//   resources/models/stt/onnx-community/whisper-base.en/…          (on-device speech recognition, ~80 MB)
// Qwen3-4B (~2.5 GB) is too large for GitHub release assets; Reflex downloads it once on first run
// (or the user imports it), then everything runs offline.
//
// Files are verified against the sizes Hugging Face publishes; existing complete files are kept.
import { createWriteStream, existsSync, mkdirSync, renameSync, statSync, copyFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(root, "resources", "models");

const QWEN = { repo: "Qwen/Qwen3-0.6B-GGUF", file: "Qwen3-0.6B-Q8_0.gguf" };
const STT = {
  repo: "onnx-community/whisper-base.en",
  files: [
    "config.json",
    "generation_config.json",
    "preprocessor_config.json",
    "tokenizer.json",
    "tokenizer_config.json",
    "special_tokens_map.json",
    "added_tokens.json",
    "normalizer.json",
    "vocab.json",
    "merges.txt",
    "onnx/encoder_model_quantized.onnx",
    "onnx/decoder_model_merged_quantized.onnx",
  ],
};

async function remoteSize(repo, path) {
  const dir = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
  const res = await fetch(`https://huggingface.co/api/models/${repo}/tree/main${dir ? "/" + dir : ""}`);
  if (!res.ok) throw new Error(`listing ${repo}: HTTP ${res.status}`);
  const entry = (await res.json()).find((e) => e.path === path);
  if (!entry) throw new Error(`${repo} has no ${path}`);
  return entry.lfs?.size ?? entry.size;
}

async function download(repo, path, dest) {
  const size = await remoteSize(repo, path);
  if (existsSync(dest) && statSync(dest).size === size) {
    console.log(`  ✓ ${path} (${(size / 1e6).toFixed(1)} MB, already present)`);
    return;
  }
  mkdirSync(dirname(dest), { recursive: true });
  const url = `https://huggingface.co/${repo}/resolve/main/${path}`;
  const res = await fetch(url, { redirect: "follow" });
  if (!res.ok || !res.body) throw new Error(`download ${url}: HTTP ${res.status}`);
  const tmp = `${dest}.partial`;
  await pipeline(Readable.fromWeb(res.body), createWriteStream(tmp));
  const got = statSync(tmp).size;
  if (got !== size) throw new Error(`${path}: expected ${size} bytes, got ${got}`);
  renameSync(tmp, dest);
  console.log(`  ↓ ${path} (${(size / 1e6).toFixed(1)} MB)`);
}

mkdirSync(out, { recursive: true });
console.log(`fetch-models → ${out}`);

// Qwen3-0.6B: reuse a local copy when this machine already has one (saves 640 MB of download).
const qwenDest = join(out, QWEN.file);
const qwenSize = await remoteSize(QWEN.repo, QWEN.file);
const localCopies = [
  join(homedir(), "Library/Application Support/Reflex/models", QWEN.file),
  join(homedir(), ".config/Reflex/models", QWEN.file),
  join(process.env.APPDATA ?? "", "Reflex/models", QWEN.file),
];
const local = localCopies.find((p) => existsSync(p) && statSync(p).size === qwenSize);
if (!(existsSync(qwenDest) && statSync(qwenDest).size === qwenSize) && local) {
  copyFileSync(local, qwenDest);
  console.log(`  ✓ ${QWEN.file} (copied from ${local})`);
} else {
  await download(QWEN.repo, QWEN.file, qwenDest);
}

for (const f of STT.files) await download(STT.repo, f, join(out, "stt", STT.repo, f));
console.log("fetch-models: done");
