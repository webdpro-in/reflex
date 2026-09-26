// Generates Reflex icons (app icon + tray/presence icons) as PNGs with a tiny
// supersampling rasterizer — no native image dependencies required.
import { deflateSync } from "node:zlib";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, "..", "build", "icons");
mkdirSync(out, { recursive: true });

const CRC = new Int32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});
function crc32(buf) {
  let c = -1;
  for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function png(w, h, rgba) {
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 4 + 1)] = 0;
    rgba.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw, { level: 9 })), chunk("IEND", Buffer.alloc(0))]);
}

function inPoly(px, py, pts) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i];
    const [xj, yj] = pts[j];
    if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
function distToSeg(px, py, [ax, ay], [bx, by]) {
  const dx = bx - ax;
  const dy = by - ay;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}
function hex(c) {
  const n = parseInt(c.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** Render layers (in 32-unit space) to an RGBA buffer with 4×4 supersampling. */
function render(size, layers) {
  const buf = Buffer.alloc(size * size * 4);
  const S = 4;
  const k = 32 / size;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < S; sy++) {
        for (let sx = 0; sx < S; sx++) {
          const px = (x + (sx + 0.5) / S) * k;
          const py = (y + (sy + 0.5) / S) * k;
          let cr = 0, cg = 0, cb = 0, ca = 0;
          for (const L of layers) {
            if (!L.hit(px, py)) continue;
            const [lr, lg, lb] = typeof L.color === "function" ? L.color(px, py) : L.color;
            const la = L.alpha ?? 1;
            cr = lr * la + cr * (1 - la);
            cg = lg * la + cg * (1 - la);
            cb = lb * la + cb * (1 - la);
            ca = la + ca * (1 - la);
          }
          r += cr; g += cg; b += cb; a += ca;
        }
      }
      const n = S * S;
      const i = (y * size + x) * 4;
      const A = a / n;
      buf[i] = A ? Math.round(r / n / A) : 0;
      buf[i + 1] = A ? Math.round(g / n / A) : 0;
      buf[i + 2] = A ? Math.round(b / n / A) : 0;
      buf[i + 3] = Math.round(A * 255);
    }
  }
  return buf;
}

const ARROW = [[6, 3.5], [26, 16.2], [16.6, 17.8], [12.2, 27.4]];
const arrowFill = (color) => ({ hit: (x, y) => inPoly(x, y, ARROW), color });
const arrowStroke = (color, w) => ({ hit: (x, y) => ARROW.some((p, i) => distToSeg(x, y, p, ARROW[(i + 1) % ARROW.length]) <= w / 2), color });
const circle = (cx, cy, r, color, alpha = 1) => ({ hit: (x, y) => Math.hypot(x - cx, y - cy) <= r, color, alpha });
const rect = (x0, y0, x1, y1, color) => ({ hit: (x, y) => x >= x0 && x <= x1 && y >= y0 && y <= y1, color });
const roundRect = (x0, y0, x1, y1, rad, color) => ({
  hit: (x, y) => {
    if (x < x0 || x > x1 || y < y0 || y > y1) return false;
    const cx = Math.min(Math.max(x, x0 + rad), x1 - rad);
    const cy = Math.min(Math.max(y, y0 + rad), y1 - rad);
    return Math.hypot(x - cx, y - cy) <= rad;
  },
  color,
});

const ACCENT = hex("#6C5CE7");
const WHITE = [255, 255, 255];
const INK = [27, 24, 48];
const BLACK = [0, 0, 0];

// App icon: rounded square, soft gradient, white arrow with eyes (the Reflex cursor).
function appIcon(size) {
  const grad = (x, y) => {
    const t = (x + y) / 64;
    return [Math.round(108 - 30 * t), Math.round(92 - 40 * t), Math.round(231 - 20 * t)];
  };
  const shrink = (pts, s, ox, oy) => pts.map(([x, y]) => [ox + (x - 16) * s + 16, oy + (y - 16) * s + 16]);
  const A = shrink(ARROW, 0.78, 1.2, 0.6);
  return render(size, [
    roundRect(1.5, 1.5, 30.5, 30.5, 7, grad),
    { hit: (x, y) => A.some((p, i) => distToSeg(x, y, p, A[(i + 1) % A.length]) <= 0.9), color: [230, 226, 255] },
    { hit: (x, y) => inPoly(x, y, A), color: WHITE },
    circle(16 + (12.4 - 16) * 0.78 + 1.2, 16 + (14.6 - 16) * 0.78 + 0.6, 1.55, INK),
    circle(16 + (16.4 - 16) * 0.78 + 1.2, 16 + (16.2 - 16) * 0.78 + 0.6, 1.55, INK),
  ]);
}

// Tray icons: monochrome templates on macOS, accent-colored elsewhere.
function trayLayers(state, color) {
  const layers = state === "idle" ? [arrowStroke(color, 2.4)] : [arrowFill(color)];
  if (state === "paused") layers.push(rect(21, 20, 23.2, 29, color), rect(25.8, 20, 28, 29, color));
  if (state === "waiting") layers.push(circle(25, 24.5, 4.6, color));
  return layers;
}

function eraseEyes(buf, size) {
  // Punch transparent eyes into filled template icons.
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const px = ((x + 0.5) * 32) / size;
      const py = ((y + 0.5) * 32) / size;
      if (Math.hypot(px - 12.4, py - 14.6) <= 1.9 || Math.hypot(px - 16.4, py - 16.2) <= 1.9) buf[(y * size + x) * 4 + 3] = 0;
    }
  }
  return buf;
}

for (const size of [16, 32, 64, 128, 256, 512, 1024]) writeFileSync(join(out, `icon-${size}.png`), png(size, size, appIcon(size)));
writeFileSync(join(here, "..", "build", "icon.png"), png(1024, 1024, appIcon(1024)));

for (const state of ["idle", "working", "paused", "waiting"]) {
  for (const [suffix, size] of [["", 16], ["@2x", 32]]) {
    const t = trayLayers(state, BLACK);
    const tb = render(size, t);
    if (state !== "idle") eraseEyes(tb, size);
    writeFileSync(join(out, `tray-${state}Template${suffix}.png`), png(size, size, tb));
  }
  for (const [suffix, size] of [["", 16], ["@2x", 32], ["@3x", 48]]) {
    const c = render(size, [...trayLayers(state, ACCENT), ...(state === "idle" ? [] : [circle(12.4, 14.6, 1.8, WHITE), circle(16.4, 16.2, 1.8, WHITE)])]);
    writeFileSync(join(out, `tray-${state}${suffix}.png`), png(size, size, c));
  }
}
console.log(`icons → ${out}`);
