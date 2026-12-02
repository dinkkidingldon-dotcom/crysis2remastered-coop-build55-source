// Third-party models (CC BY / CC0, see CREDITS.md), prepared for the RTS view.
// Every model is normalised once after loading: rotated to face +X, scaled to its in-game size,
// centred on its footprint and standing on y = 0.
//  * static models (vehicles, buildings, props) are baked into one geometry per material, split
//    into a body and an optional turret, and drawn instanced or as plain meshes;
//  * animated models (infantry, creatures) are cloned per unit and driven by an AnimationMixer.
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { SLOT_COLORS } from '../config.js';
import { withFow } from './shared.js';

export const ASSET_ROOT = 'assets/';
const HALF_PI = Math.PI / 2;

// In-game look of each kind. Sizes are in tiles: `len` = longest horizontal side, `h` = height.
// yaw turns the model so that it faces +X. clips name the animations used for each unit state.
export const DEFS = {
  // humans
  engineer: { file: 'infantry', h: 0.66, yaw: HALF_PI, tint: '#d9a441', tintAmt: 0.45, clips: { idle: 'Idle', walk: 'Walk', attack: 'Rifle_stand', work: 'Crouch' } },
  rifleman: { file: 'infantry', h: 0.7, yaw: HALF_PI, tint: 'team', tintAmt: 0.3, clips: { idle: 'Rifle_stand', walk: 'Walk', attack: 'Rifle_stand' } },
  flamer: { file: 'infantry', h: 0.72, yaw: HALF_PI, tint: '#4a4a44', tintAmt: 0.55, clips: { idle: 'Idle', walk: 'Walk', attack: 'Rifle_stand' } },
  rocketeer: { file: 'infantry', h: 0.7, yaw: HALF_PI, tint: '#6d7a52', tintAmt: 0.5, clips: { idle: 'Rifle_crouch', walk: 'Walk', attack: 'Rifle_crouch' } },
  apc: { file: 'apc', len: 1.15, yaw: -HALF_PI, turretY: 0.7, tint: 'team', tintAmt: 0.22 },
  tank: { file: 'tank', len: 1.35, yaw: Math.PI, turretY: 0.62, tint: 'team', tintAmt: 0.2 },
  artillery: { file: 'artillery', len: 1.45, yaw: -HALF_PI, tint: 'team', tintAmt: 0.2 },
  // human buildings (footprint in tiles comes from BUILDINGS[kind].size)
  hq: { file: 'hq', fit: 0.96, yaw: 0, tint: 'team', tintAmt: 0.12 },
  generator: { file: 'generator', fit: 0.85, yaw: 0, tint: 'team', tintAmt: 0.1 },
  barracks: { file: 'barracks', fit: 0.95, yaw: HALF_PI, tint: 'team', tintAmt: 0.1, skipMat: /Window_Glass|Inside|Ceiling|Camera/i },
  factory: { file: 'factory', fit: 0.98, yaw: 0, tint: 'team', tintAmt: 0.1 },
  purifier: { file: 'purifier', fit: 1.0, yaw: 0, tint: 'team', tintAmt: 0.08, skipMat: /Grass/i },
  bunker: { file: 'bunker', fit: 0.8, yaw: 0, turretY: 0.6, tint: 'team', tintAmt: 0.15 },
  // infected
  scavenger: { file: 'scavenger', len: 0.75, yaw: HALF_PI, tint: 'team', tintAmt: 0.12, clips: { idle: 'Idle', walk: 'Walk', attack: 'Attack(1)', work: 'Attack(2)', death: 'Death' } },
  walker: { file: 'walker', h: 0.7, yaw: HALF_PI, tint: 'team', tintAmt: 0.1, clips: { idle: 'Idle', walk: 'Walk_InPlace', attack: 'Attack', death: 'FallingBack' } },
  leaper: { file: 'leaper', len: 0.8, yaw: HALF_PI, tint: 'team', tintAmt: 0.12, clips: { idle: 0, walk: 0, attack: 0 } },
  spitter: { file: 'spitter', h: 0.72, yaw: HALF_PI, tint: 'team', tintAmt: 0.1, clips: { idle: 'Zombie_Idle', walk: 'Zombie_Walk_Root', attack: 'Zombie_Skill' } },
  bloater: { file: 'bloater', len: 0.85, yaw: 0, tint: 'team', tintAmt: 0.1 },
  brute: { file: 'brute', h: 1.1, yaw: HALF_PI, tint: 'team', tintAmt: 0.1, clips: { idle: 'Armature|Armature|Armature|Armature|IdleComplete', walk: 'Walk_InPlace', attack: 'Jump' } },
  queen: { file: 'queen', len: 1.4, yaw: HALF_PI, tint: 'team', tintAmt: 0.1, clips: { idle: 'Basic Idle', walk: 'Walk Cycle', attack: 'Shield Block', death: 'Burrow' } },
  // infected buildings are put together from several organic parts: [file, x, z, size, yaw]
  nest: { parts: [['flesh_blob', 0, 0, 1.9, 0], ['egg_cluster', 0.85, 0.7, 0.9, 1], ['egg_sack', -0.9, 0.6, 0.8, 2], ['pod', 0.7, -0.85, 0.9, 4]] },
  node: { parts: [['egg_cluster', 0, 0, 1.5, 0]] },
  root: { parts: [['pod', 0, 0, 1.25, 0.6]] },
  incubator: { parts: [['egg_sack', -0.55, -0.3, 1.35, 0], ['egg_sack', 0.6, 0.45, 1.1, 2.2], ['egg_cluster', 0.5, -0.8, 1.0, 1]] },
  womb: { parts: [['pod', 0, 0, 2.2, 0.4], ['egg_cluster', -0.9, 0.9, 0.9, 2]] },
  sporetower: { parts: [['flesh_blob', 0, 0, 1.35, 0]] },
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
const gltfs = new Map();
const statics = new Map();
const actors = new Map();
const teamMats = new Map();
export const env = { hdr: null, ground: null, loaded: false };

function allFiles() {
  const s = new Set();
  for (const d of Object.values(DEFS)) {
    if (d.file) s.add(d.file);
    if (d.parts) for (const p of d.parts) s.add(p[0]);
  }
  for (const list of Object.values(PROPS)) for (const f of list) s.add(f);
  s.add('crystal');
  return [...s];
}

const GROUND_LAYERS = ['grass', 'dirt', 'rock', 'mud', 'burnt', 'concrete'];

function loadImage(url) {
  return new Promise((res, rej) => {
    const img = new Image();
    img.onload = () => res(img);
    img.onerror = () => rej(new Error('image ' + url));
    img.src = url;
  });
}

// ground textures go into two texture arrays (colour and normal), one layer per ground type
async function loadGround(size) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  const make = async (suffix, srgb) => {
    const data = new Uint8Array(size * size * 4 * GROUND_LAYERS.length);
    for (let i = 0; i < GROUND_LAYERS.length; i++) {
      const img = await loadImage(`${ASSET_ROOT}tex/${GROUND_LAYERS[i]}_${suffix}.webp`);
      ctx.drawImage(img, 0, 0, size, size);
      data.set(ctx.getImageData(0, 0, size, size).data, i * size * size * 4);
    }
    const t = new THREE.DataArrayTexture(data, size, size, GROUND_LAYERS.length);
    t.format = THREE.RGBAFormat;
    t.type = THREE.UnsignedByteType;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.magFilter = THREE.LinearFilter;
    t.generateMipmaps = true;
    t.anisotropy = 4;
    t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.needsUpdate = true;
    return t;
  };
  return { col: await make('col', true), nrm: await make('nrm', false), layers: GROUND_LAYERS };
}

export async function loadAssets(onProgress, quality = 'high') {
  if (env.loaded) return;
  const files = allFiles();
  const total = files.length + 2;
  let n = 0;
  const tick = () => onProgress?.(++n / total);
  const jobs = files.map(async (f) => {
    try { gltfs.set(f, await loader.loadAsync(`${ASSET_ROOT}models/${f}.glb`)); } catch (err) { console.warn('model', f, err); }
    tick();
  });
  jobs.push((async () => {
    try { env.hdr = await new HDRLoader().loadAsync(`${ASSET_ROOT}sky.hdr`); } catch (err) { console.warn('hdr', err); }
    tick();
  })());
  jobs.push((async () => {
    try { env.ground = await loadGround(quality === 'high' ? 1024 : 512); } catch (err) { console.warn('ground', err); }
    tick();
  })());
  await Promise.all(jobs);
  env.loaded = true;
}

export const hasModel = (kind) => {
  const d = DEFS[kind];
  return !!d && (d.parts ? d.parts.every((p) => gltfs.has(p[0])) : gltfs.has(d.file));
};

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

// team-coloured copy of a material (cached)
export function teamMaterial(mat, colorIdx, def) {
  const tint = def.tint || 'team';
  const key = mat.uuid + '|' + (tint === 'team' ? colorIdx : tint) + '|' + def.tintAmt;
  let m = teamMats.get(key);
  if (!m) {
    m = prepMaterial(mat);
    const c = new THREE.Color(tint === 'team' ? SLOT_COLORS[colorIdx].main : tint);
    if (m.color) m.color.lerp(c, def.tintAmt ?? 0.2);
    teamMats.set(key, m);
  }
  return m;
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
    if (o.isMesh) o.material = Array.isArray(o.material) ? o.material.map((m) => teamMaterial(m, colorIdx, proto.def)) : teamMaterial(o.material, colorIdx, proto.def);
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

// vehicle model for instanced drawing
export function vehicleModel(kind) {
  const def = DEFS[kind];
  return def && gltfs.has(def.file) ? staticModel(def.file, def) : null;
}

// virit deposit: a photo-textured ice cluster, recoloured by the renderer's crystal shader
export function crystalModel() {
  return gltfs.has('crystal') ? staticModel('crystal', { h: 0.95 }) : null;
}

export function propModel(file) {
  return gltfs.has(file) ? staticModel(file, { len: PROP_SIZE[file] || 1 }) : null;
}

export function credits() {
  return fetch(`${ASSET_ROOT}credits.json`).then((r) => r.json());
}
