// Third-party models (CC BY / CC0, see CREDITS.md), prepared for the RTS view.
// Every model is normalised once after loading: rotated to face +X, scaled to its in-game size,
// centred on its footprint and standing on y = 0.
//  * static models (vehicles, buildings, props) are baked into one geometry per material, split
//    into a body and an optional turret, and drawn instanced or as plain meshes;
//  * animated models (infantry, creatures) are cloned per unit and driven by an AnimationMixer.
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { KTX2Loader } from 'three/examples/jsm/loaders/KTX2Loader.js';
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { SLOT_COLORS } from '../config.js';
import { withFow } from './shared.js';

export const ASSET_ROOT = 'assets/';
const HALF_PI = Math.PI / 2;
const INF_H = 0.68; // every human soldier stands the same height

// In-game look of each kind. Sizes are in tiles: `len` = longest horizontal side, `h` = height.
// yaw turns the model so that it faces +X. clips name the animations used for each unit state.
export const DEFS = {
  // humans
  engineer: { file: 'soldier', weapon: { file: 'wpn_rifle', len: 0.27 }, h: INF_H, yaw: HALF_PI, tint: 'team', paint: 0.62, clips: { idle: 'idle simple', walk: 'simple walk', attack: 'simple shoot', work: 'reload crouch', death: 'simple death' } },
  rifleman: { file: 'soldier', weapon: { file: 'wpn_rifle', len: 0.32 }, h: INF_H, yaw: HALF_PI, tint: 'team', paint: 0.82, clips: { idle: 'idle simple', walk: 'simple walk', attack: 'simple shoot', death: 'simple death' } },
  flamer: { file: 'soldier', weapon: { file: 'wpn_flamer', len: 0.36 }, h: INF_H, yaw: HALF_PI, tint: 'team', paint: 0.82, clips: { idle: 'idle simple', walk: 'simple walk', attack: 'simple shoot', death: 'simple death' } },
  rocketeer: { file: 'soldier', weapon: { file: 'wpn_rocket', len: 0.36, grip: 0.45, lift: 0.03, keep: /GreenMetal|RedMetal/ }, h: INF_H, yaw: HALF_PI, tint: 'team', paint: 0.82, clips: { idle: 'idle simple', walk: 'simple walk', attack: 'simple shoot', death: 'simple death' } },
  apc: { file: 'apc', len: 1.15, yaw: HALF_PI, turretY: 0.7, tint: 'team', paint: 0.86 },
  tank: { file: 'tank', len: 1.35, yaw: 0, turretY: 0.62, tint: 'team', paint: 0.86 },
  artillery: { file: 'artillery', len: 1.45, yaw: -HALF_PI, tint: 'team', paint: 0.86 },
  // human buildings (footprint in tiles comes from BUILDINGS[kind].size)
  hq: { file: 'hq', fit: 0.96, yaw: 0, tint: 'team', tintAmt: 0.12 },
  generator: { file: 'generator', fit: 0.85, yaw: 0, tint: 'team', tintAmt: 0.1 },
  barracks: { file: 'barracks', fit: 0.95, yaw: HALF_PI, tint: 'team', tintAmt: 0.1, skipMat: /Window_Glass|Inside|Ceiling|Camera/i },
  factory: { file: 'factory', fit: 0.98, yaw: 0, tint: 'team', tintAmt: 0.1 },
  purifier: { file: 'purifier', fit: 1.0, yaw: 0, tint: 'team', tintAmt: 0.08, skipMat: /Grass/i },
  bunker: { file: 'bunker', fit: 0.8, yaw: HALF_PI, turretY: 0.6, tint: 'team', tintAmt: 0.15 },
  // extraction plant: the processing line along the back, the unloading dock in front
  refinery: { parts: [['refinery', 0, -0.5, 2.85, HALF_PI], ['crate', 1.05, 0.95, 0.42, 0.3], ['barrel', 0.55, 1.1, 0.28, 0], ['barrel', 0.75, 0.82, 0.28, 0], ['barrel', -1.1, 1.05, 0.28, 0]] },
  harvester: { file: 'harvester', len: 1.25, yaw: HALF_PI, tint: 'team', paint: 0.7 },
  // aircraft: the rotor turns through the model's own animation
  gunship: { file: 'gunship', len: 1.5, yaw: HALF_PI, tint: 'team', paint: 0.8, paintHi: 2, clips: { idle: 0, walk: 0, attack: 0 } },
  helipad: { parts: [['@pad', 0.2, 0.2, 2.55, 0], ['generator', -1.05, -1.05, 0.85, 0], ['crate', 1.15, -1.15, 0.42, 0.3], ['barrel', -1.2, 1.05, 0.28, 0], ['barrel', -0.95, 1.2, 0.28, 0], ['barrier', 1.2, 0.95, 0.75, HALF_PI]] },
  // infected
  scavenger: { file: 'scavenger', len: 0.75, yaw: HALF_PI, tint: 'team', tintAmt: 0.12, clips: { idle: 'Idle', walk: 'Walk', attack: 'Attack(1)', work: 'Attack(2)', death: 'Death' } },
  walker: { file: 'walker', h: 0.7, yaw: HALF_PI, tint: 'team', tintAmt: 0.1, clips: { idle: 'Idle', walk: 'Walk_InPlace', attack: 'Attack', death: 'FallingBack' } },
  leaper: { file: 'leaper', len: 0.8, yaw: HALF_PI, tint: 'team', tintAmt: 0.12, clips: { idle: 0, walk: 0, attack: 0 } },
  spitter: { file: 'spitter', h: 0.72, yaw: HALF_PI, tint: 'team', tintAmt: 0.1, clips: { idle: 'Zombie_Idle', walk: 'Zombie_Walk_Root', attack: 'Zombie_Skill' } },
  bloater: { file: 'bloater', len: 0.85, yaw: 0, tint: 'team', tintAmt: 0.1 },
  brute: { file: 'brute', h: 1.1, yaw: HALF_PI, tint: 'team', tintAmt: 0.1, clips: { idle: 'Armature|Armature|Armature|Armature|IdleComplete', walk: 'Walk_InPlace', attack: 'Jump' } },
  queen: { file: 'queen', len: 1.4, yaw: HALF_PI, tint: 'team', tintAmt: 0.1, clips: { idle: 'Basic Idle', walk: 'Walk Cycle', attack: 'Shield Block', death: 'Burrow' } },
  stinger: { file: 'stinger', len: 0.55, yaw: HALF_PI, lift: -0.31, tint: 'team', tintAmt: 0.12, clips: { idle: 'wasp_idle', walk: 'wasp_idle', attack: 'wasp_attack', death: 'wasp_death' } },
  // infected buildings are put together from several organic parts: [file, x, z, size, yaw]
  nest: { parts: [['flesh_blob', 0, 0, 1.9, 0], ['egg_cluster', 0.85, 0.7, 0.9, 1], ['egg_sack', -0.9, 0.6, 0.8, 2], ['pod', 0.7, -0.85, 0.9, 4]] },
  node: { parts: [['egg_cluster', 0, 0, 1.5, 0]] },
  root: { parts: [['pod', 0, 0, 1.25, 0.6]] },
  incubator: { parts: [['egg_sack', -0.55, -0.3, 1.35, 0], ['egg_sack', 0.6, 0.45, 1.1, 2.2], ['egg_cluster', 0.5, -0.8, 1.0, 1]] },
  womb: { parts: [['pod', 0, 0, 2.2, 0.4], ['egg_cluster', -0.9, 0.9, 0.9, 2]] },
  sporetower: { parts: [['flesh_blob', 0, 0, 1.35, 0]] },
  hive: { parts: [['egg_sack', 0.05, -0.25, 1.75, 0.5], ['pod', -0.9, 0.75, 0.85, 2], ['pod', 0.85, 0.8, 0.75, 4.2], ['egg_cluster', 0.95, -0.95, 0.7, 1], ['egg_cluster', -1.0, -0.9, 0.6, 3]] },
};

// props scattered over the map
export const PROPS = {
  boulder: ['boulder_a', 'boulder_b', 'boulder_c'],
  crag: ['boulder_a', 'boulder_c'],
  pine: ['dead_tree_a', 'dead_tree_b', 'stump'],
  deadtree: ['dead_tree_a', 'dead_tree_b'],
  bush: ['shrub'],
  ruin: ['barrier', 'barrel', 'crate', 'tyre'],
  carwreck: ['car'],
};
const PROP_SIZE = { boulder_a: 1.1, boulder_b: 0.9, boulder_c: 1.2, dead_tree_a: 1.6, dead_tree_b: 1.7, stump: 0.5, shrub: 0.7, barrier: 0.8, barrel: 0.32, crate: 0.45, tyre: 0.35, car: 1.4 };

const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
// textures ship as KTX2 (Basis UASTC) and are transcoded to what the GPU reads natively
// (ASTC or ETC2 on phones, BC7 on desktops), so they stay compressed in video memory
const ktx2 = new KTX2Loader().setTranscoderPath(`${ASSET_ROOT}basis/`).setWorkerLimit(2);
export function initGpu(renderer) {
  ktx2.detectSupport(renderer);
  loader.setKTX2Loader(ktx2);
}

// largest texture side per graphics setting: models, ground, facades
const TEX_MAX = {
  ultra: { model: 2048, ground: 4096, wall: 2048 },
  high: { model: 2048, ground: 2048, wall: 1024 },
  medium: { model: 1024, ground: 1024, wall: 512 },
  low: { model: 512, ground: 512, wall: 256 },
};
// a lower setting simply drops the top mip levels before the texture reaches the GPU
function dropLevels(tex, max) {
  const m = tex.mipmaps;
  if (!m || m.length < 2) return tex;
  let i = 0;
  while (i < m.length - 1 && Math.max(m[i].width, m[i].height) > max) i++;
  if (i) {
    tex.mipmaps = m.slice(i);
    tex.image = { width: m[i].width, height: m[i].height };
  }
  return tex;
}
const TEX_SLOTS = ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'emissiveMap', 'alphaMap'];
const trimmed = new WeakSet();
function trimModel(scene, max) {
  scene.traverse((o) => {
    if (!o.isMesh) return;
    for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
      for (const k of TEX_SLOTS) {
        const t = m[k];
        if (t && t.isCompressedTexture && !trimmed.has(t)) { trimmed.add(t); dropLevels(t, max); }
      }
    }
  });
}
// tex/index.json says how many tiles per side a texture was split into (scripts/fetch-assets.mjs)
let texIndex = null;
async function texGrid(name) {
  texIndex ??= fetch(`${ASSET_ROOT}tex/index.json`).then((r) => r.json()).catch(() => ({}));
  return (await texIndex)[name] || 1;
}
// load a texture from tex/; a tiled one is stitched back together level by level, block row by
// block row (the levels below one block per tile are left out: they cannot be stitched)
async function loadTiled(name, max) {
  const grid = await texGrid(name);
  if (grid === 1) return dropLevels(await ktx2.loadAsync(`${ASSET_ROOT}tex/${name}.ktx2`), max);
  const tiles = await Promise.all([...Array(grid * grid)].map((_, i) => ktx2.loadAsync(`${ASSET_ROOT}tex/${name}_t${i}.ktx2`)));
  for (const t of tiles) dropLevels(t, max / grid);
  const raw = tiles[0].format === THREE.RGBAFormat;
  const levels = Math.min(...tiles.map((t) => t.mipmaps.length));
  const mipmaps = [];
  for (let l = 0; l < levels; l++) {
    const m0 = tiles[0].mipmaps[l];
    if (!raw && (m0.width < 4 || m0.height < 4)) break;
    const bw = raw ? m0.width : Math.ceil(m0.width / 4), bh = raw ? m0.height : Math.ceil(m0.height / 4);
    const rowBytes = (m0.data.byteLength / (bw * bh)) * bw;
    const out = new Uint8Array(m0.data.byteLength * grid * grid);
    let o = 0;
    for (let ty = 0; ty < grid; ty++) {
      for (let r = 0; r < bh; r++) {
        for (let tx = 0; tx < grid; tx++) {
          const d = tiles[ty * grid + tx].mipmaps[l].data;
          out.set(new Uint8Array(d.buffer, d.byteOffset + r * rowBytes, rowBytes), o);
          o += rowBytes;
        }
      }
    }
    mipmaps.push({ data: out, width: m0.width * grid, height: m0.height * grid });
  }
  const t = new THREE.CompressedTexture(mipmaps, mipmaps[0].width, mipmaps[0].height, tiles[0].format, tiles[0].type);
  t.minFilter = mipmaps.length > 1 ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = false;
  for (const x of tiles) x.dispose();
  return t;
}

async function loadKtx(name, srgb, max, repeat = true) {
  const t = name.startsWith('tex/') ? await loadTiled(name.slice(4), max) : dropLevels(await ktx2.loadAsync(`${ASSET_ROOT}${name}.ktx2`), max);
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}
const gltfs = new Map();
const statics = new Map();
const actors = new Map();
const teamMats = new Map();
export const env = { hdr: null, ground: null, walls: null, concrete: null, mud: null, fx: null, loaded: false };

function allFiles() {
  const s = new Set();
  for (const d of Object.values(DEFS)) {
    if (d.file) s.add(d.file);
    if (d.weapon) s.add(d.weapon.file);
    if (d.parts) for (const p of d.parts) if (p[0][0] !== '@') s.add(p[0]);
  }
  for (const list of Object.values(PROPS)) for (const f of list) s.add(f);
  return [...s];
}

const GROUND_LAYERS = ['grass', 'dirt', 'asphalt', 'pavement', 'burnt'];
// facades by building style, then the roof slab
const WALL_LAYERS = ['wall_concrete', 'wall_brick', 'wall_plaster', 'concrete'];

// photo textures go into two compressed texture arrays (colour and normal), one layer per
// material: each layer is transcoded on its own, then the mip levels are stacked
async function loadLayers(names, size) {
  const make = async (suffix, srgb) => {
    const texs = await Promise.all(names.map((n) => loadTiled(`${n}_${suffix}`, size)));
    const top = Math.min(...texs.map((t) => t.mipmaps[0].width));
    for (const t of texs) dropLevels(t, top);
    const levels = Math.min(...texs.map((t) => t.mipmaps.length));
    const mipmaps = [];
    for (let l = 0; l < levels; l++) {
      const parts = texs.map((t) => t.mipmaps[l].data);
      const data = new Uint8Array(parts.reduce((n, p) => n + p.byteLength, 0));
      let o = 0;
      for (const p of parts) { data.set(new Uint8Array(p.buffer, p.byteOffset, p.byteLength), o); o += p.byteLength; }
      mipmaps.push({ data, width: texs[0].mipmaps[l].width, height: texs[0].mipmaps[l].height });
    }
    const t = new THREE.CompressedArrayTexture(mipmaps, mipmaps[0].width, mipmaps[0].height, names.length, texs[0].format, texs[0].type);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.magFilter = THREE.LinearFilter;
    t.generateMipmaps = false;
    t.anisotropy = 8;
    t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.needsUpdate = true;
    for (const x of texs) x.dispose();
    return t;
  };
  return { col: await make('col', true), nrm: await make('nrm', false), layers: names };
}

export async function loadAssets(onProgress, quality = 'high') {
  if (env.loaded) return;
  const Q = TEX_MAX[quality] || TEX_MAX.high;
  const files = allFiles();
  const total = files.length + 6;
  let n = 0;
  const tick = () => onProgress?.(++n / total);
  const jobs = files.map(async (f) => {
    try {
      const g = await loader.loadAsync(`${ASSET_ROOT}models/${f}.glb`);
      trimModel(g.scene, Q.model);
      if (g.animations.length) mergeSkinned(g.scene);
      gltfs.set(f, g);
    } catch (err) { console.warn('model', f, err); }
    tick();
  });
  jobs.push((async () => {
    try { env.hdr = await new HDRLoader().loadAsync(`${ASSET_ROOT}sky.hdr`); } catch (err) { console.warn('hdr', err); }
    tick();
  })());
  jobs.push((async () => {
    try { env.ground = await loadLayers(GROUND_LAYERS, Q.ground); } catch (err) { console.warn('ground', err); }
    tick();
  })());
  jobs.push((async () => {
    try { env.walls = await loadLayers(WALL_LAYERS, Q.wall); } catch (err) { console.warn('walls', err); }
    tick();
  })());
  // building pads and organ flesh
  for (const k of ['concrete', 'mud']) {
    jobs.push((async () => {
      try { env[k] = { col: await loadKtx(`tex/${k}_col`, true, Math.min(2048, Q.ground)), nrm: await loadKtx(`tex/${k}_nrm`, false, Math.min(2048, Q.ground)) }; } catch (err) { console.warn(k, err); }
      tick();
    })());
  }
  // effect atlases (scripts/gen-fx.mjs)
  jobs.push((async () => {
    try {
      const fx = {};
      for (const k of ['fire', 'smoke', 'flash']) fx[k] = await loadKtx(`fx/${k}`, false, quality === 'low' ? 1024 : 4096, false);
      env.fx = fx;
    } catch (err) { console.warn('fx', err); }
    tick();
  })());
  await Promise.all(jobs);
  env.loaded = true;
}

export const hasModel = (kind) => {
  const d = DEFS[kind];
  return !!d && (d.parts ? d.parts.every((p) => p[0][0] === '@' || gltfs.has(p[0])) : gltfs.has(d.file));
};

// ---------------- one draw call per character ----------------
// Many rigged models arrive split into dozens of skinned parts with their own small textures.
// Parts that share bones are merged into a single SkinnedMesh; their textures go into one atlas.
const _m4 = new THREE.Matrix4(), _n3 = new THREE.Matrix3();
function mergeSkinned(root) {
  root.updateMatrixWorld(true);
  const parts = [];
  root.traverse((o) => { if (o.isSkinnedMesh && o.visible && !Array.isArray(o.material)) parts.push(o); });
  if (parts.length < 2) return;
  // one bone list for all parts, with a consistent inverse bind matrix per bone
  const bones = [], inv = [];
  const remap = parts.map((m) => m.skeleton.bones.map((b, i) => {
    let k = bones.indexOf(b);
    if (k < 0) { k = bones.length; bones.push(b); inv.push(m.skeleton.boneInverses[i].clone()); }
    else if (!inv[k].equals(m.skeleton.boneInverses[i])) {
      const a = inv[k].elements, c = m.skeleton.boneInverses[i].elements;
      if (a.some((v, j) => Math.abs(v - c[j]) > 1e-3 * (1 + Math.abs(v)))) return -1;
    }
    return k;
  }));
  if (remap.some((r) => r.includes(-1))) return;
  // texture atlas, one cell per distinct material
  const mats = [...new Set(parts.map((m) => m.material))];
  let atlas = null, cells = new Map();
  if (mats.length > 1) {
    const cs = Math.min(1024, Math.max(64, ...mats.map((m) => (m.map && m.map.image ? Math.max(m.map.image.width, m.map.image.height) : 64))));
    const n = Math.ceil(Math.sqrt(mats.length));
    const W = n * cs;
    const cv = document.createElement('canvas');
    cv.width = cv.height = W;
    const cx = cv.getContext('2d');
    mats.forEach((m, i) => {
      const x = (i % n) * cs, y = Math.floor(i / n) * cs;
      if (m.map && m.map.image) cx.drawImage(m.map.image, x, y, cs, cs);
      else { cx.fillStyle = '#ffffff'; cx.fillRect(x, y, cs, cs); }
      if (m.color && m.color.getHex() !== 0xffffff) {
        cx.globalCompositeOperation = 'multiply';
        cx.fillStyle = '#' + m.color.clone().convertLinearToSRGB().getHexString();
        cx.fillRect(x, y, cs, cs);
        cx.globalCompositeOperation = 'source-over';
      }
      cells.set(m, { x: (x + 0.5) / W, y: (y + 0.5) / W, s: (cs - 1) / W });
    });
    atlas = new THREE.CanvasTexture(cv);
    atlas.flipY = false;
    atlas.colorSpace = THREE.SRGBColorSpace;
    atlas.anisotropy = 4;
  }
  const geos = parts.map((m, pi) => {
    const src = m.geometry;
    const g = new THREE.BufferGeometry();
    const pos = src.attributes.position, nrm = src.attributes.normal, uv = src.attributes.uv;
    const si = src.attributes.skinIndex, sw = src.attributes.skinWeight;
    const n = pos.count;
    const P = new Float32Array(n * 3), N = new Float32Array(n * 3), T = new Float32Array(n * 2), I = new Uint16Array(n * 4), Wt = new Float32Array(n * 4);
    _m4.copy(m.bindMatrix);
    _n3.getNormalMatrix(_m4);
    const v = new THREE.Vector3(), cell = cells.get(m.material);
    for (let i = 0; i < n; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(_m4);
      P[i * 3] = v.x; P[i * 3 + 1] = v.y; P[i * 3 + 2] = v.z;
      if (nrm) { v.fromBufferAttribute(nrm, i).applyMatrix3(_n3).normalize(); N[i * 3] = v.x; N[i * 3 + 1] = v.y; N[i * 3 + 2] = v.z; }
      let u = uv ? uv.getX(i) : 0.5, w = uv ? uv.getY(i) : 0.5;
      if (cell) {
        if (u < 0 || u > 1) u -= Math.floor(u);
        if (w < 0 || w > 1) w -= Math.floor(w);
        u = cell.x + u * cell.s; w = cell.y + w * cell.s;
      }
      T[i * 2] = u; T[i * 2 + 1] = w;
      for (let k = 0; k < 4; k++) {
        I[i * 4 + k] = remap[pi][si.getComponent(i, k)] ?? 0;
        Wt[i * 4 + k] = sw.getComponent(i, k);
      }
    }
    g.setAttribute('position', new THREE.BufferAttribute(P, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(N, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(T, 2));
    g.setAttribute('skinIndex', new THREE.BufferAttribute(I, 4));
    g.setAttribute('skinWeight', new THREE.BufferAttribute(Wt, 4));
    if (src.index) g.setIndex(Array.from(src.index.array));
    if (!nrm) g.computeVertexNormals();
    return g;
  });
  const geo = mergeGeometries(geos, false);
  if (!geo) return;
  const base = mats[0];
  const mat = atlas
    ? new THREE.MeshStandardMaterial({ map: atlas, roughness: 0.75, metalness: 0.05, name: base.name })
    : base;
  const mesh = new THREE.SkinnedMesh(geo, mat);
  mesh.name = 'merged';
  parts[0].parent.add(mesh);
  mesh.updateMatrixWorld(true);
  mesh.bind(new THREE.Skeleton(bones, inv), new THREE.Matrix4());
  for (const m of parts) m.parent.remove(m);
}

// ---------------- materials ----------------
function prepMaterial(m) {
  const mat = m.clone();
  if (mat.map) mat.map.anisotropy = 4;
  // a few source models are fully metallic without metalness maps; that reads as black in the RTS light
  if (mat.metalness > 0.6 && !mat.metalnessMap) mat.metalness = 0.45;
  if (mat.transparent && mat.opacity > 0.95 && !mat.alphaMap) { mat.transparent = false; mat.depthWrite = true; }
  withFow(mat, 'fow');
  return mat;
}

// team-coloured copy of a material (cached). `tintAmt` multiplies the colour in a little;
// `paint` repaints the texture in the team colour by its brightness, so camouflage turns into
// bright team paint while skin, glass and near-black parts keep their own colour.
export function teamMaterial(mat, colorIdx, def) {
  const tint = def.tint || 'team';
  const key = mat.uuid + '|' + (tint === 'team' ? colorIdx : tint) + '|' + def.tintAmt + '|' + (def.paint || 0) + '|' + (def.paintHi || 0);
  let m = teamMats.get(key);
  if (!m) {
    m = prepMaterial(mat);
    const c = new THREE.Color(tint === 'team' ? SLOT_COLORS[colorIdx].main : tint);
    if (def.paint) paintMaterial(m, c, def.paint, def.paintHi);
    else if (m.color) m.color.lerp(c, def.tintAmt ?? 0.2);
    teamMats.set(key, m);
  }
  return m;
}

const glsl = (x) => x.toFixed(4);
// `hi`: brightness above which texels keep their colour (white camouflage needs it off)
function paintMaterial(m, c, amt, hi = 0.96) {
  const team = `vec3(${glsl(c.r)}, ${glsl(c.g)}, ${glsl(c.b)})`;
  withFow(m, `fow|paint|${c.getHexString()}|${amt}|${hi}`, (fs) => fs.replace('#include <color_fragment>', `#include <color_fragment>
    {
      // work in perceptual space: the texel arrives linear
      vec3 c0 = diffuseColor.rgb;
      vec3 cp = sqrt(max(c0, vec3(0.0)));
      float L = dot(cp, vec3(0.299, 0.587, 0.114));
      float sr = (cp.r - cp.b) / max(cp.r, 1e-3);
      float skin = smoothstep(0.07, 0.13, cp.r - cp.g) * smoothstep(0.0, 0.03, cp.g - cp.b) * smoothstep(0.3, 0.42, L)
        * smoothstep(0.1, 0.18, sr) * (1.0 - smoothstep(0.45, 0.6, sr)) * (1.0 - smoothstep(0.78, 0.88, L));
      float keep = max(skin, smoothstep(${glsl(hi)}, ${glsl(hi + 0.035)}, L));
      float dark = 1.0 - smoothstep(0.06, 0.16, L);
      float k = 0.3 + 1.05 * L;
      vec3 painted = ${team} * min(k * k, 1.15);
      diffuseColor.rgb = mix(c0, painted, ${glsl(amt)} * (1.0 - keep) * (1.0 - dark * 0.8));
    }`));
}

// ---------------- geometry helpers ----------------
const KEEP = ['position', 'normal', 'uv', 'color'];
function floatGeometry(mesh) {
  const src = mesh.geometry;
  const g = new THREE.BufferGeometry();
  for (const name of KEEP) {
    const a = src.attributes[name];
    if (!a) continue;
    const n = a.count, s = a.itemSize, arr = new Float32Array(n * s);
    for (let i = 0; i < n; i++) for (let k = 0; k < s; k++) arr[i * s + k] = a.getComponent(i, k);
    g.setAttribute(name, new THREE.BufferAttribute(arr, s));
  }
  if (src.index) g.setIndex(Array.from(src.index.array));
  if (mesh.isSkinnedMesh) {
    // bake the current pose
    const p = g.attributes.position, v = new THREE.Vector3();
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i);
      mesh.applyBoneTransform(i, v);
      p.setXYZ(i, v.x, v.y, v.z);
    }
    g.applyMatrix4(mesh.matrixWorld);
    g.computeVertexNormals();
  } else g.applyMatrix4(mesh.matrixWorld);
  if (!g.attributes.normal) g.computeVertexNormals();
  return g;
}

function mergeGroup(geos) {
  const names = KEEP.filter((n) => geos.every((g) => g.attributes[n]));
  const allIndexed = geos.every((g) => g.index);
  const prepared = geos.map((g) => {
    let x = allIndexed ? g : (g.index ? g.toNonIndexed() : g);
    for (const n of Object.keys(x.attributes)) if (!names.includes(n)) x.deleteAttribute(n);
    return x;
  });
  const m = prepared.length === 1 ? prepared[0] : mergeGeometries(prepared, false);
  m.computeBoundingSphere();
  m.userData.shared = true;
  return m;
}

// world-space box of an object, with skinned meshes in their current pose
const _v = new THREE.Vector3();
export function measure(root) {
  root.updateMatrixWorld(true);
  const box = new THREE.Box3();
  root.traverse((o) => {
    if (!o.isMesh || !o.visible) return;
    const p = o.geometry.attributes.position;
    const step = Math.max(1, Math.floor(p.count / 4000));
    for (let i = 0; i < p.count; i += step) {
      _v.fromBufferAttribute(p, i);
      if (o.isSkinnedMesh) o.applyBoneTransform(i, _v);
      box.expandByPoint(_v.applyMatrix4(o.matrixWorld));
    }
  });
  return box;
}

const nameChain = (o) => { const out = []; for (let x = o; x; x = x.parent) out.push(x.name || ''); return out.join('/'); };

// ---------------- static models ----------------
// returns { parts: [{geo, mat}], turret: [{geo, mat}], pivot: [x,y,z], height, w, d }
export function staticModel(file, opts) {
  const key = file + '|' + JSON.stringify(opts, (k, v) => (v instanceof RegExp ? v.source : v));
  if (statics.has(key)) return statics.get(key);
  const gltf = gltfs.get(file);
  if (!gltf) return null;
  const root = gltf.scene;
  root.updateMatrixWorld(true);
  const items = [];
  root.traverse((o) => {
    if (!o.isMesh || !o.visible) return;
    const mat = Array.isArray(o.material) ? o.material[0] : o.material;
    if (opts.skipMat && opts.skipMat.test(mat.name || '')) return;
    if (opts.skipNode && opts.skipNode.test(nameChain(o))) return;
    items.push({ geo: floatGeometry(o), mat, chain: nameChain(o) });
  });
  if (!items.length) return null;
  // normalise: yaw, then scale and centre
  const box = new THREE.Box3();
  const rot = new THREE.Matrix4().makeRotationY(opts.yaw || 0);
  for (const it of items) { it.geo.applyMatrix4(rot); it.geo.computeBoundingBox(); box.union(it.geo.boundingBox); }
  const size = box.getSize(new THREE.Vector3());
  let s = 1;
  if (opts.len) s = opts.len / Math.max(size.x, size.z);
  else if (opts.h) s = opts.h / size.y;
  else if (opts.foot) s = opts.foot / Math.max(size.x, size.z);
  const ctr = box.getCenter(new THREE.Vector3());
  const norm = new THREE.Matrix4().makeScale(s, s, s).multiply(new THREE.Matrix4().makeTranslation(-ctr.x, -box.min.y, -ctr.z));
  const height = size.y * s;
  for (const it of items) {
    it.geo.applyMatrix4(norm);
    it.geo.computeBoundingBox();
    const bb = it.geo.boundingBox;
    it.turret = !!((opts.turretMat && opts.turretMat.test(it.mat.name || ''))
      || (opts.turretNode && opts.turretNode.test(it.chain))
      || (opts.turretY != null && (bb.min.y + bb.max.y) / 2 > opts.turretY * height));
  }
  const tItems = items.filter((i) => i.turret);
  const pivot = [0, 0, 0];
  if (tItems.length) {
    const tb = new THREE.Box3();
    for (const it of tItems) tb.union(it.geo.boundingBox);
    // the turret ring sits over the middle of its footprint; barrels stick out to the front
    pivot[0] = opts.pivotX != null ? opts.pivotX : (tb.min.x + Math.min(tb.max.x, tb.min.x + (tb.max.z - tb.min.z))) / 2;
    pivot[1] = tb.min.y;
    pivot[2] = (tb.min.z + tb.max.z) / 2;
    const back = new THREE.Matrix4().makeTranslation(-pivot[0], -pivot[1], -pivot[2]);
    for (const it of tItems) it.geo.applyMatrix4(back);
  }
  const group = (list) => {
    const byMat = new Map();
    for (const it of list) {
      if (!byMat.has(it.mat)) byMat.set(it.mat, []);
      byMat.get(it.mat).push(it.geo);
    }
    return [...byMat].map(([mat, geos]) => ({ geo: mergeGroup(geos), mat }));
  };
  const out = { parts: group(items.filter((i) => !i.turret)), turret: tItems.length ? group(tItems) : null, pivot, height, w: size.x * s, d: size.z * s };
  statics.set(key, out);
  return out;
}

// ---------------- animated models ----------------
// strips the forward drift of root-motion clips so that the simulation moves the unit:
// a component that changes steadily over the whole clip (rather than swinging) is detrended
function inPlace(clip) {
  for (const tr of clip.tracks) {
    if (!tr.name.endsWith('.position')) continue;
    const v = tr.values, n = v.length / 3;
    if (n < 3) continue;
    const range = [0, 0, 0];
    for (let k = 0; k < 3; k++) {
      let lo = Infinity, hi = -Infinity;
      for (let i = 0; i < n; i++) { lo = Math.min(lo, v[i * 3 + k]); hi = Math.max(hi, v[i * 3 + k]); }
      range[k] = hi - lo;
    }
    const maxR = Math.max(...range);
    for (let k = 0; k < 3; k++) {
      const drift = v[(n - 1) * 3 + k] - v[k];
      if (range[k] < maxR * 0.25 || Math.abs(drift) < range[k] * 0.7) continue;
      for (let i = 0; i < n; i++) v[i * 3 + k] -= drift * (i / (n - 1));
    }
  }
  return clip;
}

// Scales and centres an animated model in its idle pose. Some converted rigs scale with the
// square of the parent scale, so the exponent is measured instead of assumed.
function fitActor(inner, src, clip, want) {
  let mixer = null;
  if (clip) { mixer = new THREE.AnimationMixer(src); mixer.clipAction(clip).play(); mixer.update(0); }
  const dim = (b) => { const z = b.getSize(new THREE.Vector3()); return want.h ? z.y : Math.max(z.x, z.z); };
  const target = want.h || want.len;
  inner.scale.setScalar(1);
  const d1 = dim(measure(inner));
  inner.scale.setScalar(2);
  const d2 = dim(measure(inner));
  const p = d1 > 0 && d2 > 0 ? Math.max(0.5, Math.min(3, Math.log2(d2 / d1))) : 1;
  let s = Math.pow(target / d1, 1 / p);
  inner.scale.setScalar(s);
  for (let k = 0; k < 3; k++) {
    const d = dim(measure(inner));
    if (Math.abs(d / target - 1) < 0.02) break;
    s *= Math.pow(target / d, 1 / p);
    inner.scale.setScalar(s);
  }
  // centre on the footprint, feet on the ground (offsets go through the same transform chain)
  for (let k = 0; k < 3; k++) {
    const b = measure(inner), c = b.getCenter(new THREE.Vector3());
    if (Math.abs(c.x) < 0.005 && Math.abs(c.z) < 0.005 && Math.abs(b.min.y) < 0.005) break;
    inner.position.x -= c.x / p; inner.position.z -= c.z / p; inner.position.y -= b.min.y / p;
  }
  if (mixer) { mixer.stopAllAction(); mixer.uncacheRoot(src); }
  const box = measure(inner);
  return { size: box.getSize(new THREE.Vector3()), p };
}

// ---------------- hand-held weapons ----------------
// Weapon models are oriented automatically: longest side forward, thin (muzzle) end at +X,
// magazine and grip down. The result is skinned rigidly to the right hand of the soldier.
const weaponGeos = new Map();
function avgColor(tex) {
  try {
    const c = document.createElement('canvas');
    c.width = c.height = 4;
    const x = c.getContext('2d');
    x.drawImage(tex.image, 0, 0, 4, 4);
    const d = x.getImageData(0, 0, 4, 4).data;
    let r = 0, g = 0, b = 0;
    for (let i = 0; i < 64; i += 4) { r += d[i]; g += d[i + 1]; b += d[i + 2]; }
    return new THREE.Color().setRGB(r / 4080, g / 4080, b / 4080, THREE.SRGBColorSpace);
  } catch { return new THREE.Color(0.5, 0.5, 0.5); }
}
function weaponGeometry(w) {
  const key = w.file + '|' + w.len + '|' + (w.grip ?? '') + '|' + (w.keep || '');
  if (weaponGeos.has(key)) return weaponGeos.get(key);
  const gl = gltfs.get(w.file);
  if (!gl) return null;
  gl.scene.updateMatrixWorld(true);
  const geos = [];
  gl.scene.traverse((o) => {
    if (!o.isMesh || !o.visible) return;
    if (w.keep && !w.keep.test(o.name)) return;
    let g = floatGeometry(o);
    g = g.index ? g.toNonIndexed() : g;
    const m = Array.isArray(o.material) ? o.material[0] : o.material;
    const c = (m.color ? m.color.clone() : new THREE.Color(1, 1, 1));
    if (m.map && m.map.image) c.multiply(avgColor(m.map));
    const n = g.attributes.position.count, col = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b; }
    const out = new THREE.BufferGeometry();
    out.setAttribute('position', g.attributes.position);
    out.setAttribute('normal', g.attributes.normal);
    out.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geos.push(out);
  });
  let geo = geos.length ? mergeGeometries(geos, false) : null;
  if (!geo) return null;
  const P = geo.attributes.position;
  const box = () => { geo.computeBoundingBox(); return geo.boundingBox; };
  // longest side to X, the taller of the other two to Y
  let b = box(), sz = b.getSize(new THREE.Vector3());
  const axes = [0, 1, 2].sort((i, j) => sz.getComponent(j) - sz.getComponent(i));
  const basis = [new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1)];
  const R = new THREE.Matrix4().makeBasis(basis[axes[0]], basis[axes[1]], basis[axes[0]].clone().cross(basis[axes[1]])).transpose();
  geo.applyMatrix4(R);
  b = box(); sz = b.getSize(new THREE.Vector3());
  const ends = (front) => {
    let lo = Infinity, hi = -Infinity, ys = [];
    for (let i = 0; i < P.count; i++) {
      const x = P.getX(i);
      if (front ? x > b.max.x - sz.x * 0.12 : x < b.min.x + sz.x * 0.12) { const y = P.getY(i); lo = Math.min(lo, y); hi = Math.max(hi, y); ys.push(y); }
    }
    ys.sort((a, c) => a - c);
    return { h: hi - lo, mid: ys.length ? ys[ys.length >> 1] : 0 };
  };
  // the muzzle is the thinner end
  if (ends(true).h > ends(false).h) geo.applyMatrix4(new THREE.Matrix4().makeRotationY(Math.PI));
  b = box();
  // more of the weapon hangs below the barrel line (magazine, grip, fuel tank)
  const line = ends(true).mid;
  if (b.max.y - line > line - b.min.y) geo.applyMatrix4(new THREE.Matrix4().makeRotationX(Math.PI));
  if (w.flip) geo.applyMatrix4(new THREE.Matrix4().makeRotationY(Math.PI));
  b = box(); sz = b.getSize(new THREE.Vector3());
  const k = w.len / sz.x;
  const grip = w.grip ?? 0.36;
  geo.applyMatrix4(new THREE.Matrix4().makeScale(k, k, k).multiply(new THREE.Matrix4().makeTranslation(
    -(b.min.x + sz.x * grip), -(b.min.y + sz.y * 0.42), -(b.min.z + sz.z / 2))));
  geo.computeVertexNormals();
  weaponGeos.set(key, geo);
  return geo;
}

const _wq = new THREE.Quaternion(), _wm = new THREE.Matrix4();
function attachWeapon(src, def, clip) {
  const w = def.weapon;
  let body = null;
  src.traverse((o) => { if (o.isSkinnedMesh && !body) body = o; });
  const wg = body && weaponGeometry(w);
  if (!wg) return;
  const bones = body.skeleton.bones;
  const iR = bones.findIndex((b) => /RightHand(_\d+)?$/.test(b.name));
  const iL = bones.findIndex((b) => /LeftHand(_\d+)?$/.test(b.name));
  if (iR < 0) return;
  // pose: the firing clip, where both hands hold the weapon
  let mixer = null;
  if (clip) { mixer = new THREE.AnimationMixer(src); mixer.clipAction(clip).play(); mixer.update(Math.min(0.05, clip.duration / 3)); }
  let top = src;
  while (top.parent) top = top.parent;
  top.updateMatrixWorld(true);
  const H = bones[iR].matrixWorld.clone();
  const pR = new THREE.Vector3().setFromMatrixPosition(H);
  const d = iL >= 0 ? new THREE.Vector3().setFromMatrixPosition(bones[iL].matrixWorld).sub(pR) : new THREE.Vector3(1, 0, 0);
  if (d.lengthSq() < 1e-8) d.set(1, 0, 0);
  d.normalize();
  const up = new THREE.Vector3(0, 1, 0).addScaledVector(d, -d.y).normalize();
  const D = new THREE.Matrix4().makeBasis(d, up, d.clone().cross(up));
  D.setPosition(pR.x, pR.y + (w.lift || 0), pR.z);
  // vertices in the bind space of the hand bone: bone.matrixWorld * boneInverse * v = D * v
  const M = new THREE.Matrix4().copy(body.skeleton.boneInverses[iR]).invert().multiply(H.clone().invert()).multiply(D);
  const geo = wg.clone().applyMatrix4(M);
  const n = geo.attributes.position.count;
  const si = new Uint16Array(n * 4), sw = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) { si[i * 4] = iR; sw[i * 4] = 1; }
  geo.setAttribute('skinIndex', new THREE.BufferAttribute(si, 4));
  geo.setAttribute('skinWeight', new THREE.BufferAttribute(sw, 4));
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.45, name: 'weapon' });
  const mesh = new THREE.SkinnedMesh(geo, mat);
  mesh.name = 'weapon';
  mesh.userData.weapon = true;
  body.parent.add(mesh);
  mesh.bind(body.skeleton, new THREE.Matrix4());
  if (mixer) { mixer.stopAllAction(); mixer.uncacheRoot(src); }
  void _wq; void _wm;
}

function actorProto(kind) {
  if (actors.has(kind)) return actors.get(kind);
  const def = DEFS[kind];
  const gltf = gltfs.get(def.file);
  if (!gltf) return null;
  // each kind gets its own copy, so several kinds can share one source file with different sizes
  const src = cloneSkinned(gltf.scene);
  const holder = new THREE.Group();
  const inner = new THREE.Group();
  inner.add(src);
  holder.add(inner);
  inner.rotation.y = def.yaw || 0;
  const byName = (nm) => (typeof nm === 'number' ? gltf.animations[nm] : gltf.animations.find((a) => a.name === nm));
  const fit = fitActor(inner, src, byName(def.clips?.idle ?? def.clips?.walk), def.h ? { h: def.h } : { len: def.len || 0.8 });
  const size = fit.size;
  // models that hover inside their own file: pull them down to the footprint
  if (def.lift) { inner.position.y += def.lift; size.y += def.lift; }
  if (def.weapon) attachWeapon(src, def, byName(def.clips?.attack ?? def.clips?.idle));
  src.traverse((o) => {
    if (o.isMesh) { o.castShadow = true; o.receiveShadow = false; o.frustumCulled = false; }
  });
  const clips = {};
  for (const [state, nm] of Object.entries(def.clips || {})) {
    const c = byName(nm);
    if (c) clips[state] = inPlace(c.clone());
  }
  const proto = { holder, clips, height: size.y, def };
  actors.set(kind, proto);
  return proto;
}

// a unit's own animated object
export function makeActor(kind, colorIdx) {
  const proto = actorProto(kind);
  if (!proto) return null;
  const obj = cloneSkinned(proto.holder);
  obj.traverse((o) => {
    if (!o.isMesh) return;
    if (o.userData.weapon) { o.material = teamMaterial(o.material, 0, { tint: '#ffffff', tintAmt: 0 }); return; }
    o.material = Array.isArray(o.material) ? o.material.map((m) => teamMaterial(m, colorIdx, proto.def)) : teamMaterial(o.material, colorIdx, proto.def);
  });
  const mixer = Object.keys(proto.clips).length ? new THREE.AnimationMixer(obj) : null;
  const actions = {};
  if (mixer) for (const [state, clip] of Object.entries(proto.clips)) actions[state] = mixer.clipAction(clip);
  return { obj, mixer, actions, state: null, height: proto.height, kind };
}

export function actorHeight(kind) { return actorProto(kind)?.height; }
export const isAnimated = (kind) => !!DEFS[kind] && !!DEFS[kind].clips;

// building or organ group (one per building)
export function makeBuilding(kind, colorIdx, size) {
  const def = DEFS[kind];
  if (!def || !hasModel(kind)) return null;
  const g = new THREE.Group();
  const out = { group: g, height: 0, turret: null, mixers: [] };
  if (def.parts) {
    for (const [file, x, z, sz, yaw] of def.parts) {
      if (file === '@pad') { g.add(landingPad(x, z, sz)); continue; }
      const gl = gltfs.get(file);
      if (gl.animations.length) {
        // pulsing organic parts keep their own animation
        const src = cloneSkinned(gl.scene);
        const inner = new THREE.Group();
        inner.add(src);
        inner.rotation.y = yaw;
        const box = measure(inner);
        const bs = box.getSize(new THREE.Vector3()), s = sz / Math.max(bs.x, bs.z), c = box.getCenter(new THREE.Vector3());
        inner.scale.setScalar(s);
        inner.position.set(x - c.x * s, -box.min.y * s, z - c.z * s);
        src.traverse((o) => {
          if (o.isMesh) { o.material = teamMaterial(o.material, colorIdx, { tint: 'team', tintAmt: 0.08 }); o.castShadow = true; o.receiveShadow = true; o.frustumCulled = false; }
        });
        g.add(inner);
        const mixer = new THREE.AnimationMixer(src);
        const act = mixer.clipAction(gl.animations[0]);
        act.time = Math.random() * gl.animations[0].duration;
        act.play();
        out.mixers.push(mixer);
        out.height = Math.max(out.height, bs.y * s);
      } else {
        const m = staticModel(file, { foot: sz, yaw });
        for (const p of m.parts) {
          const mesh = new THREE.Mesh(p.geo, teamMaterial(p.mat, colorIdx, { tint: 'team', tintAmt: 0.08 }));
          mesh.position.set(x, 0, z);
          mesh.castShadow = mesh.receiveShadow = true;
          g.add(mesh);
        }
        out.height = Math.max(out.height, m.height);
      }
    }
    return out;
  }
  const m = staticModel(def.file, { ...def, foot: size * (def.fit || 0.95) });
  if (!m) return null;
  for (const p of m.parts) {
    const mesh = new THREE.Mesh(p.geo, teamMaterial(p.mat, colorIdx, def));
    mesh.castShadow = mesh.receiveShadow = true;
    g.add(mesh);
  }
  if (m.turret) {
    const tg = new THREE.Group();
    tg.position.set(...m.pivot);
    for (const p of m.turret) {
      const mesh = new THREE.Mesh(p.geo, teamMaterial(p.mat, colorIdx, def));
      mesh.castShadow = mesh.receiveShadow = true;
      tg.add(mesh);
    }
    g.add(tg);
    out.turret = tg;
  }
  out.height = m.height;
  return out;
}

// a concrete landing pad with a painted circle and H (drawn once, shared)
let padMat = null;
function landingPad(x, z, sz) {
  if (!padMat) {
    const c = document.createElement('canvas');
    c.width = c.height = 256;
    const g = c.getContext('2d');
    g.fillStyle = '#6d6c68';
    g.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 2600; i++) {
      const v = 90 + Math.random() * 40;
      g.fillStyle = `rgba(${v},${v},${v - 4},0.35)`;
      g.fillRect(Math.random() * 256, Math.random() * 256, 2, 2);
    }
    g.strokeStyle = 'rgba(40,40,38,0.5)';
    g.lineWidth = 2;
    for (const p of [86, 170]) { g.beginPath(); g.moveTo(p, 0); g.lineTo(p, 256); g.moveTo(0, p); g.lineTo(256, p); g.stroke(); }
    g.strokeStyle = '#e7b52c';
    g.lineWidth = 12;
    g.beginPath(); g.arc(128, 128, 96, 0, Math.PI * 2); g.stroke();
    g.fillStyle = '#ecebe4';
    g.fillRect(84, 70, 22, 116); g.fillRect(150, 70, 22, 116); g.fillRect(84, 117, 88, 22);
    for (let i = 0; i < 8; i++) { g.fillStyle = i % 2 ? '#e7b52c' : '#1d1d1b'; g.fillRect(i * 32, 0, 32, 8); g.fillRect(i * 32, 248, 32, 8); }
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    padMat = withFow(new THREE.MeshStandardMaterial({ map: tex, roughness: 0.92, metalness: 0 }), 'fow');
  }
  const m = new THREE.Mesh(new THREE.BoxGeometry(sz, 0.08, sz), padMat);
  m.position.set(x, 0.04, z);
  m.receiveShadow = true;
  return m;
}

// vehicle model for instanced drawing
export function vehicleModel(kind) {
  const def = DEFS[kind];
  return def && gltfs.has(def.file) ? staticModel(def.file, def) : null;
}

export function propModel(file) {
  return gltfs.has(file) ? staticModel(file, { len: PROP_SIZE[file] || 1 }) : null;
}

export function credits() {
  return fetch(`${ASSET_ROOT}credits.json`).then((r) => r.json());
}
