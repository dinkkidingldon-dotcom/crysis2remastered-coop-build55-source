// Downloads and optimizes third-party assets listed in assets/manifest.json.
//   node scripts/fetch-assets.mjs [--only key,key] [--force] [--no-download] [--download-only]
// Models keep the authors' original textures (Sketchfab glTF archive), resized to the
// manifest's `tex` and stored as KTX2 (Basis UASTC) so they stay compressed on the GPU.
// Encoding is single-threaded: run several processes with --only for different keys.
// Sketchfab downloads need an API token, which the network proxy of the build
// environment adds to requests to api.sketchfab.com. Only CC BY / CC0 models are accepted.
// Output: public/models/*.glb, public/tex/*.ktx2, public/sky.hdr, public/credits.json, CREDITS.md
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { gltfToKtx2, imageToKtx2, COLOR, NORMAL } from './ktx.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MANIFEST = JSON.parse(fs.readFileSync(path.join(ROOT, 'assets/manifest.json'), 'utf8'));
const RAW = path.join(ROOT, 'assets/raw');
const OUT = path.join(ROOT, 'public');
const CLI = path.join(ROOT, 'node_modules/.bin/gltf-transform');

const args = process.argv.slice(2);
const only = args.includes('--only') ? new Set(args[args.indexOf('--only') + 1].split(',')) : null;
const force = args.includes('--force');
const noDownload = args.includes('--no-download');
const downloadOnly = args.includes('--download-only');
const want = (key) => !only || only.has(key);

for (const d of [RAW, OUT, path.join(OUT, 'models'), path.join(OUT, 'tex')]) fs.mkdirSync(d, { recursive: true });

const creditsPath = path.join(OUT, 'credits.json');
const credits = fs.existsSync(creditsPath) ? JSON.parse(fs.readFileSync(creditsPath, 'utf8')) : {};

// curl goes through the build environment's proxy, which adds the Sketchfab token
function curl(url, file) {
  // Sketchfab answers 429 when asked too often: curl retries it after a pause
  const a = ['-sSL', '--fail-with-body', '--retry', '6', '--retry-delay', '45', url];
  if (file) { fs.mkdirSync(path.dirname(file), { recursive: true }); a.push('-o', file); }
  return execFileSync('curl', a, { maxBuffer: 64 << 20 }).toString();
}
async function getJson(url) {
  try { return JSON.parse(curl(url)); } catch (err) { throw new Error(`${url}: ${String(err.stdout || err.message).slice(0, 200)}`); }
}
async function download(url, file) { curl(url, file); }

function run(...a) {
  execFileSync(CLI, a, { stdio: ['ignore', 'pipe', 'inherit'] });
}

const mb = (f) => (fs.statSync(f).size / 1e6).toFixed(2) + ' MB';

// one Sketchfab API call at a time, spaced out
let lastApi = 0, apiChain = Promise.resolve();
function api(url) {
  const job = apiChain.then(async () => {
    const wait = lastApi + 8000 - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    try { return await getJson(url); } finally { lastApi = Date.now(); }
  });
  apiChain = job.catch(() => {});
  return job;
}

async function sketchfab(e) {
  const info = await api(`https://api.sketchfab.com/v3/models/${e.uid}`);
  const slug = info.license && info.license.slug;
  if (slug !== 'by' && slug !== 'cc0') throw new Error(`${e.key}: license ${slug} is not allowed`);
  credits[e.key] = {
    title: info.name,
    author: info.user.displayName || info.user.username,
    authorUrl: info.user.profileUrl,
    url: info.viewerUrl,
    license: slug === 'by' ? 'CC BY 4.0' : 'CC0 1.0',
    licenseUrl: info.license.url,
    source: 'Sketchfab',
  };
  // the glTF archive carries the textures at the resolution the author uploaded them
  const raw = path.join(RAW, e.key + '.hd.glb');
  if (!fs.existsSync(raw) || force) {
    if (noDownload) throw new Error(`${e.key}: missing raw file`);
    const dl = await api(`https://api.sketchfab.com/v3/models/${e.uid}/download`);
    if (dl.gltf) {
      const zip = path.join(RAW, e.key + '.zip');
      const dir = path.join(RAW, e.key);
      await download(dl.gltf.url, zip);
      fs.rmSync(dir, { recursive: true, force: true });
      execFileSync('unzip', ['-q', '-o', zip, '-d', dir]);
      const gltf = fs.readdirSync(dir).find((f) => f.endsWith('.gltf'));
      run('copy', path.join(dir, gltf), raw);
      fs.rmSync(zip, { force: true });
    } else if (dl.glb) {
      await download(dl.glb.url, raw);
    } else throw new Error(`${e.key}: no glTF archive`);
    console.log(`  ${e.key}: downloaded ${mb(raw)}`);
  }
  if (downloadOnly) return;
  const out = path.join(OUT, 'models', e.key + '.glb');
  // three.js no longer reads KHR_materials_pbrSpecularGlossiness: convert to metal/rough first
  const mr = path.join(RAW, e.key + '.mr.glb');
  run('metalrough', raw, mr);
  const opt = ['optimize', mr, mr + '.opt.glb', '--compress', 'false', '--texture-compress', 'auto', '--texture-size', String(e.tex || 1024), '--palette', 'false'];
  if (e.keepNodes) opt.push('--flatten', 'false', '--join', 'false', '--instance', 'false');
  if (e.simplify) opt.push('--simplify-ratio', String(e.simplify), '--simplify-error', String(e.simplifyError || 0.002));
  run(...opt);
  await packModel(mr + '.opt.glb', out);
  console.log(`  ${e.key}: ${info.name} by ${credits[e.key].author} (${mb(raw)} -> ${mb(out)})`);
}

// textures to KTX2, then meshopt geometry compression
async function packModel(src, out) {
  const k = src + '.ktx.glb';
  await gltfToKtx2(src, k);
  run('meshopt', k, out);
  fs.rmSync(src, { force: true });
  fs.rmSync(k, { force: true });
}

async function polyhavenInfo(id) {
  const info = await getJson(`https://api.polyhaven.com/info/${id}`);
  return { title: info.name, author: Object.keys(info.authors || {}).join(', '), url: `https://polyhaven.com/a/${id}`, license: 'CC0 1.0', licenseUrl: 'https://creativecommons.org/publicdomain/zero/1.0/', source: 'Poly Haven' };
}

// tex/index.json: how many tiles per side each texture is split into
const texIndexPath = path.join(OUT, 'tex', 'index.json');
const texIndex = fs.existsSync(texIndexPath) ? JSON.parse(fs.readFileSync(texIndexPath, 'utf8')) : {};

async function phTexture(e) {
  const files = await getJson(`https://api.polyhaven.com/files/${e.id}`);
  credits['tex_' + e.key] = await polyhavenInfo(e.id);
  // ground layers at 4K, facades at 2K; the game drops the top levels on lower settings
  const size = e.size || 2048, res = size >= 4096 ? '4k' : '2k';
  for (const [map, suffix] of [['Diffuse', 'col'], ['nor_gl', 'nrm']]) {
    const src = files[map] && (files[map][res] || files[map]['2k']);
    if (!src) throw new Error(`${e.id}: no ${map}`);
    const raw = path.join(RAW, `tex_${e.key}_${suffix}_${res}.jpg`);
    if (!fs.existsSync(raw) || force) await download(src.jpg.url, raw);
    if (downloadOnly) continue;
    const name = `${e.key}_${suffix}`, opts = suffix === 'nrm' ? NORMAL : COLOR;
    const img = await sharp(raw).resize(size, size, { fit: 'fill', kernel: 'lanczos3' }).raw().ensureAlpha().toBuffer();
    for (const f of fs.readdirSync(path.join(OUT, 'tex'))) if (f.startsWith(name + '.') || f.startsWith(name + '_t')) fs.rmSync(path.join(OUT, 'tex', f));
    // the encoder takes at most ~12 Mpix, so 4K goes as a 2x2 grid of tiles, stitched on load
    const grid = size > 2048 ? 2 : 1, ts = size / grid;
    for (let i = 0; i < grid * grid; i++) {
      const tile = await sharp(img, { raw: { width: size, height: size, channels: 4 } })
        .extract({ left: (i % grid) * ts, top: Math.floor(i / grid) * ts, width: ts, height: ts }).png().toBuffer();
      fs.writeFileSync(path.join(OUT, 'tex', grid > 1 ? `${name}_t${i}.ktx2` : `${name}.ktx2`), await imageToKtx2(tile, opts));
    }
    texIndex[name] = grid;
  }
  console.log(`  tex ${e.key}: ${e.id} ${size}px`);
}

async function phHdri(e) {
  const files = await getJson(`https://api.polyhaven.com/files/${e.id}`);
  credits[e.key] = await polyhavenInfo(e.id);
  const out = path.join(OUT, e.key + '.hdr');
  if (!fs.existsSync(out) || force) await download(files.hdri['2k'].hdr.url, out);
  console.log(`  hdri ${e.key}: ${e.id} (${mb(out)})`);
}

async function phModel(e) {
  const files = await getJson(`https://api.polyhaven.com/files/${e.id}`);
  credits[e.key] = await polyhavenInfo(e.id);
  const g = (files.gltf['2k'] || files.gltf['1k']).gltf;
  const dir = path.join(RAW, 'ph2k_' + e.key);
  const main = path.join(dir, path.basename(new URL(g.url).pathname));
  if (!fs.existsSync(main) || force) {
    await download(g.url, main);
    for (const [rel, f] of Object.entries(g.include || {})) await download(f.url, path.join(dir, rel));
  }
  if (downloadOnly) return;
  const out = path.join(OUT, 'models', e.key + '.glb');
  const tmp = path.join(RAW, 'ph_' + e.key + '.opt.glb');
  const opt = ['optimize', main, tmp, '--compress', 'false', '--texture-compress', 'auto', '--texture-size', String(e.tex || 1024), '--palette', 'false'];
  // photo scans are far too dense for an RTS camera; the normal map keeps the detail
  if (e.simplify) opt.push('--simplify-ratio', String(e.simplify), '--simplify-error', '0.01');
  run(...opt);
  await packModel(tmp, out);
  console.log(`  ${e.key}: ${e.id} (${mb(out)})`);
}

const jobs = [];
for (const e of MANIFEST.sketchfab) if (want(e.key)) jobs.push(() => sketchfab(e));
const ph = MANIFEST.polyhaven;
for (const e of ph.textures) if (want('tex_' + e.key) || want(e.key)) jobs.push(() => phTexture(e));
if (want(ph.hdri.key)) jobs.push(() => phHdri(ph.hdri));
for (const e of ph.models) if (want(e.key)) jobs.push(() => phModel(e));

let failed = 0;
const queue = jobs.slice();
async function worker() {
  while (queue.length) {
    const job = queue.shift();
    try { await job(); } catch (err) { failed++; console.error('  FAILED', err.message); }
  }
}
await Promise.all([worker(), worker(), worker()]);
if (downloadOnly) { console.log(failed ? `${failed} download(s) failed` : 'downloads ready'); process.exit(failed ? 1 : 0); }

// merge with what parallel runs wrote meanwhile
if (Object.keys(texIndex).length) {
  const now = fs.existsSync(texIndexPath) ? JSON.parse(fs.readFileSync(texIndexPath, 'utf8')) : {};
  fs.writeFileSync(texIndexPath, JSON.stringify({ ...now, ...texIndex }, null, 1));
}
// keep credits for the assets in the manifest only
const used = new Set([...MANIFEST.sketchfab.map((e) => e.key), ...ph.textures.map((e) => 'tex_' + e.key), ph.hdri.key, ...ph.models.map((e) => e.key)]);
for (const k of Object.keys(credits)) if (!used.has(k)) delete credits[k];
fs.writeFileSync(creditsPath, JSON.stringify(credits, null, 1));
const md = ['# VIRIT — third-party assets', '', 'All assets below are used under their licenses. CC BY assets require attribution, given here and in the in-game credits screen.', '',
  '| Asset | Author | Source | License |', '|---|---|---|---|',
  ...Object.entries(credits).sort().map(([k, c]) => `| [${c.title}](${c.url}) (\`${k}\`) | ${c.authorUrl ? `[${c.author}](${c.authorUrl})` : c.author} | ${c.source} | [${c.license}](${c.licenseUrl}) |`), ''];
fs.writeFileSync(path.join(ROOT, 'CREDITS.md'), md.join('\n'));
console.log(failed ? `${failed} job(s) failed` : 'all assets ready');
process.exit(failed ? 1 : 0);
