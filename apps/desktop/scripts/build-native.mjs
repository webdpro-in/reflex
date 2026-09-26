// Builds the macOS accessibility helper as a universal binary (arm64 + x86_64).
import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const native = join(here, "..", "native");
const bin = join(native, "bin");
mkdirSync(bin, { recursive: true });

if (process.platform !== "darwin") {
  console.log("build-native: macOS helper is only built on macOS (Windows/Linux helpers are scripts).");
  process.exit(0);
}
const src = join(native, "macos", "ReflexAX.swift");
const arm = join(bin, "reflex-ax-arm64");
const x64 = join(bin, "reflex-ax-x64");
execFileSync("swiftc", ["-O", "-target", "arm64-apple-macos12", "-o", arm, src], { stdio: "inherit" });
execFileSync("swiftc", ["-O", "-target", "x86_64-apple-macos12", "-o", x64, src], { stdio: "inherit" });
execFileSync("lipo", ["-create", arm, x64, "-output", join(bin, "reflex-ax")], { stdio: "inherit" });
console.log("build-native: native/bin/reflex-ax (universal)");
