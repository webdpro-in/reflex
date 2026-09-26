// electron-builder afterPack hook: keep only the llama.cpp binaries for the architecture being
// packaged (one installer per arch). Signing happens in after-sign.cjs (after Electron fuses are set).
const { existsSync, readdirSync, rmSync } = require("node:fs");
const { join } = require("node:path");

const ARCH = { 0: "ia32", 1: "x64", 2: "armv7l", 3: "arm64", 4: "universal" };

exports.default = async function afterPack(ctx) {
  const arch = ARCH[ctx.arch] ?? String(ctx.arch);
  const platform = ctx.electronPlatformName;
  const resources = platform === "darwin" ? join(ctx.appOutDir, `${ctx.packager.appInfo.productFilename}.app`, "Contents", "Resources") : join(ctx.appOutDir, "resources");
  const llamaDir = join(resources, "app.asar.unpacked", "node_modules", "@node-llama-cpp");
  if (existsSync(llamaDir)) {
    const want = platform === "darwin" ? (arch === "arm64" ? /^mac-arm64/ : /^mac-x64/) : platform === "win32" ? new RegExp(`^win-${arch}`) : new RegExp(`^linux-${arch}`);
    // CUDA builds are large; Vulkan covers NVIDIA/AMD/Intel GPUs and CPU is the universal fallback.
    const keep = readdirSync(llamaDir).filter((d) => want.test(d) && !/cuda/.test(d));
    if (!keep.length) throw new Error(`no llama.cpp binaries for ${platform}-${arch} (have: ${readdirSync(llamaDir).join(", ")}). Run scripts/ensure-llama-binaries.mjs.`);
    for (const d of readdirSync(llamaDir)) if (!keep.includes(d)) rmSync(join(llamaDir, d), { recursive: true, force: true });
    console.log(`  • llama.cpp binaries for ${platform}-${arch}: ${keep.join(", ")}`);
  }
};
