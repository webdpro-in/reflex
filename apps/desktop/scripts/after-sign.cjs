// electron-builder afterSign hook (runs after Electron fuses are flipped and after any real signing).
// macOS without a Developer ID certificate: sign the whole bundle with the hardened-runtime entitlements so
// it verifies ("unidentified developer" → Open Anyway) instead of "damaged". If a local signing identity
// is configured (REFLEX_SIGN_IDENTITY), use it: every build then has the same
// identity, so macOS permissions (Accessibility, Microphone) survive rebuilds. Otherwise sign ad-hoc.
// With CSC_LINK / CSC_NAME set, electron-builder has already signed (and can notarize) with a Developer ID.
const { execFileSync } = require("node:child_process");
const { join } = require("node:path");

function localIdentity() {
  // Opt-in only: set REFLEX_SIGN_IDENTITY to a code-signing identity whose key codesign may use.
  const name = process.env.REFLEX_SIGN_IDENTITY;
  if (!name) return null;
  try {
    const out = execFileSync("security", ["find-identity", "-v", "-p", "codesigning"], { encoding: "utf8" });
    return out.includes(`"${name}"`) ? name : null;
  } catch {
    return null;
  }
}

exports.default = async function afterSign(ctx) {
  if (ctx.electronPlatformName !== "darwin" || process.env.CSC_LINK || process.env.CSC_NAME) return;
  const app = join(ctx.appOutDir, `${ctx.packager.appInfo.productFilename}.app`);
  const entitlements = join(__dirname, "..", "build", "entitlements.mac.plist");
  let identity = localIdentity() ?? "-";
  const sign = (id) => execFileSync("codesign", ["--force", "--deep", "--options", "runtime", "--entitlements", entitlements, "--sign", id, app], { stdio: "inherit" });
  try {
    sign(identity);
  } catch (err) {
    if (identity === "-") throw err;
    console.log(`  • couldn't sign with “${identity}” (${err.message.split("\n")[0]}); signing ad-hoc instead`);
    identity = "-";
    sign(identity);
  }
  execFileSync("codesign", ["--verify", "--deep", "--strict", app], { stdio: "inherit" });
  console.log(`  • signed (${identity === "-" ? "ad-hoc" : identity}) and verified ${app}`);
};
