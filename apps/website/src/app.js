// reflex.waspid.com — page behaviour: the drawn landscape, the hero demo, navigation,
// live downloads (GitHub Releases) and the “Try Reflex” preview.
(() => {
  document.documentElement.classList.remove("no-js");
  const $ = (s) => document.querySelector(s);
  const $$ = (s) => [...document.querySelectorAll(s)];
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const RELEASES_REPO = "webdpro-in/reflex";

  // ── Navigation ──
  const stage = $(".stage");
  const floatNav = $("#float-nav");
  let ticking = false;
  const onScroll = () => {
    if (ticking) return;
    ticking = true;
    requestAnimationFrame(() => {
      ticking = false;
      floatNav.classList.toggle("on", stage.getBoundingClientRect().bottom < 90);
    });
  };
  addEventListener("scroll", onScroll, { passive: true });
  onScroll();
  const menuBtn = $("#menu-btn");
  const menu = $("#mobile-menu");
  const setMenu = (open) => {
    menu.hidden = !open;
    menuBtn.setAttribute("aria-expanded", String(open));
  };
  menuBtn.addEventListener("click", () => setMenu(menu.hidden));
  menu.addEventListener("click", (e) => {
    if (e.target.closest("a")) setMenu(false);
  });
  addEventListener("keydown", (e) => {
    if (e.key === "Escape") setMenu(false);
  });

  // ── Reveal sections as they scroll into view ──
  const reveals = $$(".reveal");
  if ("IntersectionObserver" in window && !reduced) {
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (!e.isIntersecting) continue;
          e.target.classList.add("in");
          io.unobserve(e.target);
        }
      },
      { rootMargin: "0px 0px -8% 0px" },
    );
    for (const el of reveals) {
      const siblings = [...el.parentElement.children].filter((c) => c.classList.contains("reveal"));
      el.style.transitionDelay = `${Math.min(siblings.indexOf(el), 5) * 70}ms`;
      io.observe(el);
    }
  } else for (const el of reveals) el.classList.add("in");

  // ── Hero showcase: websites Reflex works on, drifting up and down behind the land ──
  const WAVE = '<svg class="i" viewBox="0 0 24 24"><path d="M6 10v4M9.5 7v10M13 9v6M16.5 5.5v13M20 10v4M2.5 11v2"/></svg>';
  const UP = '<svg class="i" viewBox="0 0 24 24"><path d="M12 19V5M5.5 11.5 12 5l6.5 6.5"/></svg>';
  const showcase = $("#showcase");
  // Each column loops seamlessly: its cards are repeated once, and the track moves by half its height.
  for (const track of $$(".showcase .track")) {
    for (const card of [...track.children]) {
      const copy = card.cloneNode(true);
      copy.setAttribute("aria-hidden", "true");
      track.append(copy);
    }
  }
  // Point each card's cursor at the control it presses (measured, so it fits any layout).
  function aimCursors() {
    for (const card of $$(".showcase .site")) {
      const target = card.querySelector(".target");
      if (!target) continue;
      const c = card.getBoundingClientRect();
      const t = target.getBoundingClientRect();
      if (!c.width) continue;
      card.style.setProperty("--tx", `${((t.left + t.width * 0.55 - c.left) / c.width) * 100}%`);
      card.style.setProperty("--ty", `${((t.top + t.height * 0.55 - c.top) / c.height) * 100}%`);
    }
  }
  aimCursors();
  addEventListener("resize", aimCursors);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(aimCursors);

  // The big Reflex bar types each request, works on it, and the matching website lights up.
  const barText = $("#demo-text");
  const go = $("#demo-go");
  const wave = $("#demo-wave");
  const tasks = [...new Map($$(".showcase .site").map((c) => [c.dataset.k, c.querySelector(".task > span:last-child").textContent])).entries()];
  function idleBar() {
    barText.textContent = "Ask anything";
    barText.classList.add("placeholder");
    go.innerHTML = WAVE;
    wave.classList.remove("live");
  }
  async function barLoop() {
    for (let n = 0; ; n++) {
      const [k, text] = tasks[n % tasks.length];
      idleBar();
      await sleep(1000);
      barText.classList.remove("placeholder");
      barText.textContent = "";
      for (const ch of text) {
        barText.textContent += ch;
        if (barText.textContent.length === 1) go.innerHTML = UP;
        await sleep(32);
      }
      await sleep(380);
      go.style.transform = "scale(0.9)";
      await sleep(120);
      go.style.transform = "";
      go.innerHTML = WAVE;
      wave.classList.add("live");
      barText.textContent = "Reflex is working — say stop, pause or resume";
      for (const c of $$(`.showcase .site[data-k="${k}"]`)) c.classList.add("focus");
      await sleep(2600);
      for (const c of $$(".showcase .site.focus")) c.classList.remove("focus");
    }
  }
  idleBar();
  if (!reduced && showcase) void barLoop();

  // ── OS detection (for the recommended download) ──
  function detectOS() {
    const ua = navigator.userAgent;
    const plat = (navigator.userAgentData && navigator.userAgentData.platform) || navigator.platform || "";
    if (/Win/i.test(plat) || /Windows/i.test(ua)) return { os: "Windows", id: "win-exe" };
    if (/Mac/i.test(plat) || /Mac OS X/i.test(ua)) return { os: "macOS", id: "mac-arm64" };
    if (/Linux/i.test(plat) || (/Linux/i.test(ua) && !/Android/i.test(ua))) return { os: "Linux", id: "linux-appimage" };
    return { os: "", id: "" };
  }
  const me = detectOS();

  // ── Downloads: live from GitHub Releases (via /api/releases, or GitHub directly as a fallback) ──
  const PLATFORMS = [
    { id: "mac-arm64", label: "Apple silicon (M1 and later)", test: (n) => /\.dmg$/i.test(n) && /arm64/i.test(n) },
    { id: "mac-x64", label: "Intel", test: (n) => /\.dmg$/i.test(n) && /(x64|x86_64|intel)/i.test(n) },
    { id: "win-exe", label: "Installer (.exe)", test: (n) => /\.exe$/i.test(n) && !/blockmap/i.test(n) },
    { id: "win-msi", label: "MSI package", test: (n) => /\.msi$/i.test(n) },
    { id: "linux-appimage", label: "AppImage (any distribution)", test: (n) => /\.AppImage$/i.test(n) },
    { id: "linux-deb", label: ".deb (Ubuntu, Debian)", test: (n) => /\.deb$/i.test(n) },
    { id: "linux-rpm", label: ".rpm (Fedora, RHEL)", test: (n) => /\.rpm$/i.test(n) },
  ];
  const GROUPS = [
    { os: "macOS", ids: ["mac-arm64", "mac-x64"], note: "macOS 12 or later" },
    { os: "Windows", ids: ["win-exe", "win-msi"], note: "Windows 10 or 11, 64-bit" },
    { os: "Linux", ids: ["linux-appimage", "linux-deb", "linux-rpm"], note: "64-bit, X11 or Wayland" },
  ];
  const fmtSize = (n) => (n >= 1e9 ? `${(n / 1e9).toFixed(2)} GB` : `${Math.round(n / 1e6)} MB`);
  const fmtDate = (s) => (s ? new Date(s).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" }) : "");

  function fromGitHub(release) {
    const assets = release.assets || [];
    const downloads = [];
    for (const p of PLATFORMS) {
      const a = assets.find((x) => p.test(x.name));
      if (a) downloads.push({ id: p.id, file: a.name, url: a.browser_download_url, sizeBytes: a.size, updatedAt: a.updated_at });
    }
    return { version: String(release.tag_name || "").replace(/^v/, ""), publishedAt: release.published_at, notesUrl: release.html_url, downloads };
  }
  async function fetchRelease() {
    try {
      const r = await fetch("/api/releases", { headers: { accept: "application/json" } });
      if (r.ok && (r.headers.get("content-type") || "").includes("json")) {
        const data = await r.json();
        if (data.version && data.downloads && data.downloads.length) return data;
      }
    } catch {
      // fall through to GitHub
    }
    const r = await fetch(`https://api.github.com/repos/${RELEASES_REPO}/releases/latest`, { headers: { accept: "application/vnd.github+json" } });
    if (r.status === 404) return { version: null, downloads: [] };
    if (!r.ok) throw new Error(`GitHub ${r.status}`);
    return fromGitHub(await r.json());
  }

  async function loadDownloads() {
    const box = $("#downloads");
    const lead = $("#dl-lead");
    let data;
    try {
      data = await fetchRelease();
    } catch {
      data = { error: true, downloads: [] };
    }
    const byId = Object.fromEntries((data.downloads || []).map((d) => [d.id, d]));
    if (data.version) lead.textContent = `Reflex ${data.version}${data.publishedAt ? ` · released ${fmtDate(data.publishedAt)}` : ""} — free, for every system.`;
    else if (data.error) lead.textContent = "Couldn't reach the release server right now — use “All releases” below, or try again in a moment.";
    else lead.textContent = "The next release is being prepared. Installers appear here as soon as they're published.";
    if (data.notesUrl) $("#all-releases").href = data.notesUrl;
    box.innerHTML = "";
    for (const g of GROUPS) {
      const card = document.createElement("div");
      card.className = `dl${g.os === me.os ? " recommended" : ""}`;
      const h = document.createElement("h3");
      h.textContent = g.os;
      if (g.os === me.os) {
        const b = document.createElement("span");
        b.className = "you-badge";
        b.textContent = "Your system";
        h.append(b);
      }
      const note = document.createElement("div");
      note.className = "os-note";
      note.textContent = g.note;
      card.append(h, note);
      let any = false;
      for (const id of g.ids) {
        const d = byId[id];
        if (!d) continue;
        any = true;
        const row = document.createElement("div");
        row.className = "item";
        row.innerHTML = '<span class="meta"><b></b><span></span></span><a class="btn dark sm">Download</a>';
        row.querySelector("b").textContent = PLATFORMS.find((p) => p.id === id).label;
        row.querySelector(".meta span").textContent = `${fmtSize(d.sizeBytes)} · ${d.file}`;
        row.querySelector("a").href = d.url;
        row.querySelector("a").setAttribute("aria-label", `Download ${d.file}`);
        card.append(row);
      }
      if (!any) {
        const m = document.createElement("div");
        m.className = "missing";
        m.textContent = data.version ? `No ${g.os} installer in this release yet.` : "Not published yet.";
        card.append(m);
      }
      box.append(card);
    }
    const mine = byId[me.id] || (me.os === "macOS" && byId["mac-x64"]);
    if (mine) {
      for (const a of $$("[data-download]")) a.href = mine.url;
      const heroLabel = $("#hero-download span");
      if (heroLabel) heroLabel.textContent = `Download for ${me.os}`;
      $("#hero-fine").textContent = `Reflex ${data.version} · ${fmtSize(mine.sizeBytes)} · Free for macOS, Windows and Linux · Works offline`;
      $("#badge").lastChild.textContent = ` Reflex ${data.version} is here`;
    }
  }
  void loadDownloads();

  // ── Try Reflex: the real instruction parser, in the browser ──
  const form = $("#try-form");
  const input = $("#try-input");
  const plan = $("#try-plan");
  function render(steps) {
    plan.innerHTML = "";
    for (const s of steps) {
      const li = document.createElement("li");
      if (s.note) li.className = "note";
      if (s.title) {
        const b = document.createElement("b");
        b.textContent = s.title;
        li.append(b, document.createTextNode(s.detail ? ` — ${s.detail}` : ""));
      } else li.textContent = s.detail;
      plan.append(li);
    }
  }
  function explain() {
    const t = input.value.trim();
    if (!t || !window.ReflexPreview) return;
    render(window.ReflexPreview.explain(t));
  }
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    explain();
  });
  for (const b of $$("#examples button")) {
    b.addEventListener("click", () => {
      input.value = b.textContent;
      explain();
    });
  }
  input.value = "Hey Reflex, can you open chrome and serch for webdpro";
  explain();

  const year = $("#year");
  if (year) year.textContent = String(new Date().getFullYear());
})();
