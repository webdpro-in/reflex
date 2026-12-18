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

// Newest published release first. Each platform comes from the newest release that has it,
// so a platform still building (or a failed job) falls back to the previous version.
export function normalize(releases) {
  const list = (Array.isArray(releases) ? releases : [releases]).filter((r) => r && !r.draft && !r.prerelease);
  const latest = list[0];
  if (!latest) return { configured: true, version: null, downloads: [] };
  const downloads = [];
  for (const p of PLATFORMS) {
    for (const release of list) {
      const a = (release.assets ?? []).find((x) => (x.state === "uploaded" || x.state === undefined) && p.test(x.name));
      if (!a) continue;
      downloads.push({
        id: p.id,
        os: p.os,
        label: p.label,
        file: a.name,
        url: a.browser_download_url,
        sizeBytes: a.size,
        updatedAt: a.updated_at,
        version: String(release.tag_name ?? "").replace(/^v/, ""),
      });
      break;
    }
  }
  return {
    configured: true,
    version: String(latest.tag_name ?? "").replace(/^v/, ""),
    name: latest.name ?? latest.tag_name,
    publishedAt: latest.published_at,
    notesUrl: latest.html_url,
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
    const r = await fetch(`https://api.github.com/repos/${repo}/releases?per_page=6`, {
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
