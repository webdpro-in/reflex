// GET /api/releases — the latest Reflex release, straight from GitHub Releases.
// Only artifacts that actually exist are returned; the page shows nothing it can't link to.
// Reads REFLEX_RELEASES_REPO=owner/name (default: webdpro-in/reflex) and optionally GITHUB_TOKEN for a higher rate limit.

const PLATFORMS = [
  { id: "mac-arm64", os: "macOS", label: "macOS — Apple Silicon", test: (n) => /\.dmg$/i.test(n) && /arm64/i.test(n) },
  { id: "mac-x64", os: "macOS", label: "macOS — Intel", test: (n) => /\.dmg$/i.test(n) && /(x64|x86_64|intel)/i.test(n) },
  { id: "win-exe", os: "Windows", label: "Windows — installer (.exe)", test: (n) => /\.exe$/i.test(n) && !/blockmap/i.test(n) },
  { id: "win-msi", os: "Windows", label: "Windows — MSI package", test: (n) => /\.msi$/i.test(n) },
  { id: "linux-appimage", os: "Linux", label: "Linux — AppImage (any distro)", test: (n) => /\.AppImage$/i.test(n) },
  { id: "linux-deb", os: "Linux", label: "Linux — .deb (Ubuntu, Debian)", test: (n) => /\.deb$/i.test(n) },
  { id: "linux-rpm", os: "Linux", label: "Linux — .rpm (Fedora, RHEL)", test: (n) => /\.rpm$/i.test(n) },
];

export function normalize(release) {
  const assets = (release.assets ?? []).filter((a) => a.state === "uploaded" || a.state === undefined);
  const downloads = [];
  for (const p of PLATFORMS) {
    const a = assets.find((x) => p.test(x.name));
    if (!a) continue;
    downloads.push({
      id: p.id,
      os: p.os,
      label: p.label,
      file: a.name,
      url: a.browser_download_url,
      sizeBytes: a.size,
      updatedAt: a.updated_at,
    });
  }
  return {
    configured: true,
    version: String(release.tag_name ?? "").replace(/^v/, ""),
    name: release.name ?? release.tag_name,
    publishedAt: release.published_at,
    notesUrl: release.html_url,
    downloads,
  };
}

export default async function handler(req, res) {
  const repo = process.env.REFLEX_RELEASES_REPO || "webdpro-in/reflex";
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  if (!repo || !/^[\w.-]+\/[\w.-]+$/.test(repo)) {
    res.setHeader("Cache-Control", "s-maxage=60");
    res.status(200).end(JSON.stringify({ configured: false, downloads: [] }));
    return;
  }
  try {
    const r = await fetch(`https://api.github.com/repos/${repo}/releases/latest`, {
      headers: {
        accept: "application/vnd.github+json",
        "user-agent": "reflex-website",
        ...(process.env.GITHUB_TOKEN ? { authorization: `Bearer ${process.env.GITHUB_TOKEN}` } : {}),
      },
    });
    if (r.status === 404) {
      res.setHeader("Cache-Control", "s-maxage=120");
      res.status(200).end(JSON.stringify({ configured: true, version: null, downloads: [] }));
      return;
    }
    if (!r.ok) throw new Error(`GitHub responded ${r.status}`);
    const body = normalize(await r.json());
    res.setHeader("Cache-Control", "s-maxage=300, stale-while-revalidate=3600");
    res.status(200).end(JSON.stringify(body));
  } catch (err) {
    res.setHeader("Cache-Control", "s-maxage=30");
    res.status(502).end(JSON.stringify({ configured: true, error: String(err?.message ?? err), downloads: [] }));
  }
}
