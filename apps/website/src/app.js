// reflex.waspid.com — page behaviour: hero illustration, live downloads, and the “Try Reflex” preview.
(() => {
  const $ = (s) => document.querySelector(s);
  const WAVE = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round"><path d="M6 10v4M9.5 7v10M13 9v6M16.5 5.5v13M20 10v4M2.5 11v2"/></svg>';
  const UP = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5M5.5 11.5 12 5l6.5 6.5"/></svg>';
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;

  // ── OS detection (for the recommended download) ──
  function detectOS() {
    const ua = navigator.userAgent;
    const plat = (navigator.userAgentData && navigator.userAgentData.platform) || navigator.platform || "";
    if (/Win/i.test(plat) || /Windows/i.test(ua)) return { os: "Windows", id: "win-exe" };
    if (/Mac/i.test(plat) || /Mac OS X/i.test(ua)) return { os: "macOS", id: "mac-arm64" };
    if (/Linux/i.test(plat) || /Linux/i.test(ua)) return { os: "Linux", id: "linux-appimage" };
    return { os: "", id: "" };
  }
  const me = detectOS();

  // ── Hero illustration (clearly an illustration; the real agent runs on your computer) ──
  const text = $("#demo-text");
  const go = $("#demo-go");
  const hud = $("#demo-hud");
  const cursor = $("#rx-cursor");
  const display = $("#calc-display");
  const keys = [...document.querySelectorAll(".calc-keys b")];
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  function keyEl(label) {
    return keys.find((k) => k.textContent === label);
  }
  function moveTo(el) {
    const screen = $(".screen").getBoundingClientRect();
    const r = el.getBoundingClientRect();
    cursor.style.left = `${((r.left + r.width / 2 - screen.left) / screen.width) * 100}%`;
    cursor.style.top = `${((r.top + r.height / 2 - screen.top) / screen.height) * 100}%`;
  }
  async function heroLoop() {
    const say = "Open Calculator and calculate 234 multiplied by 87";
    for (;;) {
      text.textContent = "";
      display.textContent = "0";
      go.className = "go";
      go.innerHTML = WAVE;
      hud.classList.remove("on");
      cursor.style.left = "12%";
      cursor.style.top = "70%";
      await sleep(900);
      for (const ch of say) {
        text.textContent += ch;
        if (text.textContent.length === 1) {
          go.className = "go send";
          go.innerHTML = UP;
        }
        await sleep(34);
      }
      await sleep(500);
      text.textContent = "";
      go.className = "go";
      go.innerHTML = WAVE;
      hud.textContent = "Opening Calculator…";
      hud.classList.add("on");
      await sleep(900);
      hud.textContent = "Typing 234 × 87 =";
      let shown = "";
      for (const k of ["2", "3", "4", "×", "8", "7", "="]) {
        const el = keyEl(k);
        if (el) {
          moveTo(el);
          await sleep(430);
          el.classList.add("hit");
          setTimeout(() => el.classList.remove("hit"), 180);
        }
        if (/\d/.test(k)) shown = shown === "0" || /[×=]/.test(shown) ? k : shown + k;
        if (k === "×") shown = "×";
        display.textContent = k === "=" ? "20,358" : /\d/.test(k) ? shown.replace(/^×/, "") : display.textContent;
        await sleep(140);
      }
      hud.textContent = "234 × 87 = 20,358 ✓ checked on screen";
      await sleep(3200);
    }
  }
  go.innerHTML = WAVE;
  if (!reduced) void heroLoop();
  else {
    text.textContent = "Open Calculator and calculate 234 multiplied by 87";
    display.textContent = "20,358";
    hud.textContent = "234 × 87 = 20,358";
    hud.classList.add("on");
  }

  // ── Downloads (live from GitHub Releases) ──
  const fmtSize = (n) => (n >= 1e9 ? `${(n / 1e9).toFixed(2)} GB` : `${Math.round(n / 1e6)} MB`);
  const fmtDate = (s) => (s ? new Date(s).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" }) : "");
  const GROUPS = [
    { os: "macOS", ids: ["mac-arm64", "mac-x64"], note: "macOS 12 or later" },
    { os: "Windows", ids: ["win-exe", "win-msi"], note: "Windows 10 or 11, 64-bit" },
    { os: "Linux", ids: ["linux-appimage", "linux-deb", "linux-rpm"], note: "x64, X11 or Wayland" },
  ];
  async function loadDownloads() {
    const box = $("#downloads");
    const lead = $("#dl-lead");
    let data;
    try {
      const r = await fetch("/api/releases", { headers: { accept: "application/json" } });
      data = await r.json();
    } catch {
      data = { error: "network", downloads: [] };
    }
    const byId = Object.fromEntries((data.downloads || []).map((d) => [d.id, d]));
    if (data.version) lead.textContent = `Reflex ${data.version}${data.publishedAt ? ` · released ${fmtDate(data.publishedAt)}` : ""}. Choose your system:`;
    else if (data.configured === false) lead.textContent = "Downloads appear here as soon as the first release is published.";
    else if (data.error) lead.textContent = "Couldn't reach the release server right now. Please try again in a moment.";
    else lead.textContent = "The first release is being prepared. Installers appear here as soon as they're published.";
    box.innerHTML = "";
    for (const g of GROUPS) {
      const card = document.createElement("div");
      card.className = `dl${g.os === me.os ? " recommended" : ""}`;
      card.innerHTML = `<h3>${g.os}${g.os === me.os ? ' <span style="font-size:13px;color:var(--ink-3);font-weight:500">· your system</span>' : ""}</h3><div style="font-size:14px;color:var(--ink-3)">${g.note}</div>`;
      let any = false;
      for (const id of g.ids) {
        const d = byId[id];
        if (!d) continue;
        any = true;
        const row = document.createElement("div");
        row.className = "item";
        row.innerHTML = `<span class="meta"><b></b><span></span></span><a class="btn small primary">Download</a>`;
        row.querySelector("b").textContent = d.label.replace(/^\w+ — /, "");
        row.querySelector(".meta span").textContent = `${d.file} · ${fmtSize(d.sizeBytes)} · ${fmtDate(d.updatedAt)}`;
        row.querySelector("a").href = d.url;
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
    const hero = $("#hero-download");
    if (mine) {
      hero.href = mine.url;
      hero.textContent = `Download for ${me.os}`;
      $("#hero-fine").textContent = `Reflex ${data.version} · ${fmtSize(mine.sizeBytes)} · Free for macOS, Windows and Linux. Local AI included.`;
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
  for (const b of document.querySelectorAll("#examples button")) {
    b.addEventListener("click", () => {
      input.value = b.textContent;
      explain();
    });
  }
  input.value = "Open Calculator and calculate 234 multiplied by 87";
  explain();
})();
