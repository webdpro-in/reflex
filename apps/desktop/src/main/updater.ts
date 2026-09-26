import { app, shell } from "electron";
import { execFile } from "node:child_process";
import electronUpdater from "electron-updater";

/** macOS can only install updates in place for Developer ID–signed apps (Squirrel.Mac verifies the signature). */
function macDeveloperIdSigned(): Promise<boolean> {
  if (process.platform !== "darwin") return Promise.resolve(true);
  const bundle = app.getPath("exe").replace(/\/Contents\/MacOS\/[^/]+$/, "");
  return new Promise((resolve) =>
    execFile("codesign", ["-dv", "--verbose=2", bundle], { timeout: 5000 }, (_err, _out, stderr) => resolve(/Authority=Developer ID Application/.test(String(stderr)))),
  );
}

/**
 * Updates from GitHub Releases (the same artifacts the website offers). Packaged builds only;
 * checks at startup and every 6 hours. Signed builds download in the background and install on quit;
 * unsigned macOS builds can't self-replace, so Reflex tells the user a new version is available instead.
 */
export function startAutoUpdates(onEvent: (msg: string) => void): void {
  if (!app.isPackaged || process.env.REFLEX_DISABLE_UPDATES === "1") return;
  const { autoUpdater } = electronUpdater;
  // One line per problem in Reflex's own log, not the updater's full HTTP dumps.
  autoUpdater.logger = null;
  void macDeveloperIdSigned().then((signed) => {
    autoUpdater.autoDownload = signed;
    autoUpdater.autoInstallOnAppQuit = signed;
    autoUpdater.on("update-available", (info) => {
      if (!signed) onEvent(`Reflex ${info.version} is available. Download it from reflex.waspid.com.`);
    });
    autoUpdater.on("update-downloaded", (info) => onEvent(`Reflex ${info.version} is ready — it installs when you quit Reflex.`));
    autoUpdater.on("error", (err) => console.error("[reflex] update check failed:", String(err?.message ?? err).split("\n")[0]));
    const check = () => void autoUpdater.checkForUpdates().catch(() => undefined);
    check();
    setInterval(check, 6 * 3600_000).unref();
  });
}

export function openDownloadPage(): void {
  void shell.openExternal("https://reflex.waspid.com/#download");
}
