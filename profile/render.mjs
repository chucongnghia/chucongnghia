// Draws every profile card as an animated SVG (light and dark) into profile/cards/ and writes README.md.
import { readFile, writeFile, mkdir, rm } from "node:fs/promises";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import sharp from "sharp";
import * as simpleIcons from "simple-icons";
import subsetFont from "subset-font";

const require = createRequire(import.meta.url);
const dir = new URL(".", import.meta.url);
const root = new URL("../", dir);
const config = JSON.parse(await readFile(new URL("config.json", dir), "utf8"));

// ---------- data ----------

let data;
let sample = false;
try {
  data = JSON.parse(await readFile(new URL("data/github.json", dir), "utf8"));
} catch (error) {
  if (error.code !== "ENOENT") throw error;
  sample = true;
  data = sampleData();
}

function rng(seed) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

function sampleData() {
  const rand = rng(42);
  const days = [];
  const end = new Date();
  for (let i = 364; i >= 0; i--) {
    const d = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth(), end.getUTCDate() - i));
    const r = rand();
    days.push({ date: d.toISOString().slice(0, 10), count: r < 0.35 ? 0 : Math.floor(rand() * 9) + 1 });
  }
  return {
    login: config.username,
    totals: { commits: 640, prs: 24, issues: 12, stars: 18, repos: 14, followers: 10 },
    languages: [
      { name: "Python", size: 52 }, { name: "TypeScript", size: 20 }, { name: "JavaScript", size: 14 },
      { name: "HTML", size: 8 }, { name: "CSS", size: 4 }, { name: "Shell", size: 2 },
    ],
    calendar: { total: days.reduce((n, d) => n + d.count, 0), days },
  };
}

// ---------- themes ----------

const THEMES = {
  light: { bg: "#FBF3EC", border: "#EAD3CC", text: "#1E0B0C", muted: "#7A5E5A", sq: ["#F1E2DD", "#F7C6BF", "#F08A80", "#E1141A", "#9A0B10"] },
  dark: { bg: "#140A0B", border: "#2E1A1C", text: "#FBF3EC", muted: "#A98F8B", sq: ["#24100F", "#5A0D12", "#9A1218", "#E1141A", "#FF5A5E"] },
};

const hexToRgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const rgbToHex = (c) => "#" + c.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("").toUpperCase();

/** Seven shades from empty to full, interpolated along the theme's square scale. */
function shades7(t) {
  const stops = t.sq.map(hexToRgb);
  return Array.from({ length: 7 }, (_, i) => {
    const p = (i / 6) * (stops.length - 1);
    const a = Math.floor(p);
    const b = Math.min(a + 1, stops.length - 1);
    const f = p - a;
    return rgbToHex(stops[a].map((v, k) => v + (stops[b][k] - v) * f));
  });
}

// ---------- svg helpers ----------

const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const r1 = (n) => Math.round(n * 10) / 10;
const CHAR = 0.6; // JetBrains Mono advance width in em

function text(x, y, s, { size = 16, fill, weight = 400, anchor = "start", cls = "", delay } = {}) {
  const style = delay !== undefined ? ` style="animation-delay:${r1(delay * 1000) / 1000}s"` : "";
  return `<text x="${r1(x)}" y="${r1(y)}" font-size="${size}" fill="${fill}"${weight !== 400 ? ` font-weight="${weight}"` : ""}${anchor !== "start" ? ` text-anchor="${anchor}"` : ""}${cls ? ` class="${cls}"` : ""}${style}>${esc(s)}</text>`;
}

function sq(x, y, s, fill, { rx = s * 0.2, cls = "", delay, extra = "" } = {}) {
  const style = delay !== undefined ? ` style="animation-delay:${Math.round(delay * 1000) / 1000}s"` : "";
  return `<rect x="${r1(x)}" y="${r1(y)}" width="${r1(s)}" height="${r1(s)}" rx="${r1(rx)}" fill="${fill}"${cls ? ` class="${cls}"` : ""}${style}${extra}/>`;
}

function truncate(s, maxChars) {
  return s.length > maxChars ? s.slice(0, maxChars - 1) + "…" : s;
}

function wrap(s, maxChars, maxLines) {
  const lines = [];
  let line = "";
  for (const word of s.split(/\s+/)) {
    if ((line + " " + word).trim().length > maxChars && line) {
      lines.push(line);
      line = word;
    } else line = (line + " " + word).trim();
  }
  if (line) lines.push(line);
  if (lines.length > maxLines) {
    lines.length = maxLines;
    lines[maxLines - 1] = truncate(lines[maxLines - 1] + " …", maxChars);
  }
  return lines;
}

const iconBySlug = new Map(Object.values(simpleIcons).filter((v) => v && v.slug).map((v) => [v.slug, v]));

const LINE_ICONS = {
  linkedin: `<rect x="2.5" y="2.5" width="19" height="19" rx="3"/><path d="M7.5 10.5v6M7.5 7.5v.01M11.5 16.5v-6M11.5 13a2.5 2.5 0 0 1 5 0v3.5"/>`,
  mail: `<rect x="2.5" y="5" width="19" height="14" rx="2"/><path d="M3 6.5l9 6.5 9-6.5"/>`,
  fallback: `<rect x="2.5" y="2.5" width="19" height="19" rx="3"/><path d="M9 8.5L5.5 12 9 15.5M15 8.5l3.5 3.5-3.5 3.5"/>`,
};

function icon(slug, x, y, size, color) {
  const s = size / 24;
  const si = iconBySlug.get(slug);
  if (si) return `<path transform="translate(${r1(x)} ${r1(y)}) scale(${s})" fill="${color}" d="${si.path}"/>`;
  const line = LINE_ICONS[slug] ?? LINE_ICONS.fallback;
  return `<g transform="translate(${r1(x)} ${r1(y)}) scale(${s})" fill="none" stroke="${color}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${line}</g>`;
}

// ---------- fonts and card shell ----------

const fontDir = require.resolve("@fontsource/jetbrains-mono/package.json").replace(/package\.json$/, "files/");
const FONTS = {
  400: await readFile(fontDir + "jetbrains-mono-latin-400-normal.woff2"),
  700: await readFile(fontDir + "jetbrains-mono-latin-700-normal.woff2"),
};

/** Collects the characters each font weight draws in a card body. */
function glyphsByWeight(body) {
  const out = { 400: new Set(), 700: new Set() };
  for (const m of body.matchAll(/<text([^>]*)>([^<]*)<\/text>/g)) {
    const weight = /font-weight="700"/.test(m[1]) ? 700 : 400;
    const s = m[2].replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&");
    for (const ch of s) out[weight].add(ch);
  }
  return out;
}

const ANIM_CSS = (P) => `
.pop,.fade,.drop,.flip,.lit,.noise,.draw,.sweep{animation-duration:${P}s;animation-iteration-count:infinite;animation-fill-mode:both;animation-timing-function:ease-out}
.pop,.drop,.flip{transform-box:fill-box;transform-origin:center}
.pop{animation-name:pop}.fade{animation-name:fade}.drop{animation-name:drop}.flip{animation-name:flip}
.lit{animation-name:lit}.noise{animation-name:noise}.draw{animation-name:draw;animation-timing-function:linear}.sweep{animation-name:sweep;animation-timing-function:ease-in-out}
@keyframes pop{0%{opacity:0;transform:scale(.2)}4%{opacity:1;transform:scale(1)}90%{opacity:1;transform:scale(1)}95%,100%{opacity:0;transform:scale(.2)}}
@keyframes fade{0%{opacity:0}5%{opacity:1}90%{opacity:1}95%,100%{opacity:0}}
@keyframes drop{0%{opacity:0;transform:translateY(-70px)}6%{opacity:1;transform:translateY(0)}90%{opacity:1;transform:translateY(0)}95%,100%{opacity:0;transform:translateY(0)}}
@keyframes flip{0%{opacity:0;transform:scaleX(0)}6%{opacity:1;transform:scaleX(1)}90%{opacity:1;transform:scaleX(1)}95%,100%{opacity:0;transform:scaleX(0)}}
@keyframes lit{0%,24%{opacity:0}29%{opacity:1}90%{opacity:1}95%,100%{opacity:0}}
@keyframes noise{0%{opacity:0}4%,22%{opacity:1}30%,100%{opacity:0}}
@keyframes draw{0%{stroke-dashoffset:var(--len)}30%,92%{stroke-dashoffset:0;opacity:1}96%,100%{stroke-dashoffset:0;opacity:0}}
@keyframes sweep{0%,40%{transform:translateX(-260px)}58%,100%{transform:translateX(1100px)}}
@media (prefers-reduced-motion:reduce){*{animation:none!important}}`;

async function shell({ w, h, t, body, P, label, usesSample }) {
  const badge = usesSample && sample
    ? `<rect x="${w - 140}" y="18" width="118" height="26" rx="6" fill="none" stroke="${t.border}"/>${text(w - 81, 36, "Sample data", { size: 12, fill: t.muted, anchor: "middle" })}`
    : "";
  const full = body + badge;
  const glyphs = glyphsByWeight(full);
  let faces = "";
  for (const weight of [400, 700]) {
    if (!glyphs[weight].size) continue;
    const font = await subsetFont(FONTS[weight], [...glyphs[weight]].join(""), { targetFormat: "woff2" });
    faces += `@font-face{font-family:"JBM";font-weight:${weight};src:url(data:font/woff2;base64,${font.toString("base64")}) format("woff2")}`;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(label)}">
<title>${esc(label)}</title>
<style>${faces}text{font-family:"JBM",ui-monospace,monospace}${ANIM_CSS(P)}</style>
<rect x="1" y="1" width="${w - 2}" height="${h - 2}" rx="14" fill="${t.bg}" stroke="${t.border}" stroke-width="2"/>
${full}
</svg>
`;
}

function title(t, s, x = 40, y = 52) {
  return sq(x, y - 15, 14, t.sq[3], { rx: 3 }) + text(x + 24, y, s, { size: 20, fill: t.text, weight: 700 });
}

// ---------- pixel font ----------

const PIXEL = {
  A: [".###.", "#...#", "#...#", "#####", "#...#", "#...#", "#...#"],
  B: ["####.", "#...#", "#...#", "####.", "#...#", "#...#", "####."],
  C: [".###.", "#...#", "#....", "#....", "#....", "#...#", ".###."],
  D: ["####.", "#...#", "#...#", "#...#", "#...#", "#...#", "####."],
  E: ["#####", "#....", "#....", "####.", "#....", "#....", "#####"],
  F: ["#####", "#....", "#....", "####.", "#....", "#....", "#...."],
  G: [".###.", "#...#", "#....", "#.###", "#...#", "#...#", ".####"],
  H: ["#...#", "#...#", "#...#", "#####", "#...#", "#...#", "#...#"],
  I: [".###.", "..#..", "..#..", "..#..", "..#..", "..#..", ".###."],
  J: ["..###", "...#.", "...#.", "...#.", "...#.", "#..#.", ".##.."],
  K: ["#...#", "#..#.", "#.#..", "##...", "#.#..", "#..#.", "#...#"],
  L: ["#....", "#....", "#....", "#....", "#....", "#....", "#####"],
  M: ["#...#", "##.##", "#.#.#", "#.#.#", "#...#", "#...#", "#...#"],
  N: ["#...#", "#...#", "##..#", "#.#.#", "#..##", "#...#", "#...#"],
  O: [".###.", "#...#", "#...#", "#...#", "#...#", "#...#", ".###."],
  P: ["####.", "#...#", "#...#", "####.", "#....", "#....", "#...."],
  Q: [".###.", "#...#", "#...#", "#...#", "#.#.#", "#..#.", ".##.#"],
  R: ["####.", "#...#", "#...#", "####.", "#.#..", "#..#.", "#...#"],
  S: [".####", "#....", "#....", ".###.", "....#", "....#", "####."],
  T: ["#####", "..#..", "..#..", "..#..", "..#..", "..#..", "..#.."],
  U: ["#...#", "#...#", "#...#", "#...#", "#...#", "#...#", ".###."],
  V: ["#...#", "#...#", "#...#", "#...#", "#...#", ".#.#.", "..#.."],
  W: ["#...#", "#...#", "#...#", "#.#.#", "#.#.#", "#.#.#", ".#.#."],
  X: ["#...#", "#...#", ".#.#.", "..#..", ".#.#.", "#...#", "#...#"],
  Y: ["#...#", "#...#", ".#.#.", "..#..", "..#..", "..#..", "..#.."],
  Z: ["#####", "....#", "...#.", "..#..", ".#...", "#....", "#####"],
  " ": [".....", ".....", ".....", ".....", ".....", ".....", "....."],
  "-": [".....", ".....", ".....", "#####", ".....", ".....", "....."],
};

function nameBitmap(name) {
  const letters = [...name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[đĐ]/g, "D").toUpperCase()];
  if (letters.length > 8) throw new Error(`config.name must be at most 8 letters, got "${name}"`);
  const cols = [];
  letters.forEach((ch, i) => {
    const g = PIXEL[ch];
    if (!g) throw new Error(`config.name has a letter the pixel font cannot draw: "${ch}"`);
    if (i) cols.push(Array(7).fill(false));
    for (let c = 0; c < 5; c++) cols.push(g.map((row) => row[c] === "#"));
  });
  return cols; // cols[x][y]
}

// ---------- photo ----------

async function facePixels() {
  const { file, crop } = config.photo;
  const img = sharp(new URL(file, dir).pathname);
  const meta = await img.metadata();
  const side = Math.round(Math.min(meta.width, meta.height) * crop.size);
  const left = Math.round(meta.width * crop.left);
  const top = Math.round(meta.height * crop.top);
  const { data: px } = await img
    .extract({ left, top, width: Math.min(side, meta.width - left), height: Math.min(side, meta.height - top) })
    .resize(40, 40, { fit: "fill" })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const at = (i) => [px[i * 3], px[i * 3 + 1], px[i * 3 + 2]];
  const corners = [0, 39, 1560, 1599].map(at);
  const bg = [0, 1, 2].map((k) => corners.reduce((n, c) => n + c[k], 0) / 4);
  const lum = [];
  const isBg = [];
  for (let i = 0; i < 1600; i++) {
    const c = at(i);
    isBg.push(Math.hypot(c[0] - bg[0], c[1] - bg[1], c[2] - bg[2]) < 38);
    lum.push(0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]);
  }
  const fg = lum.filter((_, i) => !isBg[i]).sort((a, b) => a - b);
  const lo = fg[Math.floor(fg.length * 0.02)] ?? 0;
  const hi = fg[Math.floor(fg.length * 0.98)] ?? 255;
  return lum.map((l, i) => (isBg[i] ? null : Math.min(1, Math.max(0, (l - lo) / Math.max(1, hi - lo)))));
}

const FACE = await facePixels();

// ---------- cards ----------

async function header(t, mode) {
  const P = 14;
  const shades = shades7(t);
  let body = "";
  // face: 40x40 grid
  const fx = 50, fy = 50, fp = 8, fs = 6.6;
  for (let i = 0; i < 1600; i++) {
    const x = i % 40, y = Math.floor(i / 40);
    const v = FACE[i];
    const level = v === null ? 0 : 1 + Math.round((mode === "light" ? 1 - v : v) * 5);
    const dist = Math.hypot(x - 19.5, y - 19.5) / 28;
    body += sq(fx + x * fp, fy + y * fp, fs, shades[level], { rx: 1.4, cls: "pop", delay: dist * P * 0.2 });
  }
  // name grid
  const bmp = nameBitmap(config.name);
  const cols = bmp.length + 4, rows = 11;
  const p = Math.min(800 / cols, 230 / rows), s = p * 0.84;
  const gx = 440, gy = 50;
  const rand = rng(7);
  let base = "", noise = "", lit = "", clip = "";
  for (let x = 0; x < cols; x++) {
    for (let y = 0; y < rows; y++) {
      const X = gx + x * p, Y = gy + y * p;
      const on = bmp[x - 2]?.[y - 2] ?? false;
      base += sq(X, Y, s, t.sq[0]);
      const r = rand();
      const nl = r < 0.4 ? 0 : r < 0.65 ? 1 : r < 0.85 ? 2 : r < 0.95 ? 3 : 4;
      if (nl) noise += sq(X, Y, s, t.sq[nl], { cls: "noise", delay: rand() * P * 0.03, extra: ` opacity="0"` });
      if (on) {
        lit += sq(X, Y, s, t.sq[3], { cls: "lit", delay: (x / cols) * P * 0.12 });
        clip += `<rect x="${r1(X)}" y="${r1(Y)}" width="${r1(s)}" height="${r1(s)}" rx="${r1(s * 0.2)}"/>`;
      }
    }
  }
  body += `<defs><clipPath id="name">${clip}</clipPath><linearGradient id="glow" x1="0" x2="1"><stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset=".5" stop-color="#fff" stop-opacity="${mode === "dark" ? 0.55 : 0.6}"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient></defs>`;
  body += base + noise + lit;
  body += `<g clip-path="url(#name)"><rect x="${gx}" y="${gy}" width="220" height="${rows * p}" fill="url(#glow)" class="sweep" style="transform:translateX(-260px)"/></g>`;
  body += text(gx, 330, truncate(config.role, 64), { size: 19, fill: t.text, cls: "fade", delay: P * 0.28 });
  body += text(gx, 370, `${config.location}  ·  @${config.username}`, { size: 16, fill: t.muted, cls: "fade", delay: P * 0.3 });
  return shell({ w: 1280, h: 420, t, body, P, label: `${config.fullName}: ${config.role}, ${config.location}` });
}

async function about(t) {
  const P = 12;
  const items = config.about;
  const h = 110 + items.length * 60;
  let body = title(t, "About") + text(140, 52, "$ git log --graph", { size: 15, fill: t.muted });
  const lx = 58, y0 = 100, len = (items.length - 1) * 60;
  body += `<path d="M${lx} ${y0} V${y0 + len}" stroke="${t.sq[2]}" stroke-width="3" fill="none" stroke-dasharray="${len}" class="draw" style="--len:${len}"/>`;
  items.forEach((it, i) => {
    const y = y0 + i * 60, d = (i / items.length) * P * 0.25;
    const hash = createHash("sha1").update(it.message).digest("hex").slice(0, 7);
    body += sq(lx - 8, y - 8, 16, i === 0 ? t.sq[4] : t.sq[3], { rx: 3, cls: "pop", delay: d });
    let x = 90;
    body += text(x, y + 6, hash, { size: 17, fill: t.sq[3], cls: "fade", delay: d });
    x += 8 * 17 * CHAR + 14;
    if (i === 0) {
      body += text(x, y + 6, "(HEAD -> main)", { size: 17, fill: t.sq[4], weight: 700, cls: "fade", delay: d });
      x += 15 * 17 * CHAR;
    }
    body += text(x, y + 6, truncate(it.message, Math.floor((1080 - x) / (17 * CHAR))), { size: 17, fill: t.text, cls: "fade", delay: d });
    body += text(1240, y + 6, it.date, { size: 15, fill: t.muted, anchor: "end", cls: "fade", delay: d });
  });
  return shell({ w: 1280, h, t, body, P, label: `About: ${items.map((i) => i.message).join("; ")}` });
}

async function stack(t) {
  const P = 12;
  const items = config.stack.slice(0, 16);
  const rows = Math.ceil(items.length / 8);
  const gap = 12, tw = (1200 - 7 * gap) / 8, th = 140;
  const h = 90 + rows * (th + gap) + 18;
  let body = title(t, "Stack");
  items.forEach((it, i) => {
    const x = 40 + (i % 8) * (tw + gap), y = 80 + Math.floor(i / 8) * (th + gap);
    const d = (i / items.length) * P * 0.25;
    body += `<g class="flip" style="animation-delay:${r1(d * 100) / 100}s">`;
    body += `<rect x="${r1(x)}" y="${y}" width="${r1(tw)}" height="${th}" rx="10" fill="${t.sq[0]}" stroke="${t.border}"/>`;
    body += icon(it.icon, x + tw / 2 - 22, y + 30, 44, t.text);
    body += text(x + tw / 2, y + 112, truncate(it.name, 12), { size: 15, fill: t.text, anchor: "middle" });
    body += `</g>`;
  });
  return shell({ w: 1280, h, t, body, P, label: `Stack: ${items.map((i) => i.name).join(", ")}` });
}

const fmt = (n) => (n >= 10000 ? (n / 1000).toFixed(n >= 100000 ? 0 : 1) + "k" : String(n));

async function stats(t) {
  const P = 11;
  const T = data.totals;
  const items = [["commits", T.commits], ["PRs", T.prs], ["issues", T.issues], ["stars", T.stars], ["repos", T.repos]];
  let body = title(t, "Stats") + text(590, 52, "commits: last 12 months", { size: 12, fill: t.muted, anchor: "end" });
  const base = 316, bp = 24, bs = 20;
  items.forEach(([label, n], i) => {
    const cx = 70 + i * 112;
    const blocks = Math.min(9, Math.max(1, Math.round(Math.log10(n + 1) * 4)));
    for (let b = 0; b < blocks; b++) {
      for (let c = 0; c < 3; c++) {
        const shade = n === 0 ? t.sq[0] : t.sq[Math.min(4, 2 + Math.floor((b / 9) * 3))];
        body += sq(cx + c * bp, base - (b + 1) * bp, bs, shade, { rx: 3, cls: "drop", delay: (i * 0.04 + b * 0.018) * P });
      }
    }
    const top = base - blocks * bp - 12;
    body += text(cx + bp * 1.5 - 2, top, fmt(n), { size: 22, fill: t.text, weight: 700, anchor: "middle", cls: "fade", delay: (i * 0.04 + blocks * 0.018) * P });
    body += text(cx + bp * 1.5 - 2, base + 30, label, { size: 15, fill: t.muted, anchor: "middle" });
  });
  return shell({ w: 630, h: 380, t, body, P, usesSample: true, label: `Stats: ${items.map(([l, n]) => `${n} ${l}`).join(", ")}` });
}

function languageShares() {
  const { exclude = [], top = 5 } = config.languages ?? {};
  if (top > 5) throw new Error("config.languages.top must be at most 5: the grid has six shades including Other");
  const langs = data.languages.filter((l) => !exclude.includes(l.name));
  const total = langs.reduce((n, l) => n + l.size, 0) || 1;
  const head = langs.slice(0, top).map((l) => ({ name: l.name, pct: (l.size / total) * 100 }));
  const rest = 100 - head.reduce((n, l) => n + l.pct, 0);
  if (rest > 0.5) head.push({ name: "Other", pct: rest });
  // largest-remainder rounding to exactly 100 squares
  const cells = head.map((l) => ({ ...l, n: Math.floor(l.pct) }));
  let left = 100 - cells.reduce((n, l) => n + l.n, 0);
  [...cells].sort((a, b) => (b.pct % 1) - (a.pct % 1)).forEach((l) => { if (left > 0) { l.n++; left--; } });
  return cells.filter((l) => l.n > 0);
}

async function languages(t) {
  const P = 12;
  const shades = shades7(t);
  const order = [6, 5, 4, 3, 2, 1];
  const langs = languageShares();
  let body = title(t, "Languages");
  let k = 0;
  langs.forEach((l, li) => {
    for (let j = 0; j < l.n; j++, k++) {
      body += sq(40 + (k % 10) * 26, 80 + Math.floor(k / 10) * 26, 22, shades[order[li]], { rx: 4, cls: "pop", delay: k * 0.0028 * P });
    }
    const y = 96 + li * 34;
    body += sq(334, y - 13, 16, shades[order[li]], { rx: 3 });
    body += text(360, y, truncate(l.name, 14), { size: 16, fill: t.text });
    body += text(592, y, `${l.n}%`, { size: 16, fill: t.muted, anchor: "end" });
  });
  return shell({ w: 630, h: 380, t, body, P, usesSample: true, label: `Languages: ${langs.map((l) => `${l.name} ${l.n}%`).join(", ")}` });
}

function streaks(days) {
  let best = { len: 0 }, run = null;
  for (const d of days) {
    if (d.count > 0) {
      run = run ? { ...run, end: d.date, len: run.len + 1 } : { start: d.date, end: d.date, len: 1 };
      if (run.len > best.len) best = run;
    } else run = null;
  }
  let i = days.length - 1;
  if (i >= 0 && days[i].count === 0) i--;
  const end = i;
  while (i >= 0 && days[i].count > 0) i--;
  const current = end > i ? { start: days[i + 1].date, end: days[end].date, len: end - i } : { len: 0 };
  return { best, current };
}

const shortDate = (s) => new Date(s + "T00:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

async function streak(t) {
  const P = 14;
  const days = data.calendar.days;
  const { best, current } = streaks(days);
  const counts = days.map((d) => d.count).filter((c) => c > 0).sort((a, b) => a - b);
  const q = [0.25, 0.5, 0.75].map((f) => counts[Math.floor(counts.length * f)] ?? 1);
  const level = (c) => (c === 0 ? 0 : c <= q[0] ? 1 : c <= q[1] ? 2 : c <= q[2] ? 3 : 4);
  const offset = new Date(days[0].date + "T00:00:00Z").getUTCDay();
  const gx = 40, gy = 84, p = 15, s = 12;
  let body = title(t, "Streak") + text(150, 52, `${shortDate(days[0].date)} – ${shortDate(days.at(-1).date)}`, { size: 14, fill: t.muted });
  const inBest = (d) => best.len && d >= best.start && d <= best.end;
  let lit = "", li = 0;
  days.forEach((d, i) => {
    const col = Math.floor((i + offset) / 7), row = (i + offset) % 7;
    const x = gx + col * p, y = gy + row * p;
    body += sq(x, y, s, t.sq[level(d.count)], { rx: 2.5, cls: "pop", delay: col * 0.0035 * P });
    if (inBest(d.date)) {
      lit += sq(x - 1.5, y - 1.5, s + 3, t.sq[4], { rx: 3, cls: "lit", delay: (li++ / Math.max(1, best.len)) * P * 0.2, extra: ` stroke="${t.text}" stroke-width="1"` });
    }
  });
  body += lit;
  // legend
  body += text(gx, 228, "Less", { size: 12, fill: t.muted });
  for (let l = 0; l < 5; l++) body += sq(gx + 40 + l * 15, 218, 12, t.sq[l], { rx: 2.5 });
  body += text(gx + 122, 228, "More", { size: 12, fill: t.muted });
  body += sq(gx + 180, 217, 14, t.sq[4], { rx: 3, extra: ` stroke="${t.text}" stroke-width="1"` });
  body += text(gx + 202, 228, "longest streak", { size: 12, fill: t.muted });
  // numbers
  const panel = [
    ["Total contributions", fmt(data.calendar.total), "in the last year"],
    ["Current streak", `${current.len} day${current.len === 1 ? "" : "s"}`, current.len ? `${shortDate(current.start)} – ${shortDate(current.end)}` : "start one today"],
    ["Longest streak", `${best.len} day${best.len === 1 ? "" : "s"}`, best.len ? `${shortDate(best.start)} – ${shortDate(best.end)}` : "—"],
  ];
  panel.forEach(([label, value, sub], i) => {
    const y = 92 + i * 68;
    body += text(880, y, label, { size: 13, fill: t.muted, cls: "fade", delay: P * (0.05 + i * 0.03) });
    body += text(880, y + 28, value, { size: 26, fill: i === 2 ? t.sq[4] : t.text, weight: 700, cls: "fade", delay: P * (0.05 + i * 0.03) });
    body += text(1240, y + 28, sub, { size: 12, fill: t.muted, anchor: "end", cls: "fade", delay: P * (0.05 + i * 0.03) });
  });
  return shell({ w: 1280, h: 300, t, body, P, usesSample: true, label: `Streak: ${data.calendar.total} contributions in the last year, current streak ${current.len} days, longest streak ${best.len} days` });
}

async function projectsHeading(t) {
  const P = 10;
  let body = title(t, "Projects", 40, 62) + text(180, 62, "$ ls ~/repos", { size: 15, fill: t.muted });
  for (let i = 0; i < 24; i++) body += sq(760 + i * 20, 46, 16, t.sq[[1, 2, 3, 4, 3, 2][i % 6]], { rx: 3, cls: "pop", delay: i * 0.01 * P });
  return shell({ w: 1280, h: 100, t, body, P, label: "Projects" });
}

async function project(t, pr, idx) {
  const P = 10;
  const shades = shades7(t);
  let body = icon("fallback", 36, 32, 26, t.sq[3]);
  body += text(74, 53, truncate(pr.name, 30), { size: 22, fill: t.text, weight: 700, cls: "fade", delay: 0.02 * P });
  wrap(pr.description, 56, 3).forEach((line, i) => {
    body += text(40, 96 + i * 24, line, { size: 15, fill: t.muted, cls: "fade", delay: (0.05 + i * 0.02) * P });
  });
  body += sq(40, 170, 14, shades[[6, 4, 5, 3][idx % 4]], { rx: 3, cls: "pop", delay: 0.12 * P });
  body += text(62, 182, pr.language, { size: 14, fill: t.text });
  let x = 590;
  [...(pr.tags ?? [])].reverse().forEach((tag, i) => {
    const w = tag.length * 13 * CHAR + 20;
    x -= w;
    body += `<g class="pop" style="animation-delay:${r1((0.14 + i * 0.03) * P * 100) / 100}s"><rect x="${r1(x)}" y="164" width="${r1(w)}" height="26" rx="6" fill="${t.sq[0]}" stroke="${t.border}"/>${text(x + w / 2, 182, tag, { size: 13, fill: t.text, anchor: "middle" })}</g>`;
    x -= 8;
  });
  return shell({ w: 630, h: 220, t, body, P, label: `${pr.name}: ${pr.description} (${pr.language})` });
}

async function link(t, l) {
  const P = 10;
  const body = `<g class="pop" style="animation-delay:${r1(0.03 * P)}s">${icon(l.icon, 40, 27, 30, t.sq[3])}</g>` +
    text(88, 50, l.label, { size: 20, fill: t.text, weight: 700, cls: "fade", delay: 0.06 * P });
  return shell({ w: 300, h: 84, t, body, P, label: l.label });
}

async function footer(t) {
  const P = 12;
  let body = text(40, 52, "$ git push origin main", { size: 18, fill: t.text, cls: "fade", delay: 0 });
  const n = 48;
  for (let i = 0; i < n; i++) body += sq(40 + i * 25, 78, 20, t.sq[i < n - 1 ? 3 : 4], { rx: 3, cls: "pop", delay: P * (0.03 + (i / n) * 0.2) });
  body += text(40, 140, "Everything up-to-date", { size: 18, fill: t.sq[4], weight: 700, cls: "fade", delay: P * 0.25 });
  body += text(1240, 140, `@${config.username}`, { size: 14, fill: t.muted, anchor: "end" });
  return shell({ w: 1280, h: 170, t, body, P, label: "git push origin main: Everything up-to-date" });
}

// ---------- output ----------

const cardsDir = new URL("cards/", dir);
await rm(cardsDir, { recursive: true, force: true });
await mkdir(cardsDir, { recursive: true });

const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const jobs = [
  ["header", (t, m) => header(t, m)],
  ["about", about],
  ["stack", stack],
  ["stats", stats],
  ["languages", languages],
  ["streak", streak],
  ["projects", projectsHeading],
  ...config.projects.slice(0, 4).map((p, i) => [`project-${slug(p.name)}`, (t) => project(t, p, i)]),
  ...config.links.map((l) => [`link-${slug(l.label)}`, (t) => link(t, l)]),
  ["footer", footer],
];
for (const [name, make] of jobs) {
  for (const mode of ["light", "dark"]) {
    await writeFile(new URL(`${name}-${mode}.svg`, cardsDir), await make(THEMES[mode], mode));
  }
}

const pic = (name, alt, width) =>
  `<picture><source media="(prefers-color-scheme: dark)" srcset="profile/cards/${name}-dark.svg"><img src="profile/cards/${name}-light.svg" width="${width}" alt="${esc(alt)}"></picture>`;

const T = data.totals;
const readme = `<!-- Generated by profile/render.mjs from profile/config.json. Edit the config, not this file. -->
<div align="center">

${pic("header", `${config.fullName}: ${config.role}, ${config.location}`, "100%")}

${pic("about", `About ${config.fullName}`, "100%")}

${pic("stack", `Stack: ${config.stack.map((s) => s.name).join(", ")}`, "100%")}

${pic("stats", `GitHub stats: ${T.commits} commits, ${T.prs} pull requests, ${T.issues} issues, ${T.stars} stars, ${T.repos} repos`, "49%")} ${pic("languages", "Most used languages", "49%")}

${pic("streak", `${data.calendar.total} contributions in the last year`, "100%")}

${pic("projects", "Projects", "100%")}

${config.projects.slice(0, 4).map((p) => `<a href="${esc(p.url)}">${pic(`project-${slug(p.name)}`, `${p.name}: ${p.description}`, "49%")}</a>`).reduce((out, s, i) => out + s + (i % 2 ? "\n\n" : " "), "").trim()}

${config.links.map((l) => `<a href="${esc(l.url)}">${pic(`link-${slug(l.label)}`, l.label, "23%")}</a>`).join(" ")}

${pic("footer", "git push origin main: Everything up-to-date", "100%")}

</div>
`;
await writeFile(new URL("README.md", root), readme);
console.log(`Rendered ${jobs.length * 2} cards${sample ? " with sample data" : ""}.`);
