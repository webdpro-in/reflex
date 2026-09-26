// reflex.waspid.com — page behaviour: the drawn landscape, the hero demo, navigation,
// live downloads (GitHub Releases) and the “Try Reflex” preview.
(() => {
  document.documentElement.classList.remove("no-js");
  const $ = (s) => document.querySelector(s);
  const $$ = (s) => [...document.querySelectorAll(s)];
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const RELEASES_REPO = "webdpro-in/reflex";

  // ── The landscape: grass and flowers, drawn in SVG (seeded, so it looks the same every visit) ──
  function rng(seed) {
    return () => {
      seed |= 0;
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const NS = "http://www.w3.org/2000/svg";
  const topY = (x) => {
    const t = x / 1600;
    return 262 - 132 * (t * t * (3 - 2 * t)) + 6 * Math.sin(x / 97);
  };
  function drawLandscape() {
    const hill = $("#hill-path");
    if (!hill) return;
    let d = "M0 " + topY(0).toFixed(1);
    for (let x = 20; x <= 1600; x += 20) d += ` L${x} ${topY(x).toFixed(1)}`;
    hill.setAttribute("d", d + " L1600 420 L0 420 Z");
    const rand = rng(7);
    const greens = ["#5f9a37", "#6fae42", "#86c055", "#4c862e", "#9dcd68", "#3f7a2a"];
    const blade = (x, base, h, lean, color, width) => {
      const p = document.createElementNS(NS, "path");
      p.setAttribute("d", `M${x.toFixed(1)} ${base.toFixed(1)} Q${(x + lean * 0.35).toFixed(1)} ${(base - h * 0.6).toFixed(1)} ${(x + lean).toFixed(1)} ${(base - h).toFixed(1)}`);
      p.setAttribute("stroke", color);
      p.setAttribute("stroke-width", width.toFixed(2));
      p.setAttribute("stroke-linecap", "round");
      p.setAttribute("fill", "none");
      return p;
    };
    const back = $("#blades");
    const frag = document.createDocumentFragment();
    for (let i = 0; i < 620; i++) {
      const x = rand() * 1600;
      const near = 0.7 + 0.7 * (x / 1600);
      const base = topY(x) + 4 + rand() * 40;
      frag.append(blade(x, base, (8 + rand() * 30) * near, (rand() - 0.5) * 20, greens[(rand() * greens.length) | 0], 1 + rand() * 1.4));
    }
    back.append(frag);
    back.classList.add("sway-a");
    // Flowers: white petals, yellow hearts — more of them on the near (right) side.
    const flowers = $("#flowers");
    const ff = document.createDocumentFragment();
    for (let i = 0; i < 80; i++) {
      const x = 1600 * (0.25 + 0.75 * Math.sqrt(rand()));
      const y = topY(x) + 10 + rand() * 150;
      const r = 1.6 + rand() * 2.6 + ((y - 150) / 270) * 2.2;
      const stem = blade(x, y + r * 3.2, r * 3.2, (rand() - 0.5) * 4, "#5f9a37", 1);
      const petal = document.createElementNS(NS, "circle");
      petal.setAttribute("cx", x.toFixed(1));
      petal.setAttribute("cy", y.toFixed(1));
      petal.setAttribute("r", r.toFixed(1));
      petal.setAttribute("fill", rand() > 0.8 ? "#fff6c8" : "#ffffff");
      const heart = document.createElementNS(NS, "circle");
      heart.setAttribute("cx", x.toFixed(1));
      heart.setAttribute("cy", y.toFixed(1));
      heart.setAttribute("r", (r * 0.38).toFixed(1));
      heart.setAttribute("fill", "#f2c230");
      ff.append(stem, petal, heart);
    }
    flowers.append(ff);
    // Soft, out-of-focus grass in the foreground for depth.
    const front = $("#blades-front");
    const fr = document.createDocumentFragment();
    for (let i = 0; i < 110; i++) {
      const x = rand() * 1600;
      const base = 440;
      fr.append(blade(x, base, 40 + rand() * 90, (rand() - 0.5) * 40, greens[(rand() * 4) | 0], 2 + rand() * 3));
    }
    front.append(fr);
  }
  drawLandscape();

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

  // ── Hero demo: “Open Notes and type …” (an illustration; the real agent runs on your computer) ──
  const WAVE = '<svg class="i" viewBox="0 0 24 24"><path d="M6 10v4M9.5 7v10M13 9v6M16.5 5.5v13M20 10v4M2.5 11v2"/></svg>';
  const UP = '<svg class="i" viewBox="0 0 24 24"><path d="M12 19V5M5.5 11.5 12 5l6.5 6.5"/></svg>';
  const device = $("#device");
  const cursor = $("#rx-cursor");
  const barText = $("#demo-text");
  const go = $("#demo-go");
  const wave = $("#demo-wave");
  const list = $("#demo-list");
  const title = $("#demo-title");
  const body = $("#demo-body");
  const date = $("#demo-date");
  const toast = $("#demo-toast");
  const toastText = $("#demo-toast-text");
  const newBtn = $("#demo-new");
  const initialList = list.innerHTML;
  const initial = { title: title.textContent, body: body.textContent, date: date.textContent };

  function point(el, fx = 0.5, fy = 0.5) {
    const d = device.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    cursor.style.left = `${r.left - d.left + r.width * fx - 6}px`;
    cursor.style.top = `${r.top - d.top + r.height * fy - 4}px`;
  }
  function rest() {
    cursor.style.left = "16%";
    cursor.style.top = "74%";
  }
  function press(el) {
    cursor.classList.remove("press");
    void cursor.getBoundingClientRect();
    cursor.classList.add("press");
    el?.classList.add("hit");
    setTimeout(() => el?.classList.remove("hit"), 220);
  }
  function idleBar() {
    barText.textContent = "Ask anything";
    barText.classList.add("placeholder");
    go.innerHTML = WAVE;
    wave.classList.remove("live");
  }
  function reset() {
    list.innerHTML = initialList;
    title.textContent = initial.title;
    body.textContent = initial.body;
    date.textContent = initial.date;
    title.classList.remove("typing");
    toast.classList.remove("on");
    idleBar();
    rest();
  }
  const TASKS = [
    { text: "Buy milk, eggs and bread", ms: "0.4 s" },
    { text: "Call Mom at 6 pm", ms: "0.4 s" },
    { text: "Book the dentist for Tuesday", ms: "0.4 s" },
  ];
  async function heroLoop() {
    for (let n = 0; ; n++) {
      const task = TASKS[n % TASKS.length];
      const say = `Open Notes and type: ${task.text}`;
      reset();
      await sleep(1100);
      barText.classList.remove("placeholder");
      barText.textContent = "";
      for (const ch of say) {
        barText.textContent += ch;
        if (barText.textContent.length === 1) go.innerHTML = UP;
        await sleep(34);
      }
      await sleep(420);
      go.style.transform = "scale(0.9)";
      await sleep(120);
      go.style.transform = "";
      barText.textContent = "Reflex is working — say stop, pause or resume";
      go.innerHTML = WAVE;
      wave.classList.add("live");
      await sleep(300);
      point(newBtn);
      await sleep(620);
      press(newBtn);
      for (const li of list.children) li.classList.remove("sel");
      const li = document.createElement("li");
      li.className = "sel new";
      li.innerHTML = "<b>New Note</b><span>No additional text</span>";
      list.prepend(li);
      title.textContent = "";
      body.textContent = "";
      date.textContent = "Just now";
      title.classList.add("typing");
      await sleep(280);
      point(title, 0.04, 0.6);
      await sleep(520);
      for (const ch of task.text) {
        title.textContent += ch;
        li.querySelector("b").textContent = title.textContent;
        await sleep(26);
      }
      title.classList.remove("typing");
      toastText.textContent = `Done in ${task.ms} · nothing said out loud`;
      toast.classList.add("on");
      idleBar();
      rest();
      await sleep(3400);
    }
  }
  idleBar();
  if (!reduced) void heroLoop();
  else {
    title.textContent = "Buy milk, eggs and bread";
    body.textContent = "";
    toastText.textContent = "Done in 0.4 s · nothing said out loud";
    toast.classList.add("on");
  }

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
