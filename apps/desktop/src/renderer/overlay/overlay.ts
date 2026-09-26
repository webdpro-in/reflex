import { bridge } from "../shared/bridge.js";

type State =
  | "idle" | "listening" | "looking" | "thinking" | "moving" | "targeting" | "clicking" | "typing" | "scrolling" | "learning"
  | "waiting_confirmation" | "paused" | "stopped" | "completed" | "failed";

type Msg =
  | { op: "config"; accent: string; personality: "off" | "subtle" | "playful"; trail: boolean; origin: { x: number; y: number }; scale: number }
  | { op: "state"; state: State }
  | { op: "move"; from: { x: number; y: number }; to: { x: number; y: number }; duration: number }
  | { op: "jump"; to: { x: number; y: number } }
  | { op: "highlight"; rect: { x: number; y: number; w: number; h: number } | null }
  | { op: "press" }
  | { op: "typing"; on: boolean }
  | { op: "gesture"; name: "nod" | "curious" | "celebrate" | "shake" | "perk" }
  | { op: "visible"; on: boolean }
  | { op: "aura"; on: boolean; phase?: "listening" | "thinking" | "speaking"; level?: number };

const stage = document.getElementById("stage")!;
const cursor = document.getElementById("cursor")!;
const body = document.getElementById("body")!;
const badge = document.getElementById("badge")!;
const eyes = document.getElementById("eyes")!;
const pupils = Array.from(document.querySelectorAll<SVGCircleElement>(".pupil"));
const hl = document.getElementById("highlight")!;
const fx = document.getElementById("fx") as HTMLCanvasElement;
const ctx = fx.getContext("2d")!;
const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");

// Cursor tip offset inside the 34px SVG (tip at 6,3.5 in a 32-unit box).
const TIP = { x: (6 / 32) * 34, y: (3.5 / 32) * 34 };

let origin = { x: 0, y: 0 };
let accent = "#6c5ce7";
let personality: "off" | "subtle" | "playful" = "subtle";
let trailOn = true;
let pos = { x: -100, y: -100 };
let state: State = "idle";
let typing = false;
let anim: { from: { x: number; y: number }; to: { x: number; y: number }; ctrl: { x: number; y: number }; start: number; duration: number } | null = null;
let particles: { x: number; y: number; vx: number; vy: number; life: number; max: number; r: number; color: string }[] = [];
let raf = 0;
let blinkTimer = 0;

function resizeCanvas(): void {
  const dpr = window.devicePixelRatio || 1;
  fx.width = Math.round(innerWidth * dpr);
  fx.height = Math.round(innerHeight * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}
resizeCanvas();
addEventListener("resize", resizeCanvas);

function local(p: { x: number; y: number }): { x: number; y: number } {
  return { x: p.x - origin.x, y: p.y - origin.y };
}

function place(p: { x: number; y: number }, lean = 0): void {
  const l = local(p);
  cursor.style.transform = `translate3d(${l.x - TIP.x}px, ${l.y - TIP.y}px, 0) rotate(${lean}deg)`;
}

function look(dx: number, dy: number): void {
  const len = Math.hypot(dx, dy) || 1;
  const k = Math.min(1, len / 40) * 0.95;
  for (const p of pupils) p.setAttribute("transform", `translate(${((dx / len) * k).toFixed(2)} ${((dy / len) * k).toFixed(2)})`);
}

function ease(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

function tick(now: number): void {
  raf = 0;
  let again = false;
  if (anim) {
    const t = Math.min(1, (now - anim.start) / Math.max(1, anim.duration));
    const e = ease(t);
    const a = anim;
    const x = (1 - e) * (1 - e) * a.from.x + 2 * (1 - e) * e * a.ctrl.x + e * e * a.to.x;
    const y = (1 - e) * (1 - e) * a.from.y + 2 * (1 - e) * e * a.ctrl.y + e * e * a.to.y;
    const dx = a.to.x - a.from.x;
    const lean = personality === "off" || reduced.matches ? 0 : Math.max(-9, Math.min(9, dx / 40)) * Math.sin(Math.PI * t);
    if (trailOn && !reduced.matches && t < 0.95) {
      const l = local({ x, y });
      particles.push({ x: l.x, y: l.y, vx: 0, vy: 0, life: 0, max: 260, r: 3.2, color: accent });
    }
    pos = { x, y };
    place(pos, lean);
    look(dx, a.to.y - a.from.y);
    if (t < 1) again = true;
    else {
      anim = null;
      look(0, 0);
      place(pos, 0);
    }
  }
  if (particles.length) {
    ctx.clearRect(0, 0, innerWidth, innerHeight);
    const next: typeof particles = [];
    for (const p of particles) {
      p.life += 16;
      if (p.life >= p.max) continue;
      p.x += p.vx;
      p.y += p.vy;
      p.vy += p.vx ? 0.12 : 0;
      const k = 1 - p.life / p.max;
      ctx.globalAlpha = 0.55 * k;
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r * (0.4 + 0.6 * k), 0, Math.PI * 2);
      ctx.fill();
      next.push(p);
    }
    ctx.globalAlpha = 1;
    particles = next;
    again = true;
  } else ctx.clearRect(0, 0, innerWidth, innerHeight);
  if (again) raf = requestAnimationFrame(tick);
}

function kick(): void {
  if (!raf) raf = requestAnimationFrame(tick);
}

function ripple(): void {
  const l = local(pos);
  for (let i = 0; i < 14; i++) {
    const a = (i / 14) * Math.PI * 2;
    particles.push({ x: l.x, y: l.y, vx: Math.cos(a) * 1.3, vy: Math.sin(a) * 1.3, life: 0, max: 280, r: 2.2, color: accent });
  }
  kick();
}

function burst(): void {
  if (reduced.matches || personality === "off") return;
  const l = local(pos);
  const colors = [accent, "#f7b731", "#20bf6b", "#fd79a8", "#4b7bec"];
  const n = personality === "playful" ? 26 : 12;
  for (let i = 0; i < n; i++) {
    const a = -Math.PI / 2 + (Math.random() - 0.5) * Math.PI * 1.1;
    const v = 2 + Math.random() * 2.2;
    particles.push({ x: l.x + 10, y: l.y + 6, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 0, max: 620, r: 2 + Math.random() * 1.6, color: colors[i % colors.length] });
  }
  kick();
}

const BADGES: Partial<Record<State, { html: string; tone?: string }>> = {
  listening: { html: '<span class="bars"><span></span><span></span><span></span></span>' },
  looking: { html: '<svg width="12" height="12" viewBox="0 0 24 24" style="vertical-align:-1.5px" fill="none" stroke="#fff" stroke-width="2.6" stroke-linecap="round"><circle cx="11" cy="11" r="6"/><path d="m20 20-4.2-4.2"/></svg>' },
  thinking: { html: '<span class="dots"><span></span><span></span><span></span></span>' },
  stopped: { html: "■", tone: "bad" },
  learning: { html: '<svg width="11" height="11" viewBox="0 0 16 16" style="vertical-align:-1px"><path d="M1.5 3h5A2 2 0 0 1 8.5 5v8.5A1.6 1.6 0 0 0 6.9 12H1.5zM14.5 3h-5A2 2 0 0 0 7.5 5v8.5A1.6 1.6 0 0 1 9.1 12h5.4z" fill="#fff"/></svg>' },
  waiting_confirmation: { html: "?", tone: "warn" },
  paused: { html: "❚❚", tone: "muted" },
  completed: { html: "✓", tone: "good" },
  failed: { html: "!", tone: "bad" },
  scrolling: { html: "⇅" },
};

function renderBadge(): void {
  const b = typing ? { html: '<span class="caret"></span>' } : BADGES[state];
  badge.className = b ? `on ${b.tone ?? ""}` : "";
  badge.innerHTML = b ? b.html : "";
}

function setState(s: State): void {
  state = s;
  document.body.className = `state-${s}${personality === "playful" ? " playful" : ""}`;
  cursor.classList.toggle("hidden", s === "idle");
  hl.classList.toggle("waiting", s === "waiting_confirmation");
  if (s === "idle") {
    hl.classList.remove("on");
    particles = [];
  }
  renderBadge();
  scheduleBlink();
}

function gesture(name: string): void {
  if (personality === "off") return;
  const cls = `g-${name}`;
  document.body.classList.remove(cls);
  void document.body.offsetWidth;
  document.body.classList.add(cls);
  if (name === "celebrate") burst();
  if (name === "curious") look(0, -1);
  setTimeout(() => {
    document.body.classList.remove(cls);
    if (name === "curious") look(0, 0);
  }, 950);
}

function scheduleBlink(): void {
  clearTimeout(blinkTimer);
  if (personality === "off" || state === "idle" || reduced.matches) return;
  blinkTimer = window.setTimeout(() => {
    eyes.classList.add("blink");
    setTimeout(() => eyes.classList.remove("blink"), 120);
    scheduleBlink();
  }, 2600 + Math.random() * 3200);
}

bridge.on<Msg>("cursor", (m) => {
  switch (m.op) {
    case "config":
      origin = m.origin;
      accent = m.accent;
      personality = m.personality;
      trailOn = m.trail;
      document.documentElement.style.setProperty("--accent", accent);
      cursor.classList.toggle("no-eyes", personality === "off");
      setState(state);
      break;
    case "visible":
      stage.classList.toggle("off", !m.on);
      break;
    case "state":
      setState(m.state);
      break;
    case "jump":
      pos = m.to;
      anim = null;
      place(pos);
      break;
    case "move": {
      if (m.duration <= 0 || reduced.matches) {
        pos = m.to;
        anim = null;
        place(pos);
        break;
      }
      const dx = m.to.x - m.from.x;
      const dy = m.to.y - m.from.y;
      const dist = Math.hypot(dx, dy);
      // A gentle arc reads as intentional, human-readable motion.
      const bend = Math.min(80, dist * 0.12) * (dx >= 0 ? -1 : 1);
      const ctrl = { x: (m.from.x + m.to.x) / 2 + (-dy / (dist || 1)) * bend, y: (m.from.y + m.to.y) / 2 + (dx / (dist || 1)) * bend };
      anim = { from: m.from, to: m.to, ctrl, start: performance.now(), duration: m.duration };
      kick();
      break;
    }
    case "highlight": {
      if (!m.rect) {
        hl.classList.remove("on");
        break;
      }
      const l = local({ x: m.rect.x, y: m.rect.y });
      const pad = 3;
      hl.style.left = `${l.x - pad}px`;
      hl.style.top = `${l.y - pad}px`;
      hl.style.width = `${m.rect.w + pad * 2}px`;
      hl.style.height = `${m.rect.h + pad * 2}px`;
      hl.classList.add("on");
      break;
    }
    case "press":
      body.animate([{ transform: "scale(1)" }, { transform: "scale(0.82)" }, { transform: "scale(1)" }], { duration: 220, easing: "ease-out" });
      ripple();
      break;
    case "typing":
      typing = m.on;
      renderBadge();
      break;
    case "gesture":
      gesture(m.name);
      break;
    case "aura":
      aura(m.on, m.phase, m.level);
      break;
  }
});

// ── Voice aura: the whole screen breathes with the conversation (click-through, capture-excluded) ──
const auraEl = document.getElementById("aura")!;
let auraLevel = 0;
function aura(on: boolean, phase?: string, level?: number): void {
  auraEl.classList.toggle("on", on);
  if (phase) auraEl.dataset.phase = phase;
  if (typeof level === "number") {
    // Smooth the microphone level so the glow moves like breathing, not flicker.
    auraLevel = auraLevel * 0.6 + Math.min(1, level * 14) * 0.4;
    auraEl.style.setProperty("--level", auraLevel.toFixed(3));
  }
}
