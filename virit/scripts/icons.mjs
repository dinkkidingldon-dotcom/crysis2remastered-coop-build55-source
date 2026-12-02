// Generates the VIRIT app icon and splash screens (Android, iOS, web) from vector art.
// Usage: node scripts/icons.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BG = '#121416';

// a cluster of faceted virit shards with infected veins, centred in a 512 box
const crystal = `
  <defs>
    <linearGradient id="gL" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#d6b2ff"/><stop offset="1" stop-color="#5b1fa8"/></linearGradient>
    <linearGradient id="gR" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#9c5cf0"/><stop offset="1" stop-color="#2c0b5c"/></linearGradient>
    <linearGradient id="gC" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f4e8ff"/><stop offset="1" stop-color="#8d4ce6"/></linearGradient>
    <radialGradient id="glow" cx="0.5" cy="0.62" r="0.5"><stop offset="0" stop-color="#a45cff" stop-opacity="0.55"/><stop offset="1" stop-color="#a45cff" stop-opacity="0"/></radialGradient>
  </defs>
  <ellipse cx="256" cy="300" rx="210" ry="190" fill="url(#glow)"/>
  <g stroke="#1a0833" stroke-width="4" stroke-linejoin="round">
    <polygon points="150,250 112,300 128,404 176,404 188,300" fill="url(#gR)"/>
    <polygon points="150,250 188,300 176,404 150,404" fill="url(#gL)" opacity="0.9"/>
    <polygon points="364,226 404,286 388,404 336,404 326,290" fill="url(#gR)"/>
    <polygon points="364,226 326,290 336,404 362,404" fill="url(#gL)" opacity="0.9"/>
    <polygon points="256,62 330,176 306,420 206,420 182,176" fill="url(#gR)"/>
    <polygon points="256,62 182,176 206,420 248,420 240,180" fill="url(#gL)"/>
    <polygon points="256,62 240,180 248,420 272,420 268,182" fill="url(#gC)" opacity="0.85"/>
  </g>
  <path d="M96 418 C150 404 196 430 256 420 C316 410 360 432 416 416" fill="none" stroke="#3a1260" stroke-width="18" stroke-linecap="round"/>
  <path d="M108 412 C 150 398 200 424 256 414 C 312 404 360 426 404 410" fill="none" stroke="#b56cff" stroke-width="3" stroke-linecap="round" opacity="0.9"/>
  <path d="M206 420 C 196 446 170 456 150 476 M306 420 C 318 444 350 452 372 474 M256 420 L256 470" fill="none" stroke="#9446e8" stroke-width="4" stroke-linecap="round" opacity="0.8"/>`;

const plate = (r) => `<rect width="512" height="512" rx="${r}" fill="${BG}"/>
  <rect width="512" height="512" rx="${r}" fill="url(#plate)"/>
  <defs><radialGradient id="plate" cx="0.5" cy="0.35" r="0.75"><stop offset="0" stop-color="#2a2f34"/><stop offset="1" stop-color="#0c0d0f"/></radialGradient></defs>`;

// a geometric wordmark drawn with strokes, so it needs no font on the build machine
const wordmark = (x, y, h, color) => {
  const s = h / 100, w = 62 * s, gap = 22 * s, sw = 14 * s;
  const L = [
    (o) => `M${o} ${y} L${o + w / 2} ${y + h} L${o + w} ${y}`,
    (o) => `M${o + w / 4} ${y} L${o + w / 4} ${y + h}`,
    (o) => `M${o} ${y + h} L${o} ${y} L${o + w * 0.8} ${y} L${o + w} ${y + h * 0.18} L${o + w} ${y + h * 0.36} L${o + w * 0.8} ${y + h * 0.5} L${o} ${y + h * 0.5} M${o + w * 0.5} ${y + h * 0.5} L${o + w} ${y + h}`,
    (o) => `M${o + w / 4} ${y} L${o + w / 4} ${y + h}`,
    (o) => `M${o} ${y} L${o + w} ${y} M${o + w / 2} ${y} L${o + w / 2} ${y + h}`,
  ];
  const widths = [w, w / 2, w, w / 2, w];
  const total = widths.reduce((a, b) => a + b, 0) + gap * 4;
  let o = x - total / 2, d = '';
  L.forEach((f, i) => { d += f(o) + ' '; o += widths[i] + gap; });
  return `<path d="${d}" fill="none" stroke="${color}" stroke-width="${sw}" stroke-linejoin="miter" stroke-linecap="square"/>`;
};

const svg = (w, h, body) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${body}</svg>`);
const iconFull = (r) => svg(512, 512, plate(r) + `<g transform="translate(51 46) scale(0.8)">${crystal}</g>`);
const iconFg = svg(512, 512, `<g transform="translate(128 120) scale(0.5)">${crystal}</g>`);
const splash = (w, h) => {
  const m = Math.min(w, h), k = (m * 0.36) / 512;
  const cx = w / 2, cy = h / 2 - m * 0.08;
  return svg(w, h, `<rect width="${w}" height="${h}" fill="#0b0a0e"/>
    <g transform="translate(${cx - 256 * k} ${cy - 256 * k}) scale(${k})">${crystal}</g>
    ${wordmark(cx, cy + m * 0.23, m * 0.075, '#ece8f2')}`);
};

async function png(buf, out, size) {
  fs.mkdirSync(path.dirname(out), { recursive: true });
  await sharp(buf, { density: 300 }).resize(size[0], size[1]).png({ compressionLevel: 9 }).toFile(out);
}

const jobs = [];
// Android
const AND = path.join(ROOT, 'android/app/src/main/res');
if (fs.existsSync(AND)) {
  const dens = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 };
  for (const [d, k] of Object.entries(dens)) {
    jobs.push(png(iconFull(96), `${AND}/mipmap-${d}/ic_launcher.png`, [48 * k, 48 * k]));
    jobs.push(png(iconFull(256), `${AND}/mipmap-${d}/ic_launcher_round.png`, [48 * k, 48 * k]));
    jobs.push(png(iconFg, `${AND}/mipmap-${d}/ic_launcher_foreground.png`, [108 * k, 108 * k]));
    jobs.push(png(splash(480 * k, 320 * k), `${AND}/drawable-land-${d}/splash.png`, [480 * k, 320 * k]));
    jobs.push(png(splash(320 * k, 480 * k), `${AND}/drawable-port-${d}/splash.png`, [320 * k, 480 * k]));
  }
  jobs.push(png(splash(480, 320), `${AND}/drawable/splash.png`, [480, 320]));
  fs.writeFileSync(`${AND}/values/ic_launcher_background.xml`, `<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">${BG}</color>\n</resources>\n`);
}
// iOS
const IOS = path.join(ROOT, 'ios/App/App/Assets.xcassets');
if (fs.existsSync(IOS)) {
  const icon = fs.readdirSync(path.join(IOS, 'AppIcon.appiconset')).find((f) => f.endsWith('.png'));
  if (icon) jobs.push(png(iconFull(0), path.join(IOS, 'AppIcon.appiconset', icon), [1024, 1024]));
  const sp = path.join(IOS, 'Splash.imageset');
  if (fs.existsSync(sp)) for (const f of fs.readdirSync(sp).filter((f) => f.endsWith('.png'))) jobs.push(png(splash(2732, 2732), path.join(sp, f), [2732, 2732]));
}
// web
jobs.push(png(iconFull(96), path.join(ROOT, 'public/icon-192.png'), [192, 192]));
jobs.push(png(iconFull(96), path.join(ROOT, 'public/icon-512.png'), [512, 512]));
await Promise.all(jobs);
console.log(`icons: ${jobs.length} images written`);
