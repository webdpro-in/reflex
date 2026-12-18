import { useEffect, useState } from 'react';

export const REPO = 'https://github.com/webdpro-in/reflex';
export const RELEASES = `${REPO}/releases/latest`;

// Every installer the release workflow builds. Order = order shown in each card.
const PLATFORMS = [
  { id: 'mac-arm64', os: 'mac', name: 'Apple Silicon', ext: '.dmg', note: 'M1, M2, M3, M4 and later', test: (n) => /\.dmg$/i.test(n) && /arm64/i.test(n) },
  { id: 'mac-x64', os: 'mac', name: 'Intel', ext: '.dmg', note: 'Macs with an Intel processor', test: (n) => /\.dmg$/i.test(n) && /(x64|x86_64|intel)/i.test(n) },
  { id: 'win-exe', os: 'win', name: 'Installer', ext: '.exe', note: 'Recommended for most PCs', test: (n) => /\.exe$/i.test(n) && !/blockmap/i.test(n) },
  { id: 'win-msi', os: 'win', name: 'MSI package', ext: '.msi', note: 'For managed or IT installs', test: (n) => /\.msi$/i.test(n) },
  { id: 'linux-appimage', os: 'linux', name: 'AppImage', ext: '.AppImage', note: 'Any distribution, no install', test: (n) => /\.AppImage$/i.test(n) },
  { id: 'linux-deb', os: 'linux', name: 'Debian package', ext: '.deb', note: 'Ubuntu, Debian, Mint, Pop!_OS', test: (n) => /\.deb$/i.test(n) },
  { id: 'linux-rpm', os: 'linux', name: 'RPM package', ext: '.rpm', note: 'Fedora, RHEL, openSUSE', test: (n) => /\.rpm$/i.test(n) },
];

export const OS_INFO = {
  mac: { label: 'macOS', req: 'macOS 12 or later', steps: 'Open the .dmg and drag Reflex into Applications. First launch: right-click Reflex → Open.' },
  win: { label: 'Windows', req: 'Windows 10 or 11, 64-bit', steps: 'Run the installer. If SmartScreen appears, choose More info → Run anyway.' },
  linux: { label: 'Linux', req: '64-bit (x86_64)', steps: 'AppImage: chmod +x, then run it. Or install the .deb / .rpm with your package manager.' },
};

// Which installer fits this visitor. Apple Silicon is the default for Macs a browser can't identify.
export async function detectSystem() {
  const nav = typeof navigator === 'undefined' ? {} : navigator;
  const ua = nav.userAgent || '';
  const platform = nav.userAgentData?.platform || nav.platform || '';
  const mobile = nav.userAgentData?.mobile || /Android|iPhone|iPad|iPod/i.test(ua) || (/Mac/.test(platform) && nav.maxTouchPoints > 1);
  if (mobile) return { os: null, mobile: true, pick: null };
  if (/Win/i.test(platform) || /Windows/i.test(ua)) return { os: 'win', pick: 'win-exe' };
  if (/Mac/i.test(platform) || /Macintosh|Mac OS X/i.test(ua)) {
    let arch = 'arm64';
    try {
      const hints = await nav.userAgentData?.getHighEntropyValues?.(['architecture']);
      if (hints?.architecture === 'x86') arch = 'x64';
    } catch { /* keep the default */ }
    return { os: 'mac', pick: `mac-${arch}` };
  }
  if (/Linux|X11|CrOS/i.test(platform + ua)) {
    const pick = /Fedora|Red Hat|SUSE|CentOS/i.test(ua) ? 'linux-rpm' : /Ubuntu|Debian|Mint/i.test(ua) ? 'linux-deb' : 'linux-appimage';
    return { os: 'linux', pick };
  }
  return { os: null, pick: null };
}

function fromGitHub(releases) {
  const out = {};
  for (const rel of releases) {
    if (rel.draft || rel.prerelease) continue;
    const version = String(rel.tag_name || '').replace(/^v/, '');
    for (const p of PLATFORMS) {
      if (out[p.id]) continue;
      const a = (rel.assets || []).find((x) => (x.state === 'uploaded' || !x.state) && p.test(x.name));
      if (a) out[p.id] = { file: a.name, url: a.browser_download_url, sizeBytes: a.size, version };
    }
  }
  return out;
}

// Installers keyed by platform id: { file, url, sizeBytes, version }.
export function useReleases() {
  const [state, setState] = useState({ loading: true, version: null, byId: {} });
  useEffect(() => {
    let live = true;
    (async () => {
      try {
        const r = await fetch('/api/releases', { headers: { accept: 'application/json' } });
        const body = r.ok && /json/.test(r.headers.get('content-type') || '') ? await r.json() : null;
        if (body?.downloads?.length) {
          const byId = {};
          for (const d of body.downloads) byId[d.id] = { file: d.file, url: d.url, sizeBytes: d.sizeBytes, version: d.version || body.version };
          if (live) setState({ loading: false, version: body.version, byId });
          return;
        }
        throw new Error('no downloads');
      } catch {
        try {
          // Local preview (no /api) or the function is down: read GitHub directly.
          const r = await fetch('https://api.github.com/repos/webdpro-in/reflex/releases?per_page=6', { headers: { accept: 'application/vnd.github+json' } });
          const list = r.ok ? await r.json() : [];
          const byId = fromGitHub(list);
          const latest = list.find((x) => !x.draft && !x.prerelease);
          if (live) setState({ loading: false, version: latest ? String(latest.tag_name).replace(/^v/, '') : null, byId });
        } catch {
          if (live) setState({ loading: false, version: null, byId: {} });
        }
      }
    })();
    return () => { live = false; };
  }, []);
  return state;
}

export function useSystem() {
  const [sys, setSys] = useState({ os: null, pick: null, pending: true });
  useEffect(() => { detectSystem().then((s) => setSys({ ...s, pending: false })); }, []);
  return sys;
}

const mb = (bytes) => (bytes ? `${Math.round(bytes / 1e6)} MB` : '');

// The one-click button: downloads this visitor's installer, or jumps to the platform list.
export function DownloadButton({ sys, rel, className = 'download-button' }) {
  const asset = sys.pick ? rel.byId[sys.pick] : null;
  const platform = PLATFORMS.find((p) => p.id === sys.pick);
  if (asset && platform) {
    const label = sys.os === 'mac' ? `Download for Mac` : `Download for ${OS_INFO[sys.os].label}`;
    return <a className={className} href={asset.url} download data-os={sys.os}>
      <span>↓</span><em>{label}<small>{platform.name} · {platform.ext} · {mb(asset.sizeBytes)}</small></em>
    </a>;
  }
  return <a className={className} href="#download"><span>↓</span><em>{sys.mobile ? 'Get Reflex for your computer' : 'Download free'}<small>macOS · Windows · Linux</small></em></a>;
}

export function DownloadSection({ sys, rel }) {
  const order = ['mac', 'win', 'linux'].sort((a, b) => (a === sys.os ? -1 : b === sys.os ? 1 : 0));
  return <section id="download" className="download-section">
    <div className="download-head">
      <span>DOWNLOAD · FREE · {rel.version ? `VERSION ${rel.version}` : 'LATEST'}</span>
      <h2>Reflex for every computer.</h2>
      <p>{sys.mobile ? 'Reflex is a desktop app. Open this page on your Mac, Windows or Linux computer — or use the control center from your phone.' : 'We picked the right installer for your computer. Need a different one? Every format is here, free.'}</p>
    </div>
    <div className="download-grid">
      {order.map((os) => <article key={os} className={`os-card${os === sys.os ? ' is-yours' : ''}`}>
        <header><OsIcon os={os}/><div><h3>{OS_INFO[os].label}</h3><small>{OS_INFO[os].req}</small></div>{os === sys.os && <b className="yours-chip">Your system</b>}</header>
        <ul>
          {PLATFORMS.filter((p) => p.os === os).map((p) => {
            const a = rel.byId[p.id];
            const pick = p.id === sys.pick;
            return <li key={p.id}>
              <a className={`format-row${pick ? ' is-pick' : ''}${a ? '' : ' is-missing'}`} href={a ? a.url : RELEASES} {...(a ? { download: true } : {})}>
                <span className="format-ext">{p.ext}</span>
                <span className="format-name"><b>{p.name}</b><i>{p.note}</i></span>
                <span className="format-size">{a ? mb(a.sizeBytes) : rel.loading ? '…' : 'Soon'}</span>
                <span className="format-arrow" aria-hidden="true">↓</span>
              </a>
            </li>;
          })}
        </ul>
        <p className="os-steps">{OS_INFO[os].steps}</p>
      </article>)}
    </div>
    <div className="download-foot">
      <a href={RELEASES}>All releases &amp; release notes ↗</a>
      <a href={`${REPO}#build-from-source`}>Build from source ↗</a>
      <a href="/live">Control center (any device) ↗</a>
    </div>
  </section>;
}

function OsIcon({ os }) {
  if (os === 'mac') return <svg className="os-icon" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M16.4 12.6c0-2.3 1.9-3.4 2-3.5-1.1-1.6-2.8-1.8-3.4-1.8-1.4-.1-2.8.9-3.5.9s-1.8-.8-3-.8c-1.5 0-3 .9-3.8 2.3-1.6 2.8-.4 7 1.2 9.3.8 1.1 1.7 2.4 2.9 2.3 1.2 0 1.6-.7 3-.7s1.8.7 3 .7c1.3 0 2.1-1.1 2.8-2.3.9-1.3 1.3-2.6 1.3-2.6s-2.5-1-2.5-3.8zM14.1 5.8c.6-.8 1.1-1.9 1-3-.9 0-2.1.6-2.7 1.4-.6.7-1.1 1.8-1 2.9 1 .1 2.1-.5 2.7-1.3z"/></svg>;
  if (os === 'win') return <svg className="os-icon" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M3 5.5 10.4 4.5v7H3zm0 13 7.4 1v-7H3zm8.3 1.1L21 21v-8.5h-9.7zm0-15.2v7.1H21V3z"/></svg>;
  return <svg className="os-icon" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 2c-2 0-3.3 1.7-3.3 4.2 0 1.2.3 2.1-.3 3.2C7.1 11.6 5 14 5.3 17c.1 1-.8 1.4-1.3 2-.4.6.1 1.4 1 1.6 1.3.3 2.5.9 3.6 1.3 1 .4 1.8-.1 2.2-.8h2.4c.4.7 1.2 1.2 2.2.8 1.1-.4 2.3-1 3.6-1.3.9-.2 1.4-1 1-1.6-.5-.6-1.4-1-1.3-2 .3-3-1.8-5.4-3.1-7.6-.6-1.1-.3-2-.3-3.2C15.3 3.7 14 2 12 2zm-1.5 4c.4 0 .7.5.7 1.1s-.3 1.1-.7 1.1-.7-.5-.7-1.1.3-1.1.7-1.1zm3 0c.4 0 .7.5.7 1.1s-.3 1.1-.7 1.1-.7-.5-.7-1.1.3-1.1.7-1.1zM12 9c.8 0 1.9.6 1.9 1s-1.1 1-1.9 1-1.9-.6-1.9-1S11.2 9 12 9z"/></svg>;
}
