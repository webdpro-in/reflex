// Makes sure node_modules has the prebuilt llama.cpp binaries for what we package (npm only installs
// the host's). macOS: arm64 (Metal) + x64. `--for linux,win` adds x64 CPU + Vulkan builds for
// cross-packaging (CUDA is left out: Vulkan covers NVIDIA, AMD and Intel GPUs at a fraction of the size).
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const repo = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const version = JSON.parse(readFileSync(join(repo, "node_modules", "node-llama-cpp", "package.json"), "utf8")).version;
const extra = (process.argv.find((a) => a.startsWith("--for="))?.slice(6) ?? "").split(",").filter(Boolean);
const wanted = [
  ...(process.platform === "darwin" ? ["mac-arm64-metal", "mac-x64"] : []),
  ...(extra.includes("linux") ? ["linux-x64", "linux-x64-vulkan"] : []),
  ...(extra.includes("win") ? ["win-x64", "win-x64-vulkan"] : []),
];
for (const pkg of wanted) {
  const dest = join(repo, "node_modules", "@node-llama-cpp", pkg);
  if (existsSync(join(dest, "package.json")) && JSON.parse(readFileSync(join(dest, "package.json"), "utf8")).version === version) {
    console.log(`  ✓ @node-llama-cpp/${pkg}@${version}`);
    continue;
  }
  const tmp = join(repo, "node_modules", ".cache", "llama-pack");
  mkdirSync(tmp, { recursive: true });
  const file = execFileSync("npm", ["pack", `@node-llama-cpp/${pkg}@${version}`, "--pack-destination", tmp, "--silent"], { encoding: "utf8" }).trim().split("\n").pop();
  rmSync(dest, { recursive: true, force: true });
  mkdirSync(dest, { recursive: true });
  execFileSync("tar", ["-xzf", join(tmp, file), "-C", dest, "--strip-components", "1"]);
  console.log(`  ↓ @node-llama-cpp/${pkg}@${version}`);
}
