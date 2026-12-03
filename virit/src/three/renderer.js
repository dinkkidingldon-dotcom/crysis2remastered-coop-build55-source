// 3D renderer (Three.js). Reads the simulation state each frame and draws it; never changes it.
// Coordinates: the simulation works in pixels on a 2D plane (TILE px per tile); the scene uses
// one unit per tile with X = x / TILE, Z = y / TILE and Y up.
import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { TILE, UNITS, BUILDINGS, WEAPONS, VIRIT, SLOT_COLORS } from '../config.js';
import { Terrain, BORDER, detailTexture, veinTexture, waterNormals } from './terrain.js';
import { T } from '../map.js';
import { getModel, decorModels, wreckModel, corpseModels } from './models.js';
import { buildCity, cityMaterial, flatWalls } from './city.js';
import { Particles, Tracers } from './fx.js';
import { buildVirit } from './veins.js';
import { U, withFow } from './shared.js';
import { DEFS, env, hasModel, isAnimated, makeActor, makeBuilding, vehicleModel, propModel, PROPS, teamMaterial, actorHeight, ASSET_ROOT, measure } from './assets.js';

const TAU = Math.PI * 2;
const rgb = (h) => { const c = new THREE.Color(h); return [c.r, c.g, c.b]; };
const tmpM = new THREE.Matrix4(), tmpM2 = new THREE.Matrix4(), tmpQ = new THREE.Quaternion(), tmpE = new THREE.Euler();
const tmpV = new THREE.Vector3(), tmpS = new THREE.Vector3(), tmpC = new THREE.Color(), tmpN = new THREE.Vector3(), tmpQ2 = new THREE.Quaternion();
const UP = new THREE.Vector3(0, 1, 0);

// terrain: detail grain, decals (scorch marks), and the Weave drawn as glowing veins
const terrainFrag = (fs, photo = false) => fs
  .replace('#include <common>', '#include <common>\nfloat veinH = 0.0;')
  .replace('#include <clearcoat_normal_fragment_begin>', `{
      // painted veins stand out of the ground: bump from the screen-space slope of their height
      vec2 dh = vec2(dFdx(veinH), dFdy(veinH));
      vec3 sx = dFdx(-vViewPosition), sy = dFdy(-vViewPosition);
      vec3 r1 = cross(sy, normal), r2 = cross(normal, sx);
      float det = dot(sx, r1);
      normal = normalize(abs(det) * normal - sign(det) * (dh.x * r1 + dh.y * r2));
    }
    #include <clearcoat_normal_fragment_begin>`)
  .replace('#include <map_fragment>', `#include <map_fragment>
    float webGlow = 0.0, fieldGlow = 0.0, fieldEdge = 0.0; veinH = 0.0;
    {
      ${photo ? '' : `float d1 = texture2D(uDetail, vWorldXZ * 0.45).r;
      float d2 = texture2D(uDetail, vWorldXZ * 1.9).r;
      diffuseColor.rgb *= 0.74 + d1 * 0.36 + (d2 - 0.5) * 0.2;`}
      vec2 muv = vFowUv;
      if (muv.x >= 0.0 && muv.y >= 0.0 && muv.x <= 1.0 && muv.y <= 1.0) {
        diffuseColor.rgb *= texture2D(uDecal, vec2(muv.x, 1.0 - muv.y)).rgb;
        // green zones: lush grass threaded with glowing virit; it withers as the field is mined out
        vec4 fld = texture2D(uField, muv);
        float fm = smoothstep(0.32, 0.68, fld.r);
        float amt = clamp(fld.g / max(fld.r, 0.02), 0.0, 1.0);
        vec3 lush = diffuseColor.rgb * vec3(0.6, 1.08, 0.46);
        vec3 dry = diffuseColor.rgb * vec3(1.02, 0.9, 0.68);
        diffuseColor.rgb = mix(diffuseColor.rgb, mix(dry, lush, smoothstep(0.04, 0.45, amt)), fm);
        float fv1 = texture2D(uVein, vWorldXZ * 0.29 + vec2(0.5, 0.2)).r;
        float fv2 = texture2D(uVein, vWorldXZ * 0.63 + vec2(0.13, 0.61)).r;
        float fhalo = max(smoothstep(0.15, 0.4, fv1), smoothstep(0.2, 0.45, fv2) * 0.7) * fm;
        float fvein = max(smoothstep(0.55, 0.95, fv1), smoothstep(0.6, 0.95, fv2) * 0.8) * fm * smoothstep(0.02, 0.5, amt);
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.5, 0.42, 0.55), fhalo * 0.6);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.2, 0.03, 0.3), fvein * 0.92);
        fieldGlow = fvein * (0.25 + 0.5 * amt);
        veinH += (fvein + fhalo * 0.35) * 0.045 * (0.3 + 0.7 * amt);
        float fe = abs(fld.r - 0.5);
        fieldEdge = (1.0 - smoothstep(0.0, fwidth(fld.r) * 1.6 + 0.004, fe)) * step(0.001, fld.r);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.5, 0.85, 0.3), fieldEdge * 0.5);
        float web = texture2D(uWeb, muv).r;
        float wv = smoothstep(0.1, 0.55, web);
        float v1 = texture2D(uVein, vWorldXZ * 0.21).r;
        float v2 = texture2D(uVein, vWorldXZ * 0.37 + vec2(0.37, 0.11)).r;
        float v = max(v1, v2 * 0.7);
        // infested ground: darker, wet, purple-black
        ${photo ? `
        webWet = wv;
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.42, 0.3, 0.36) + vec3(0.03, 0.0, 0.025), wv * 0.85);
        float halo = smoothstep(0.35, 0.7, v) * wv;
        float core = smoothstep(0.8, 0.98, v) * wv;
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.11, 0.025, 0.09), halo * 0.75);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.3, 0.07, 0.36), core * 0.9);
        webGlow = core * 0.45;
        veinH += (core + halo * 0.4) * 0.04;` : `
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.38, 0.26, 0.42) + vec3(0.035, 0.0, 0.045), wv * 0.9);
        float halo = smoothstep(0.15, 0.4, v) * wv;
        float core = smoothstep(0.6, 0.95, v) * wv;
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.2, 0.04, 0.24), halo * 0.8);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.42, 0.12, 0.55), core);
        webGlow = core;
        veinH += (core + halo * 0.4) * 0.04;`}
      }
    }`)
  .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
    totalEmissiveRadiance += vec3(0.62, 0.2, 1.0) * webGlow * (0.55 + 0.45 * sin(uTime * 2.1 + vWorldXZ.x * 0.6 + vWorldXZ.y * 0.45));
    totalEmissiveRadiance += vec3(0.5, 0.12, 1.0) * fieldGlow * (0.45 + 0.35 * sin(uTime * 1.4 + vWorldXZ.x * 0.9 - vWorldXZ.y * 0.7));
    totalEmissiveRadiance += vec3(0.3, 0.75, 0.2) * fieldEdge * 0.22;`);


// photographic ground: five Poly Haven layers in texture arrays, mixed by the splat weights with a
// height-aware blend, plus their normal maps and per-layer roughness
const groundVert = (vs) => vs
  .replace('#include <common>', '#include <common>\nvarying vec3 vWN;')
  .replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>\nvWN = objectNormal;');
const groundFrag = (fs) => fs
  .replace('#include <common>', `#include <common>
    uniform sampler2DArray uGCol; uniform sampler2DArray uGNrm; uniform sampler2D uSplat;
    uniform vec4 uSplatRect; uniform float uGScale;
    varying vec3 vWN;
    vec4 gW0 = vec4(1.0, 0.0, 0.0, 0.0); float gW1 = 0.0; vec2 gUv = vec2(0.0); float webWet = 0.0;`)
  .replace('#include <map_fragment>', `{
      vec4 sp = texture(uSplat, (vWorldXZ - uSplatRect.xy) / uSplatRect.zw);
      vec2 guv = vWorldXZ * uGScale;
      gUv = guv;
      vec3 cg = texture(uGCol, vec3(guv, 0.0)).rgb;
      cg = mix(cg, texture(uGCol, vec3(vWorldXZ * uGScale * 0.31 + vec2(0.31, 0.77), 0.0)).rgb, 0.4);
      vec3 cd = texture(uGCol, vec3(guv, 1.0)).rgb;
      cd = mix(cd, vec3(dot(cd, vec3(0.333))), 0.4) * vec3(0.8, 0.76, 0.72);
      vec3 cr = texture(uGCol, vec3(guv * 0.9, 2.0)).rgb;
      vec3 cm = texture(uGCol, vec3(guv * 2.4, 3.0)).rgb;
      vec3 cb = texture(uGCol, vec3(guv, 4.0)).rgb;
      float wg = max(0.0, 1.0 - sp.r - sp.g - sp.b - sp.a);
      vec3 L = vec3(0.333);
      float hg = dot(cg, L) + wg * 1.6, hd = dot(cd, L) + sp.r * 1.6, hr = dot(cr, L) + sp.g * 1.6, hm = dot(cm, L) + sp.b * 1.6, hb = dot(cb, L) + sp.a * 1.6;
      float top = max(max(max(hg, hd), max(hr, hm)), hb) - 0.3;
      float bg = max(hg - top, 0.0) * step(0.004, wg), bd = max(hd - top, 0.0) * step(0.004, sp.r);
      float br = max(hr - top, 0.0) * step(0.004, sp.g), bm = max(hm - top, 0.0) * step(0.004, sp.b), bb = max(hb - top, 0.0) * step(0.004, sp.a);
      float bs = bg + bd + br + bm + bb + 1e-4;
      gW0 = vec4(bg, bd, br, bm) / bs; gW1 = bb / bs;
      vec3 col = cg * gW0.x + cd * gW0.y + cr * gW0.z + cm * gW0.w + cb * gW1;
      col = mix(col, col * vec3(0.66, 0.6, 0.62), gW1);
      col *= 0.8 + texture2D(uDetail, vWorldXZ * 0.045).r * 0.4;
      vec4 mk = texture2D(uMark, (vWorldXZ - uSplatRect.xy) / uSplatRect.zw);
      col = mix(col, mk.rgb * 0.8, mk.a * gW0.z);
      diffuseColor.rgb *= col;
    }
    #include <map_fragment>`)
  .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
    roughnessFactor = dot(gW0, vec4(0.96, 0.94, 0.86, 0.8)) + gW1 * 0.92;
    roughnessFactor = mix(roughnessFactor, 0.38, webWet * 0.8);`)
  .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
    {
      vec3 nt = (texture(uGNrm, vec3(gUv, 0.0)).xyz * 2.0 - 1.0) * gW0.x
        + (texture(uGNrm, vec3(gUv, 1.0)).xyz * 2.0 - 1.0) * gW0.y
        + (texture(uGNrm, vec3(gUv * 0.9, 2.0)).xyz * 2.0 - 1.0) * gW0.z
        + (texture(uGNrm, vec3(gUv * 2.4, 3.0)).xyz * 2.0 - 1.0) * gW0.w
        + (texture(uGNrm, vec3(gUv, 4.0)).xyz * 2.0 - 1.0) * gW1;
      nt.xy *= 1.3;
      vec3 Ng = normalize(vWN);
      vec3 T = normalize(vec3(1.0, 0.0, 0.0) - Ng * Ng.x);
      vec3 B = cross(Ng, T);
      vec3 Nw = normalize(T * nt.x + B * nt.y + Ng * max(nt.z, 0.05));
      normal = normalize((viewMatrix * vec4(Nw, 0.0)).xyz);
    }`);

// living ground under infected organs: an irregular, slightly domed membrane
function organPadGeometry(size, seed, ground = null) {
  const R = size * 0.56, rings = 6, segs = 40;
  const pos = [], uv = [], idx = [];
  const rim = (a) => 1 + 0.13 * Math.sin(a * 3 + seed * 5) + 0.08 * Math.sin(a * 7 + seed * 11) + 0.05 * Math.sin(a * 13 + seed * 3);
  pos.push(0, 0.16, 0); uv.push(0, 0);
  for (let r = 1; r <= rings; r++) {
    const t = r / rings;
    for (let i = 0; i < segs; i++) {
      const a = (i / segs) * TAU, rr = R * t * rim(a);
      const x = Math.cos(a) * rr, z = Math.sin(a) * rr;
      const y = 0.16 * (1 - t * t) - (r === rings ? 0.08 : 0) + 0.025 * Math.sin(x * 4.1 + z * 3.3 + seed) + (ground ? ground(x, z) : 0);
      pos.push(x, y, z); uv.push(x * 0.45, z * 0.45);
    }
  }
  for (let i = 0; i < segs; i++) idx.push(0, 1 + ((i + 1) % segs), 1 + i);
  for (let r = 1; r < rings; r++) {
    const a0 = 1 + (r - 1) * segs, a1 = 1 + r * segs;
    for (let i = 0; i < segs; i++) {
      const j = (i + 1) % segs;
      idx.push(a0 + i, a0 + j, a1 + i, a0 + j, a1 + j, a1 + i);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

const DECOR_CHUNK = 12; // tiles per decor culling cell

class Batch {
  constructor(scene, geo, mat, shadow, cap = 16) {
    this.scene = scene; this.geo = geo; this.mat = mat; this.shadow = shadow;
    this.n = 0;
    this.make(cap);
  }
  make(cap) {
    if (this.mesh) { this.scene.remove(this.mesh); this.mesh.dispose(); }
    this.cap = cap;
    this.mesh = new THREE.InstancedMesh(this.geo, this.mat, cap);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.castShadow = this.shadow;
    this.mesh.receiveShadow = this.shadow;
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
    this.scene.add(this.mesh);
  }
  push(m, color) {
    if (this.n >= this.cap) {
      const old = this.mesh;
      const keep = new Float32Array(old.instanceMatrix.array);
      const keepC = old.instanceColor ? new Float32Array(old.instanceColor.array) : null;
      this.make(this.cap * 2);
      this.mesh.instanceMatrix.array.set(keep);
      if (keepC) { this.mesh.setColorAt(0, tmpC.setRGB(1, 1, 1)); this.mesh.instanceColor.array.set(keepC); }
    }
    this.mesh.setMatrixAt(this.n, m);
    if (color) this.mesh.setColorAt(this.n, color);
    this.n++;
  }
  begin() { this.n = 0; }
  end() {
    this.mesh.count = this.n;
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }
  dispose() { this.scene.remove(this.mesh); this.mesh.dispose(); }
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.quality = 'high';
    this.gl = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance', alpha: false });
    this.gl.outputColorSpace = THREE.SRGBColorSpace;
    this.gl.toneMapping = THREE.ACESFilmicToneMapping;
    this.gl.toneMappingExposure = 1.05;
    this.gl.shadowMap.enabled = true;
    this.gl.shadowMap.type = THREE.PCFSoftShadowMap;
    this.overlay = document.createElement('canvas');
    this.overlay.id = 'overlay';
    canvas.after(this.overlay);
    this.octx = this.overlay.getContext('2d');
    this.camera = new THREE.PerspectiveCamera(36, 1, 0.5, 400);
    this.pitch = THREE.MathUtils.degToRad(49);
    this.dist = 16;
    this.target = new THREE.Vector3();
    this.w = 1; this.h = 1; this.dpr = 1;
    this.selection = [];
    this.ghost = null;
    this.box = null;
    this.alerts = [];
    this.world = null;
    this.time = 0;
    this.shake = 0;
    this.raycaster = new THREE.Raycaster();
    this.groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    this.icons = new Map();
    U.uDetail.value = detailTexture();
    U.uVein.value = veinTexture();
    this.waterN = waterNormals();
    this.mats = {
      body: withFow(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.72, metalness: 0.12 }), 'body'),
      glow: withFow(new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false, color: new THREE.Color(2.2, 2.2, 2.2) }), 'glow'),
      ring: new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.95, depthTest: false, depthWrite: false, toneMapped: false }),
      ping: new THREE.MeshBasicMaterial({ transparent: true, depthTest: false, depthWrite: false, toneMapped: false, blending: THREE.AdditiveBlending }),
      ghost: new THREE.MeshStandardMaterial({ vertexColors: true, transparent: true, opacity: 0.55, roughness: 0.6, depthWrite: false }),
      ghostGlow: new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.7, toneMapped: false }),
      foot: new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.38, depthWrite: false, toneMapped: false }),
      scaffold: new THREE.LineBasicMaterial({ color: '#ffb627', transparent: true, opacity: 0.8 }),
    };
    this.ringGeo = new THREE.RingGeometry(0.84, 1, 40).rotateX(-Math.PI / 2);
    this.thinRingGeo = new THREE.RingGeometry(0.975, 1, 96).rotateX(-Math.PI / 2);
    this.decor = decorModels();
    this.corpseGeo = corpseModels();
    this.wreckGeo = wreckModel();
  }

  // ultra: 4K ground textures, 4096 shadows, full retina; high: bloom, 2048 shadows, retina;
  // medium: 1024 shadows, no bloom; low: no shadows, 1x pixels
  get top() { return this.quality === 'high' || this.quality === 'ultra'; }
  setQuality(q) {
    this.quality = q;
    this.gl.shadowMap.enabled = q !== 'low';
    if (this.sun) {
      this.sun.castShadow = q !== 'low';
      const n = q === 'ultra' ? 4096 : q === 'high' ? 2048 : 1024;
      if (this.sun.shadow.mapSize.x !== n) { this.sun.shadow.mapSize.set(n, n); this.sun.shadow.map?.dispose(); this.sun.shadow.map = null; }
    }
    if (!this.top) this.composer = null;
    this.scene?.traverse((o) => { if (o.material) [].concat(o.material).forEach((m) => { m.needsUpdate = true; }); });
    if (this.world) this.resize(this.w, this.h);
  }

  resize(w, h) {
    this.w = w; this.h = h;
    const dpr = window.devicePixelRatio || 1;
    this.dpr = this.quality === 'ultra' ? Math.min(dpr, 2) : this.top ? Math.min(dpr, w * h > 1400000 ? 1.25 : 2) : this.quality === 'medium' ? Math.min(dpr, 1.5) : 1;
    this.gl.setPixelRatio(this.dpr);
    this.gl.setSize(w, h, true);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.overlay.width = Math.round(w * Math.min(dpr, 2));
    this.overlay.height = Math.round(h * Math.min(dpr, 2));
    this.overlay.style.width = w + 'px';
    this.overlay.style.height = h + 'px';
    this.odpr = Math.min(dpr, 2);
    if (this.composer) {
      this.composer.setPixelRatio(this.dpr);
      this.composer.setSize(w, h);
    }
    const scale = (h * this.dpr) / (2 * Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)));
    if (this.fxAdd) {
      for (const f of [this.fxAdd, this.fxSmoke, this.fxProj, this.fxFire, this.fxFlash]) { f.uniforms.uScale.value = scale; f.uniforms.uMaxPx.value = h * this.dpr * (f === this.fxFire || f === this.fxSmoke ? 0.4 : 0.22); }
      this.tracers.uniforms.uPx.value = 1.5 / scale;
    }
    if (this.world) this.clampCam();
  }

  // ---------------- world setup ----------------
  setWorld(world) {
    this.dispose();
    this.world = world;
    const map = world.map;
    U.uMapSize.value.set(map.w, map.h);
    const scene = new THREE.Scene();
    this.scene = scene;
    scene.background = new THREE.Color('#0d0c11');
    scene.fog = new THREE.Fog('#16141c', 55, 150);
    // light: image-based ambient from the sky HDRI when it is loaded, a sun for shadows
    const photo = !!(env.ground && env.hdr);
    if (env.hdr && !this.envTex) {
      const pm = new THREE.PMREMGenerator(this.gl);
      env.hdr.mapping = THREE.EquirectangularReflectionMapping;
      this.envTex = pm.fromEquirectangular(env.hdr).texture;
      pm.dispose();
    }
    scene.environment = this.envTex || null;
    scene.environmentIntensity = 0.6;
    const hemi = new THREE.HemisphereLight('#c9d6ff', '#4a3f30', photo ? 0.45 : 1.05);
    scene.add(hemi);
    const sun = new THREE.DirectionalLight('#fff1dc', photo ? 2.7 : 2.4);
    sun.castShadow = this.quality !== 'low';
    this.gl.shadowMap.enabled = this.quality !== 'low';
    const hi = this.top;
    const sm = this.quality === 'ultra' ? 4096 : hi ? 2048 : 1024;
    sun.shadow.mapSize.set(sm, sm);
    sun.shadow.bias = -0.0006;
    sun.shadow.normalBias = 0.02;
    scene.add(sun, sun.target);
    this.sun = sun;
    // terrain
    const terrain = new Terrain(world, this.quality === 'ultra' ? 4 : this.top ? 3 : 2);
    this.terrain = terrain;
    // green zones: R mask, G virit left (updated as fields are mined and regrow)
    this.fieldData = new Uint8Array(map.w * map.h * 4);
    U.uField.value = new THREE.DataTexture(this.fieldData, map.w, map.h, THREE.RGBAFormat, THREE.UnsignedByteType);
    U.uField.value.magFilter = U.uField.value.minFilter = THREE.LinearFilter;
    this.fieldVer = -1; this.fieldT = 0;
    this.updateFields(true);
    U.uMark.value = photo ? terrain.buildMarkings() : null;
    let tmat;
    if (photo) {
      U.uGCol.value = env.ground.col;
      U.uGNrm.value = env.ground.nrm;
      U.uSplat.value = terrain.buildSplat();
      U.uSplatRect.value.set(-BORDER, -BORDER, terrain.W, terrain.H);
      tmat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.92, metalness: 0 });
      withFow(tmat, 'ground', (fs) => terrainFrag(groundFrag(fs), true), groundVert);
    } else tmat = withFow(new THREE.MeshStandardMaterial({ map: terrain.texture, roughness: 0.94, metalness: 0 }), 'terrain', terrainFrag);
    const tmesh = new THREE.Mesh(terrain.geo, tmat);
    tmesh.receiveShadow = true;
    scene.add(tmesh);
    this.terrainMesh = tmesh;
    // water (only on maps that have some)
    this.water = null;
    if (terrain.hasWater) {
    const wn = this.waterN;
    wn.repeat.set(terrain.W / 3, terrain.H / 3);
    // water depth from the terrain heights: clear shallows, dark deep water, a wet shoreline
    const WL = terrain.waterLevel, DR = 4, dw = Math.ceil(terrain.W * DR), dh = Math.ceil(terrain.H * DR);
    const dep = new Uint8Array(dw * dh);
    for (let j = 0; j < dh; j++) for (let i = 0; i < dw; i++) {
      const d = WL - terrain.heightAt(i / DR - BORDER, j / DR - BORDER);
      dep[j * dw + i] = Math.max(0, Math.min(255, Math.round((d + 0.1) / 0.5 * 255)));
    }
    const depTex = new THREE.DataTexture(dep, dw, dh, THREE.RedFormat, THREE.UnsignedByteType);
    depTex.magFilter = depTex.minFilter = THREE.LinearFilter;
    depTex.needsUpdate = true;
    this.waterDepth = depTex;
    const wmat = withFow(new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.1, metalness: 0.0, transparent: true, opacity: 1, normalMap: wn, normalScale: new THREE.Vector2(0.3, 0.3), envMapIntensity: 0.8 }), 'water', (fs) => fs
      .replace('#include <common>', '#include <common>\nuniform sampler2D uWDepth; uniform vec4 uWRect;')
      .replace('#include <map_fragment>', `#include <map_fragment>
        float wd = texture2D(uWDepth, (vWorldXZ - uWRect.xy) / uWRect.zw).r * 0.5 - 0.1;
        float deep = smoothstep(0.0, 0.22, wd);
        // murky, silty water: brown-green over the shallows, dark where it is deeper
        diffuseColor.rgb = mix(vec3(0.16, 0.15, 0.1), vec3(0.035, 0.05, 0.045), deep);
        diffuseColor.a = smoothstep(-0.01, 0.05, wd) * mix(0.55, 0.92, deep);`));
    const wsh = wmat.onBeforeCompile;
    wmat.onBeforeCompile = (sh, r) => { wsh(sh, r); sh.uniforms.uWDepth = { value: depTex }; sh.uniforms.uWRect = { value: new THREE.Vector4(-BORDER, -BORDER, dw / DR, dh / DR) }; };
    const water = new THREE.Mesh(new THREE.PlaneGeometry(terrain.W, terrain.H).rotateX(-Math.PI / 2), wmat);
    water.position.set(terrain.W / 2 - BORDER, WL, terrain.H / 2 - BORDER);
    water.receiveShadow = true;
    scene.add(water);
    this.water = water;
    }
    // the city: ruined blocks on the map and past its edge
    this.cityMat = cityMaterial(env.walls || flatWalls());
    this.cityMeshes = buildCity(scene, [...map.structures, ...terrain.outer], (x, z) => terrain.heightAt(x, z), this.cityMat);
    // virit in relief on the green zones: raised veins and crystal clusters
    this.virit = buildVirit(world, terrain, this.quality);
    scene.add(this.virit.group);
    // fog of war, Weave and decal textures
    const n = map.w * map.h;
    this.fowData = new Uint8Array(n).fill(world.viewer < 0 ? 255 : 20);
    U.uFow.value = this.mkData(this.fowData, map.w, map.h);
    this.webData = new Uint8Array(n);
    U.uWeb.value = this.mkData(this.webData, map.w, map.h);
    this.decal = document.createElement('canvas');
    this.decal.width = map.w * 8; this.decal.height = map.h * 8;
    this.dctx = this.decal.getContext('2d');
    this.dctx.fillStyle = '#fff';
    this.dctx.fillRect(0, 0, this.decal.width, this.decal.height);
    U.uDecal.value = new THREE.CanvasTexture(this.decal);
    U.uDecal.value.colorSpace = THREE.NoColorSpace;
    this.decalDirty = 0;
    this.fowVer = -1; this.webVer = -1; this.webT = 0;
    this.fowCur = null; this.fowTarget = null; this.fowDirty = false;
    // decor
    this.decorBatches = [];
    const items = terrain.scatter(world, world.players.map((p) => p.start).filter(Boolean));
    for (const [k, list] of Object.entries(items)) {
      if (!list.length) continue;
      const files = (PROPS[k] || []).filter((f) => propModel(f));
      if (files.length) {
        // photo-scanned props: spread the spots over the variants of this kind
        // split into map chunks so instanced batches can be frustum culled
        files.forEach((f, fi) => {
          const chunks = new Map();
          list.forEach((it, i) => {
            if (i % files.length !== fi) return;
            const key = Math.floor(it[0] / DECOR_CHUNK) + ',' + Math.floor(it[2] / DECOR_CHUNK);
            if (!chunks.has(key)) chunks.set(key, []);
            chunks.get(key).push(it);
          });
          const parts = propModel(f).parts.map((part) => ({ geo: part.geo, mat: teamMaterial(part.mat, 0, { tint: '#ffffff', tintAmt: 0 }) }));
          for (const mine of chunks.values()) {
            for (const part of parts) {
              const b = new Batch(scene, part.geo, part.mat, k !== 'bush', mine.length);
              for (const [x, y, z, a, sc] of mine) {
                tmpM.compose(tmpV.set(x, y, z), tmpQ.setFromAxisAngle(UP, a), tmpS.set(sc, sc, sc));
                b.push(tmpM);
              }
              b.end();
              b.mesh.instanceMatrix.setUsage(THREE.StaticDrawUsage);
              b.mesh.computeBoundingSphere();
              b.mesh.frustumCulled = true;
              this.decorBatches.push(b);
            }
          }
        });
        continue;
      }
      const b = new Batch(scene, this.decor[k], this.mats.body, k !== 'bush', list.length);
      for (const [x, y, z, a, s] of list) {
        tmpM.compose(tmpV.set(x, y, z), tmpQ.setFromAxisAngle(UP, a), tmpS.set(s, s, s));
        b.push(tmpM);
      }
      b.end();
      b.mesh.instanceMatrix.setUsage(THREE.StaticDrawUsage);
      this.decorBatches.push(b);
    }
    // dynamic batches
    this.unitBatches = new Map();
    this.actors = new Map();
    this.dying = [];
    this.corpseActor = new WeakMap();
    this.lastShot = new Map();
    if (photo && !this.concreteTex && env.concrete) {
      this.concreteTex = env.concrete.col;
      this.concreteNrm = env.concrete.nrm;
    }
    // concrete foundation: worn slabs with joints every tile, stains and darker edges
    this.padMat = this.concreteTex ? withFow(new THREE.MeshStandardMaterial({ map: this.concreteTex, normalMap: this.concreteNrm, roughness: 0.85, color: '#e8e4dc' }), 'concretePad', (fs) => fs
      .replace('#include <map_fragment>', `#include <map_fragment>
        {
          vec2 q = vWorldXZ + 0.5;
          vec2 j = abs(fract(q) - 0.5);
          float joint = smoothstep(0.475, 0.492, max(j.x, j.y));
          float st = texture2D(uDetail, vWorldXZ * 0.13).r;
          float st2 = texture2D(uDetail, vWorldXZ * 0.61 + 0.3).r;
          float slab = fract(sin(dot(floor(q), vec2(12.9898, 78.233))) * 43758.5453);
          diffuseColor.rgb *= (0.78 + 0.3 * st) * (0.9 + 0.12 * slab) * (0.9 + 0.15 * st2);
          diffuseColor.rgb *= mix(1.0, 0.7, joint);
          diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.82, 0.76, 0.66), smoothstep(0.55, 0.85, st) * 0.6);
        }`)) : null;
    if (photo && !this.fleshTex && env.mud) {
      this.fleshTex = env.mud.col;
      this.fleshNrm = env.mud.nrm;
    }
    this.fleshMat = this.fleshTex ? withFow(new THREE.MeshStandardMaterial({ map: this.fleshTex, normalMap: this.fleshNrm, normalScale: new THREE.Vector2(1.6, 1.6), roughness: 0.32, metalness: 0, color: '#8a4f63' }), 'fow') : null;
    this.corpseBatches = {
      human: new Batch(scene, this.corpseGeo.human, this.mats.body, false, 32),
      infected: new Batch(scene, this.corpseGeo.infected, this.mats.body, false, 32),
    };
    this.wreckBatch = new Batch(scene, this.wreckGeo, this.mats.body, true, 16);
    this.wrecks = [];
    this.ringBatch = new Batch(scene, this.ringGeo, this.mats.ring, false, 64);
    this.ringBatch.mesh.renderOrder = 10;
    this.rangeBatch = new Batch(scene, this.thinRingGeo, this.mats.ring, false, 16);
    this.rangeBatch.mesh.renderOrder = 10;
    this.pingBatch = new Batch(scene, this.ringGeo, this.mats.ping, false, 16);
    this.pingBatch.mesh.renderOrder = 11;
    this.pings = [];
    this.buildings = new Map();
    // effects
    this.fxAdd = new Particles(1400, true, 1.4);
    this.fxSmoke = new Particles(600, false, 1.2, 'smoke', 2);
    this.fxFire = new Particles(500, true, 1.0, 'fire', 8);
    this.fxFlash = new Particles(160, true, 1.0, 'flash', 2);
    this.fxProj = new Particles(400, true, 1.0);
    this.tracers = new Tracers(320);
    this.fxSmoke.setMap(env.fx?.smoke); this.fxFire.setMap(env.fx?.fire); this.fxFlash.setMap(env.fx?.flash);
    this.projPrev = new WeakMap();
    scene.add(this.fxSmoke.points, this.fxFire.points, this.fxAdd.points, this.fxFlash.points, this.fxProj.points, this.tracers.lines);
    this.smokers = [];
    this.timers = [];
    this.lastPos = new Map();
    this.tilt = new Map();
    // ghost
    this.ghostObj = null;
    this.ghostKind = null;
    // rally flag
    this.rallyFlag = this.makeFlag();
    scene.add(this.rallyFlag);
    // post-processing
    this.composer = null;
    if (hi) {
      const comp = new EffectComposer(this.gl);
      comp.addPass(new RenderPass(scene, this.camera));
      const bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.45, 0.45, 0.88);
      comp.addPass(bloom);
      comp.addPass(new OutputPass());
      this.composer = comp;
      this.bloom = bloom;
    }
    this.minimapBase();
    this.resize(this.w, this.h);
    this.updateCamera();
  }

  mkData(arr, w, h) {
    const t = new THREE.DataTexture(arr, w, h, THREE.RedFormat, THREE.UnsignedByteType);
    t.magFilter = THREE.LinearFilter;
    t.minFilter = THREE.LinearFilter;
    t.needsUpdate = true;
    return t;
  }

  dispose() {
    if (!this.scene) return;
    this.actors?.clear();
    this.dying = [];
    this.scene.traverse((o) => {
      if (o.geometry && !o.geometry.userData.shared) o.geometry.dispose?.();
    });
    if (this.terrain) this.terrain.texture.dispose();
    this.waterDepth?.dispose();
    U.uFow.value?.dispose(); U.uWeb.value?.dispose(); U.uDecal.value?.dispose();
    U.uField.value?.dispose(); U.uMark.value?.dispose(); this.terrain?.splat?.dispose();
    this.composer?.dispose?.();
    this.scene = null;
  }

  makeFlag() {
    const g = new THREE.Group();
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.9, 6), new THREE.MeshBasicMaterial({ color: '#dddddd' }));
    pole.position.y = 0.45;
    const flag = new THREE.Mesh(new THREE.PlaneGeometry(0.42, 0.26), new THREE.MeshBasicMaterial({ color: '#ffffff', side: THREE.DoubleSide, toneMapped: false }));
    flag.position.set(0.21, 0.76, 0);
    g.add(pole, flag);
    g.userData.flag = flag;
    g.visible = false;
    return g;
  }

  // ---------------- camera ----------------
  updateCamera() {
    const t = this.target;
    const sx = (Math.random() - 0.5) * this.shake * 0.04, sz = (Math.random() - 0.5) * this.shake * 0.04;
    // look at the ground under the view centre, averaged so terraces and craters don't jolt it
    let gy = 0;
    if (this.terrain) {
      for (const [dx, dz] of [[0, 0], [-3, 0], [3, 0], [0, -3], [0, 3]]) gy += this.terrain.heightAt(t.x + dx, t.z + dz);
      gy /= 5;
    }
    this.camY = gy;
    this.camera.position.set(t.x + sx, gy + this.dist * Math.sin(this.pitch), t.z + this.dist * Math.cos(this.pitch) + sz);
    this.camera.lookAt(t.x + sx, gy, t.z + sz);
    this.camera.updateMatrixWorld();
  }
  ground(sx, sy, out = new THREE.Vector3()) {
    const ndc = new THREE.Vector2((sx / this.w) * 2 - 1, -(sy / this.h) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.camera);
    const ray = this.raycaster.ray, tr = this.terrain;
    if (!tr || ray.direction.y > -1e-4) {
      const hit = ray.intersectPlane(this.groundPlane, out);
      return hit || out.set(this.target.x, 0, this.target.z);
    }
    // march along the ray through the band of heights, then refine the crossing
    const o = ray.origin, d = ray.direction;
    const f = (t) => o.y + d.y * t - tr.heightAt(o.x + d.x * t, o.z + d.z * t);
    let a = Math.max(0, (tr.maxH + 0.1 - o.y) / d.y);
    const end = (tr.minH - 0.1 - o.y) / d.y;
    for (let t = a + 0.15; t <= end + 0.15; t += 0.15) {
      const ft = f(t);
      if (ft <= 0) {
        let lo = a, hi = t;
        for (let i = 0; i < 10; i++) { const m = (lo + hi) / 2; if (f(m) > 0) lo = m; else hi = m; }
        return ray.at(hi, out);
      }
      a = t;
    }
    return ray.at(end, out);
  }
  screenToWorld(sx, sy) {
    const p = this.ground(sx, sy);
    return { x: p.x * TILE, y: p.z * TILE };
  }
  worldToScreen(x, y, lift = 0) {
    const X = x / TILE, Z = y / TILE;
    tmpV.set(X, this.terrain ? this.terrain.heightAt(X, Z) + lift : lift, Z).project(this.camera);
    return { x: (tmpV.x + 1) / 2 * this.w, y: (1 - tmpV.y) / 2 * this.h, z: tmpV.z };
  }
  // world px per screen px around the view centre (for pick tolerance and sound)
  pxScale() {
    const a = this.ground(this.w / 2, this.h / 2, new THREE.Vector3()), b = this.ground(this.w / 2 + 100, this.h / 2, new THREE.Vector3());
    return (a.distanceTo(b) * TILE) / 100;
  }
  viewCenter() { return { x: this.target.x * TILE, y: this.target.z * TILE }; }
  clampCam() {
    if (!this.world) return;
    const m = this.world.map;
    this.target.x = Math.max(0, Math.min(m.w, this.target.x));
    this.target.z = Math.max(1, Math.min(m.h + 1, this.target.z));
    this.dist = Math.max(8, Math.min(42, this.dist));
    this.updateCamera();
  }
  centerOn(x, y) {
    this.target.set(x / TILE, 0, y / TILE);
    this.clampCam();
  }
  pan(dx, dy) {
    const a = this.ground(this.w / 2, this.h / 2, new THREE.Vector3());
    const b = this.ground(this.w / 2 - dx, this.h / 2 - dy, new THREE.Vector3());
    this.target.x += b.x - a.x;
    this.target.z += b.z - a.z;
    this.clampCam();
  }
  zoomAt(sx, sy, factor) {
    const before = this.ground(sx, sy, new THREE.Vector3());
    this.dist = Math.max(8, Math.min(42, this.dist / factor));
    this.updateCamera();
    const after = this.ground(sx, sy, new THREE.Vector3());
    this.target.x += before.x - after.x;
    this.target.z += before.z - after.z;
    this.clampCam();
  }
  setZoom(d) { this.dist = d; this.clampCam(); }

  // screen-space picking against what is actually drawn (tall buildings, raised units)
  pickAt(sx, sy, slopPx = 12) {
    const w = this.world;
    let best = null, bd = Infinity;
    for (const u of w.units) {
      if (u.dead || !w.isVisible(u)) continue;
      const s = this.worldToScreen(u.x, u.y, 0.25 + (u.def.air || 0));
      const r = this.radiusPx(u.x, u.y, u.radius / TILE + 0.1) + slopPx;
      const d = Math.hypot(s.x - sx, s.y - sy);
      if (d < r && d < bd) { bd = d; best = u; }
    }
    if (best) return best;
    const ray = this.rayAt(sx, sy);
    let bt = Infinity;
    for (const b of w.buildings) {
      if (b.dead || (w.viewer >= 0 && b.owner !== w.viewer && !b.seen)) continue;
      const h = (getModel(b.kind, w.players[b.owner].colorIdx).height || 1) * (b.built ? 1 : 0.6);
      const X = b.tx, Z = b.ty, y0 = this.terrain.heightAt(b.x / TILE, b.y / TILE);
      const box = new THREE.Box3(new THREE.Vector3(X + 0.1, y0 - 0.2, Z + 0.1), new THREE.Vector3(X + b.size - 0.1, y0 + h, Z + b.size - 0.1));
      const hit = ray.intersectBox(box, tmpV);
      if (hit) { const d = hit.distanceTo(ray.origin); if (d < bt) { bt = d; best = b; } }
    }
    if (best) return best;
    for (const c of w.corpses) {
      if (c.dead || !w.isVisible(c)) continue;
      const s = this.worldToScreen(c.x, c.y, 0.05);
      const d = Math.hypot(s.x - sx, s.y - sy);
      if (d < this.radiusPx(c.x, c.y, 0.35) + slopPx && d < bd) { bd = d; best = c; }
    }
    if (best) return best;
    // a green zone under the cursor
    const g = this.ground(sx, sy, tmpV);
    if (g) {
      const tx = Math.floor(g.x), ty = Math.floor(g.z);
      if (w.map.inside(tx, ty) && (w.viewer < 0 || w.explored[ty * w.map.w + tx])) return w.pickField(tx * TILE + TILE / 2, ty * TILE + TILE / 2);
    }
    return null;
  }
  rayAt(sx, sy) {
    this.raycaster.setFromCamera(new THREE.Vector2((sx / this.w) * 2 - 1, -(sy / this.h) * 2 + 1), this.camera);
    return this.raycaster.ray;
  }
  radiusPx(x, y, rTiles) {
    const a = this.worldToScreen(x, y), b = this.worldToScreen(x + rTiles * TILE, y);
    return Math.hypot(a.x - b.x, a.y - b.y);
  }

  // ---------------- textures that follow the simulation ----------------
  updateFields(force = false) {
    const w = this.world, map = w.map, d = this.fieldData;
    for (let i = 0; i < map.w * map.h; i++) {
      const on = map.fieldId[i] >= 0;
      d[i * 4] = on ? 255 : 0;
      d[i * 4 + 1] = on && w.fieldMax[i] > 0 ? Math.round(255 * Math.min(1, w.fieldAmt[i] / w.fieldMax[i])) : 0;
      d[i * 4 + 3] = 255;
    }
    U.uField.value.needsUpdate = true;
    this.fieldVer = w.fieldVersion;
  }

  updateLayers(dt) {
    const w = this.world, map = w.map, n = map.w * map.h;
    this.fieldT -= dt;
    if (w.fieldVersion !== this.fieldVer && this.fieldT <= 0) { this.fieldT = 0.5; this.updateFields(); }
    this.webT -= dt;
    if (w.webVersion !== this.webVer && this.webT <= 0) {
      this.webVer = w.webVersion; this.webT = 0.25;
      for (let i = 0; i < n; i++) this.webData[i] = Math.min(255, w.web[i] * 300);
      U.uWeb.value.needsUpdate = true;
    }
    if (w.viewer >= 0) {
      if (w.fogVersion !== this.fowVer) {
        this.fowVer = w.fogVersion;
        const raw = this.fowRaw || (this.fowRaw = new Float32Array(n));
        const tmp = this.fowTmp || (this.fowTmp = new Float32Array(n));
        for (let i = 0; i < n; i++) raw[i] = w.visible[i] ? 255 : w.explored[i] ? 105 : 16;
        const W = map.w, H = map.h;
        for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = y * W + x; tmp[i] = (raw[i - (x > 0)] + raw[i] + raw[i + (x < W - 1)]) / 3; }
        for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = y * W + x; raw[i] = (tmp[i - (y > 0) * W] + tmp[i] + tmp[i + (y < H - 1) * W]) / 3; }
        if (!this.fowCur) this.fowCur = Float32Array.from(raw);
        this.fowTarget = raw;
        this.fowDirty = true;
      }
      if (this.fowDirty) {
        const cur = this.fowCur, tgt = this.fowTarget, k = Math.min(1, dt * 6);
        let moving = false;
        for (let i = 0; i < n; i++) {
          let c = cur[i];
          const g = tgt[i];
          if (c !== g) { c += (g - c) * k; if (Math.abs(g - c) < 1.5) c = g; else moving = true; cur[i] = c; }
          this.fowData[i] = c;
        }
        U.uFow.value.needsUpdate = true;
        this.fowDirty = moving;
      }
    }
    if (this.decalDirty > 0) {
      this.decalDirty -= dt;
      if (this.decalDirty <= 0) U.uDecal.value.needsUpdate = true;
    }
  }

  decalAt(x, y, r, color, alpha) {
    const ctx = this.dctx, k = 8 / TILE;
    const g = ctx.createRadialGradient(x * k, y * k, 0, x * k, y * k, r * k);
    g.addColorStop(0, `rgba(${color},${alpha})`);
    g.addColorStop(1, `rgba(${color},0)`);
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(x * k, y * k, r * k, 0, TAU); ctx.fill();
    if (this.decalDirty <= 0) this.decalDirty = 0.15;
  }

  // ---------------- effects ----------------
  vis(x, y) { const w = this.world; return w.viewer < 0 || w.visible[w.tileIdx(x, y)]; }
  hAt(x, y) { return this.terrain.heightAt(x / TILE, y / TILE); }

  explosion(x, y, r, big = false, lift = 0) {
    const X = x / TILE, Z = y / TILE, Y = this.hAt(x, y) + 0.15 + lift;
    const R = r / TILE;
    const A = this.fxAdd, S = this.fxSmoke;
    A.spawn(X, Y + 0.3, Z, 0, 0, 0, 0.1, R * 1.8, 0, 1.2, 0.8, 0.45, 0.6, 0, 0);
    this.fxFlash.spawn(X, Y + 0.3, Z, 0, 0, 0, 0.07, R * 2.0, R * 3, 1, 1, 1, 0.8, 0, 0);
    // rolling fireballs from the flipbook, the biggest in the middle
    const F = this.fxFire, nF = big ? 7 : 4;
    F.spawn(X, Y + 0.25, Z, 0, 0.6, 0, big ? 1.05 : 0.8, R * (big ? 2.1 : 1.7), R * 0.7, 1, 1, 1, 0.85, 2, -0.3);
    for (let i = 1; i < nF; i++) {
      const a = Math.random() * TAU, s = R * (2 + Math.random() * 3);
      F.spawn(X + Math.cos(a) * R * 0.4, Y + 0.2 + Math.random() * R * 0.5, Z + Math.sin(a) * R * 0.4, Math.cos(a) * s, 0.8 + Math.random() * 1.6, Math.sin(a) * s,
        0.55 + Math.random() * 0.45, R * (0.9 + Math.random() * 0.7), R * 0.8, 1, 1, 1, 0.8, 3.2, -0.4);
    }
    for (let i = 0; i < (big ? 10 : 4); i++) {
      const a = Math.random() * TAU, s = 6 + Math.random() * 6;
      A.spawn(X, Y + 0.2, Z, Math.cos(a) * s, 3 + Math.random() * 5, Math.sin(a) * s, 0.5 + Math.random() * 0.4, 0.12, 0, 1.6, 1.2, 0.6, 1, 1.2, 14);
    }
    // a short dust-and-smoke puff: it must not hide the fight
    for (let i = 0; i < (big ? 6 : 3); i++) {
      const a = Math.random() * TAU, s = R * (0.6 + Math.random() * 1.2);
      const g = 0.2 + Math.random() * 0.1;
      S.spawn(X + Math.cos(a) * R * 0.3, Y + 0.25, Z + Math.sin(a) * R * 0.3, Math.cos(a) * s, 0.6 + Math.random() * 0.8, Math.sin(a) * s, 0.8 + Math.random() * 0.7, R * 1.0, R * 0.9, g, g * 0.96, g * 0.92, 0.45, 1.6, -0.2);
    }
    if (!lift) this.decalAt(x, y, r * 1.1, '28,22,18', 0.55);
    const c = this.viewCenter();
    const d = Math.hypot(x - c.x, y - c.y) / TILE;
    if (d < 18) this.shake = Math.min(12, this.shake + (big ? 7 : 2.5) * (1 - d / 18));
  }

  onEvent(e) {
    const w = this.world;
    const A = this.fxAdd, S = this.fxSmoke;
    switch (e.type) {
      case 'shot': {
        if (e.id != null) this.lastShot.set(e.id, this.time);
        if (!this.vis(e.x, e.y) && !this.vis(e.tx, e.ty)) return;
        const wd = WEAPONS[e.w];
        // aircraft fire from their own altitude, and shots at aircraft go up to them
        const hgt = e.h ? e.h - 0.08 : e.w === 'howitzer' ? 1.0 : e.w === 'bunker' ? 0.78 : e.w === 'cannon' ? 0.5 : wd.kind === 'glob' ? 0.55 : 0.36;
        const X = e.x / TILE + Math.cos(e.a) * 0.32, Z = e.y / TILE + Math.sin(e.a) * 0.32;
        const Y = this.hAt(e.x, e.y) + hgt;
        const lift = e.th ? e.th + 0.05 : 0.3;
        if (wd.kind === 'hitscan') {
          const tY = this.hAt(e.tx, e.ty) + lift;
          const c = rgb(wd.tracer || '#ffe08a');
          this.tracers.add(X, Y, Z, e.tx / TILE + (Math.random() - 0.5) * 0.15, tY, e.ty / TILE + (Math.random() - 0.5) * 0.15, c, 0.08, e.w === 'mg' || e.w === 'bunker' ? 0.034 : 0.026);
          A.spawn(X, Y, Z, 0, 0, 0, 0.05, e.w === 'pistol' ? 0.14 : 0.2, 0, 1.4, 1.05, 0.55, 0.9, 0, 0);
          this.fxFlash.spawn(X, Y, Z, 0, 0, 0, 0.06, e.w === 'pistol' ? 0.22 : e.w === 'rifle' ? 0.3 : 0.4, 0, 1, 1, 1, 1, 0, 0);
        } else if (wd.kind === 'flame') {
          // a tongue of real flame from the fireball flipbook, with a hot glow at the nozzle
          for (let i = 0; i < 5; i++) {
            const a = e.a + (Math.random() - 0.5) * 0.45, s = 4 + Math.random() * 2.5;
            this.fxFire.spawn(X, Y, Z, Math.cos(a) * s, 0.4 + Math.random() * 0.6, Math.sin(a) * s, 0.42 + Math.random() * 0.12, 0.16, 1.3, 1, 1, 1, 0.9, 2.6, -0.5);
          }
          A.spawn(X, Y, Z, Math.cos(e.a) * 2, 0.2, Math.sin(e.a) * 2, 0.12, 0.25, 0.5, 1.4, 0.7, 0.2, 0.8, 3, 0);
          if (Math.random() < 0.3) S.spawn(X + Math.cos(e.a) * 1.5, Y + 0.2, Z + Math.sin(e.a) * 1.5, 0, 0.8, 0, 1.2, 0.4, 0.8, 0.12, 0.1, 0.09, 0.5, 1, -0.2);
        } else if (wd.kind === 'melee') {
          const tX = e.tx / TILE, tZ = e.ty / TILE, tY = this.hAt(e.tx, e.ty) + lift;
          for (let i = 0; i < 4; i++) S.spawn(tX, tY, tZ, (Math.random() - 0.5) * 2, 1 + Math.random(), (Math.random() - 0.5) * 2, 0.4, 0.09, 0, 0.35, 0.08, 0.3, 1, 1, 9);
        } else if (wd.kind === 'shell' || wd.kind === 'arc') {
          A.spawn(X, Y, Z, 0, 0, 0, 0.08, wd.kind === 'arc' ? 0.8 : 0.55, 0, 1.5, 1.0, 0.45, 1, 0, 0);
          this.fxFlash.spawn(X, Y, Z, Math.cos(e.a) * 2, 0, Math.sin(e.a) * 2, 0.1, wd.kind === 'arc' ? 1.3 : 0.9, 2, 1, 1, 1, 1, 6, 0);
          this.fxFire.spawn(X + Math.cos(e.a) * 0.15, Y, Z + Math.sin(e.a) * 0.15, Math.cos(e.a) * 3, 0.3, Math.sin(e.a) * 3, 0.3, wd.kind === 'arc' ? 0.6 : 0.4, 0.6, 1, 1, 1, 1, 7, -0.2);
          for (let i = 0; i < 2; i++) S.spawn(X, Y, Z, Math.cos(e.a) * 1.5 + (Math.random() - 0.5), 0.5, Math.sin(e.a) * 1.5 + (Math.random() - 0.5), 0.8, 0.3, 0.5, 0.5, 0.48, 0.44, 0.45, 1.5, -0.2);
        } else if (wd.kind === 'missile') {
          this.fxFlash.spawn(X, Y, Z, 0, 0, 0, 0.08, 0.55, 1.5, 1, 1, 1, 1, 0, 0);
          for (let i = 0; i < 3; i++) S.spawn(X, Y, Z, -Math.cos(e.a) * 1.5 + (Math.random() - 0.5), 0.3, -Math.sin(e.a) * 1.5 + (Math.random() - 0.5), 0.9, 0.3, 0.7, 0.55, 0.53, 0.5, 0.5, 1.5, -0.1);
        }
        break;
      }
      case 'impact': {
        if (!this.vis(e.x, e.y)) return;
        if (e.kind === 'glob') {
          const green = e.w === 'acid' || e.w === 'sting', c = green ? [0.6, 1.4, 0.3] : [1.1, 0.5, 1.6];
          const X = e.x / TILE, Z = e.y / TILE, Y = this.hAt(e.x, e.y) + 0.15 + (e.h || 0);
          for (let i = 0; i < 12; i++) { const a = Math.random() * TAU, s = 1 + Math.random() * 2.5; A.spawn(X, Y, Z, Math.cos(a) * s, 1 + Math.random() * 2, Math.sin(a) * s, 0.5, 0.14, 0.2, c[0], c[1], c[2], 1, 1.5, 9); }
          S.spawn(X, Y, Z, 0, 0.4, 0, 1.2, 0.6, 0.8, c[0] * 0.25, c[1] * 0.25, c[2] * 0.25, 0.5, 1, 0);
          this.fxFire.spawn(X, Y + 0.1, Z, 0, 0.5, 0, 0.5, Math.max(0.35, e.r / TILE * 1.6), 0.4, c[0] * 0.55, c[1] * 0.55, c[2] * 0.55, 0.8, 2, 0);
          if (!e.h) this.decalAt(e.x, e.y, e.r * 0.9, green ? '70,110,30' : '80,30,100', 0.45);
        } else this.explosion(e.x, e.y, Math.max(e.h ? 6 : 10, e.r), e.w === 'howitzer', e.h || 0);
        break;
      }
      case 'death': {
        if (!this.vis(e.x, e.y)) return;
        const X = e.x / TILE, Z = e.y / TILE, Y = this.hAt(e.x, e.y) + 0.2;
        if (e.air) {
          // shot down: a burst up in the air, then the crash where it falls (see the dying actors)
          if (e.vehicle) {
            this.explosion(e.x, e.y, e.r, false, e.air);
            this.timers.push({ t: 0.85, fn: () => {
              this.explosion(e.x, e.y, e.r * 1.4, true);
              this.wrecks.push({ X, Z, a: e.a || 0, t: 40, s: Math.max(0.8, e.r / TILE / 0.5) });
              this.smokers.push({ x: e.x, y: e.y, t: 5, rate: 0.2, acc: 0, fire: true, spread: 0.3 });
            } });
          } else {
            for (let i = 0; i < 10; i++) { const a = Math.random() * TAU, s = 1 + Math.random() * 2; S.spawn(X, Y + e.air, Z, Math.cos(a) * s, Math.random(), Math.sin(a) * s, 0.6, 0.1, 0.05, 0.45, 0.12, 0.4, 1, 1.5, 9); }
            this.timers.push({ t: 0.8, fn: () => this.decalAt(e.x, e.y, 10, '70,20,80', 0.5) });
          }
        } else if (e.vehicle) {
          this.explosion(e.x, e.y, e.r * 1.3, true);
          this.wrecks.push({ X, Z, a: e.a || 0, t: 40, s: Math.max(0.8, e.r / TILE / 0.5) });
          this.smokers.push({ x: e.x, y: e.y, t: 4, rate: 0.22, acc: 0, fire: true, spread: 0.3 });
          this.decalAt(e.x, e.y, e.r * 1.4, '20,18,16', 0.7);
        } else if (UNITS[e.kind].faction === 'infected') {
          for (let i = 0; i < 12; i++) { const a = Math.random() * TAU, s = 1 + Math.random() * 2; S.spawn(X, Y, Z, Math.cos(a) * s, 1 + Math.random() * 2, Math.sin(a) * s, 0.7, 0.12, 0.05, 0.45, 0.12, 0.4, 1, 1.5, 9); }
          this.decalAt(e.x, e.y, 12, '70,20,80', 0.5);
        } else {
          for (let i = 0; i < 5; i++) S.spawn(X, Y, Z, (Math.random() - 0.5), 0.6, (Math.random() - 0.5), 0.9, 0.25, 0.4, 0.35, 0.33, 0.3, 0.6, 1.5, 0);
          this.decalAt(e.x, e.y, 9, '70,25,20', 0.35);
        }
        break;
      }
      case 'destroyed': {
        const s = e.size * TILE;
        for (let i = 0; i < 4; i++) {
          this.timers.push({ t: i * 0.15, fn: () => this.explosion(e.x + (Math.random() - 0.5) * s * 0.7, e.y + (Math.random() - 0.5) * s * 0.7, 20 + Math.random() * 14, true) });
        }
        this.smokers.push({ x: e.x, y: e.y, t: 6, rate: 0.14, acc: 0, fire: true, spread: e.size * 0.4 });
        for (let i = 0; i < 12; i++) this.decalAt(e.x + (Math.random() - 0.5) * s, e.y + (Math.random() - 0.5) * s, 10 + Math.random() * 14, '24,20,18', 0.6);
        break;
      }
      case 'burn':
        if (this.vis(e.x, e.y)) {
          const X = e.x / TILE, Z = e.y / TILE, Y = this.hAt(e.x, e.y) + 0.1;
          for (let i = 0; i < 8; i++) A.spawn(X + (Math.random() - 0.5) * 0.3, Y, Z + (Math.random() - 0.5) * 0.3, 0, 0.8 + Math.random(), 0, 0.7, 0.22, 0.4, 1.4, 0.6, 0.15, 1, 1, -0.5);
        }
        break;
      case 'rise':
        if (this.vis(e.x, e.y)) {
          const X = e.x / TILE, Z = e.y / TILE, Y = this.hAt(e.x, e.y) + 0.1;
          for (let i = 0; i < 16; i++) { const a = Math.random() * TAU; A.spawn(X + Math.cos(a) * 0.3, Y, Z + Math.sin(a) * 0.3, Math.cos(a) * 0.3, 1 + Math.random() * 1.5, Math.sin(a) * 0.3, 0.9, 0.16, 0.1, 1.0, 0.45, 1.6, 1, 1, 0); }
        }
        break;
      case 'burst':
        if (this.vis(e.x, e.y)) {
          const X = e.x / TILE, Z = e.y / TILE, Y = this.hAt(e.x, e.y) + 0.3;
          A.spawn(X, Y, Z, 0, 0, 0, 0.2, 4.5, 0, 1.2, 0.6, 1.8, 1, 0, 0);
          for (let i = 0; i < 30; i++) { const a = Math.random() * TAU, s = 3 + Math.random() * 5; A.spawn(X, Y, Z, Math.cos(a) * s, 1 + Math.random() * 3, Math.sin(a) * s, 0.7, 0.16, 0, 0.7, 1.4, 0.35, 1, 2, 8); }
          for (let i = 0; i < 16; i++) { const a = Math.random() * TAU, s = 1 + Math.random() * 2; S.spawn(X, Y, Z, Math.cos(a) * s, 0.6, Math.sin(a) * s, 1.8, 0.6, 1.2, 0.3, 0.14, 0.35, 0.7, 1.2, -0.1); }
          this.decalAt(e.x, e.y, 42, '60,85,25', 0.55);
        }
        break;
      case 'mine':
        // the harvester's cutters throw up dust and violet sparks of virit
        if (this.vis(e.x, e.y) && Math.random() < 0.7) {
          const X = e.x / TILE, Z = e.y / TILE, Y = this.hAt(e.x, e.y) + 0.12;
          for (let i = 0; i < 2; i++) A.spawn(X + (Math.random() - 0.5) * 0.6, Y + 0.1, Z + (Math.random() - 0.5) * 0.6, (Math.random() - 0.5) * 1.5, 0.8 + Math.random() * 1.5, (Math.random() - 0.5) * 1.5, 0.45, 0.06, 0, 0.8, 0.35, 1.2, 1, 1, 5);
          if (Math.random() < 0.5) S.spawn(X + (Math.random() - 0.5) * 0.7, Y, Z + (Math.random() - 0.5) * 0.7, (Math.random() - 0.5) * 0.4, 0.25, (Math.random() - 0.5) * 0.4, 1.4, 0.3, 0.5, 0.42, 0.4, 0.3, 0.35, 1.5, 0);
        }
        break;
      case 'leap':
        if (this.vis(e.x, e.y)) {
          const X = e.x / TILE, Z = e.y / TILE, Y = this.hAt(e.x, e.y) + 0.05;
          for (let i = 0; i < 5; i++) S.spawn(X, Y, Z, (Math.random() - 0.5) * 1.5, 0.3, (Math.random() - 0.5) * 1.5, 0.6, 0.25, 0.5, 0.42, 0.38, 0.3, 0.6, 2, 0);
        }
        break;
      case 'built':
        if (this.vis(e.x, e.y)) {
          const X = e.x / TILE, Z = e.y / TILE, Y = this.hAt(e.x, e.y) + 0.1;
          for (let i = 0; i < 16; i++) { const a = Math.random() * TAU, s = 1.5 + Math.random(); S.spawn(X + Math.cos(a), Y, Z + Math.sin(a), Math.cos(a) * s, 0.4, Math.sin(a) * s, 1.0, 0.4, 0.6, 0.45, 0.42, 0.38, 0.6, 2, 0); }
        }
        break;
      default:
    }
  }

  ping(x, y, color) { this.pings.push({ X: x / TILE, Z: y / TILE, color: new THREE.Color(color), t: 0 }); }

  stepFx(dt) {
    this.timers = this.timers.filter((tm) => { tm.t -= dt; if (tm.t <= 0) { tm.fn(); return false; } return true; });
    const A = this.fxAdd, S = this.fxSmoke;
    for (const s of this.smokers) {
      s.t -= dt; s.acc += dt;
      if (!this.vis(s.x, s.y)) continue;
      while (s.acc > s.rate) {
        s.acc -= s.rate;
        const X = s.x / TILE + (Math.random() - 0.5) * (s.spread || 0.2) * 2, Z = s.y / TILE + (Math.random() - 0.5) * (s.spread || 0.2) * 2;
        const Y = this.hAt(s.x, s.y) + 0.3;
        const g = 0.1 + Math.random() * 0.06;
        S.spawn(X, Y, Z, 0.3, 1 + Math.random() * 0.6, 0.1, 1.6 + Math.random() * 0.6, 0.3, 0.5, g, g, g * 0.95, 0.5 * Math.min(1, s.t / 2), 0.6, -0.15);
        if (s.fire && Math.random() < 0.6) this.fxFire.spawn(X, Y - 0.1, Z, 0, 0.7, 0, 0.55 + Math.random() * 0.3, 0.3 + Math.random() * 0.2, 0.25, 1, 1, 1, 0.9, 1, -0.4);
      }
    }
    this.smokers = this.smokers.filter((s) => s.t > 0);
    this.shake = Math.max(0, this.shake - dt * 25);
    // spore clouds
    for (const c of this.world.clouds) {
      if (!this.vis(c.x, c.y) || Math.random() > dt * 30) continue;
      const a = Math.random() * TAU, r = Math.sqrt(Math.random()) * c.r / TILE;
      const X = c.x / TILE + Math.cos(a) * r, Z = c.y / TILE + Math.sin(a) * r;
      S.spawn(X, this.hAt(c.x, c.y) + 0.2, Z, 0, 0.25, 0, 1.8, 0.7, 0.6, 0.35, 0.55, 0.15, 0.45, 1, -0.05);
    }
  }

  // ---------------- per-frame entity sync ----------------
  unitBatch(kind, colorIdx) {
    const key = kind + '|' + colorIdx;
    let b = this.unitBatches.get(key);
    if (!b) {
      const vm = UNITS[kind].vehicle ? vehicleModel(kind) : null;
      if (vm) {
        // scanned vehicle: one instanced batch per material, the turret rotates on its own
        const def = DEFS[kind];
        const mk = (p) => new Batch(this.scene, p.geo, teamMaterial(p.mat, colorIdx, def), true);
        b = { m: { height: vm.height, pivot: vm.pivot }, parts: vm.parts.map(mk), tparts: vm.turret ? vm.turret.map(mk) : [] };
      } else {
        const m = getModel(kind, colorIdx);
        b = { m, parts: [], tparts: [] };
        b.body = new Batch(this.scene, m.body, this.mats.body, true);
        if (m.glow) b.glow = new Batch(this.scene, m.glow, this.mats.glow, false);
        if (m.turret) b.turret = new Batch(this.scene, m.turret, this.mats.body, true);
        if (m.turretGlow) b.turretGlow = new Batch(this.scene, m.turretGlow, this.mats.glow, false);
      }
      this.unitBatches.set(key, b);
    }
    return b;
  }

  unitHeight(kind) {
    return actorHeight(kind) ?? vehicleModel(kind)?.height ?? getModel(kind, 0).height ?? 0.6;
  }

  // animated unit: pick the clip for what the unit is doing and cross-fade to it
  actorState(a, st, speed = 1) {
    if (!a.mixer) return;
    const act = a.actions[st] || (st === 'work' ? a.actions.attack : null) || (st === 'attack' ? a.actions.idle : null) || a.actions.idle || a.actions.walk;
    if (!act) return;
    act.timeScale = st === 'walk' ? speed : 1;
    if (a.cur === act) return;
    act.reset();
    if (!a.cur) act.time = Math.random() * act.getClip().duration;
    act.fadeIn(a.cur ? 0.22 : 0).play();
    if (a.cur) a.cur.fadeOut(0.22);
    a.cur = act;
  }

  syncUnits(dt) {
    const w = this.world, t = this.time;
    const all = (fn) => { for (const b of this.unitBatches.values()) { if (b.body) { fn(b.body); if (b.glow) fn(b.glow); if (b.turret) fn(b.turret); if (b.turretGlow) fn(b.turretGlow); } for (const x of b.parts) fn(x); for (const x of b.tparts) fn(x); } };
    all((x) => x.begin());
    const seen = new Set();
    for (const u of w.units) {
      if (u.dead) continue;
      const p = w.players[u.owner];
      const X = u.x / TILE, Z = u.y / TILE;
      let Y = this.terrain.heightAt(X, Z);
      const last = this.lastPos.get(u.id);
      // speed, not any shift: separation nudges must not switch soldiers into the walk cycle
      const moving = last && dt > 0 ? Math.hypot(u.x - last.x, u.y - last.y) / dt > TILE * 0.35 : false;
      this.lastPos.set(u.id, { x: u.x, y: u.y });
      seen.add(u.id);
      const def = u.def;
      const visible = w.isVisible(u);
      // animated models (infantry, creatures)
      if (isAnimated(u.kind) && hasModel(u.kind)) {
        let a = this.actors.get(u.id);
        if (!a) {
          a = makeActor(u.kind, p.colorIdx);
          if (a) { this.scene.add(a.obj); this.actors.set(u.id, a); }
        }
        if (a) {
          a.obj.visible = visible;
          a.x = u.x; a.y = u.y; a.angle = u.angle;
          if (!visible) continue;
          if (u.leapT > 0) Y += Math.sin((u.leapT / 0.45) * Math.PI) * 0.45;
          if (def.air) {
            // aircraft hover with a slow bob and dip the nose when they fly
            a.air = def.air; a.vehicle = !!def.vehicle;
            Y += def.air + Math.sin(t * 1.7 + u.anim) * 0.06;
            a.pitch = (a.pitch || 0) + ((moving ? -0.16 : 0) - (a.pitch || 0)) * Math.min(1, dt * 3);
          }
          a.obj.position.set(X, Y, Z);
          a.obj.rotation.set(0, -u.angle, a.pitch || 0, 'YXZ');
          const shot = this.lastShot.get(u.id);
          // keep the weapon up between shots while the unit still has someone to shoot at
          const fighting = (shot != null && t - shot < 1.1) || (u.target && !u.target.dead && shot != null && t - shot < 6);
          const st = u.working > 0 ? 'work' : moving ? 'walk' : fighting ? 'attack' : 'idle';
          this.actorState(a, st, Math.min(1.6, Math.max(0.6, def.speed / 2.4)));
          if (!a.mixer) {
            // models without clips breathe and lean instead
            const k = 1 + Math.sin(t * 3 + u.anim) * 0.03;
            a.obj.scale.set(k, 2 - k, k);
            if (moving) a.obj.position.y += Math.abs(Math.sin(t * 9 + u.anim)) * 0.04;
          }
          a.live = true;
          if (u.carry > 0 && Math.random() < dt * 3) this.fxAdd.spawn(X, Y + 0.45, Z, 0, 0.3, 0, 0.5, 0.1, 0, 1.0, 0.5, 1.6, 1, 1, 0);
          continue;
        }
      }
      if (!visible) continue;
      const B = this.unitBatch(u.kind, p.colorIdx);
      let lean = 0, scl = 1;
      if (!def.vehicle) {
        if (moving) { Y += Math.abs(Math.sin(t * 11 + u.anim)) * 0.035; lean = -0.12; }
        if (def.faction === 'infected') scl = 1 + Math.sin(t * 3 + u.anim) * 0.025;
        if (u.leapT > 0) Y += Math.sin((u.leapT / 0.45) * Math.PI) * 0.45;
        if (u.working > 0) lean = -0.25 + Math.sin(t * 14) * 0.1;
      } else if (moving) Y += Math.sin(t * 20 + u.anim) * 0.006;
      if (def.air) { Y += def.air + Math.sin(t * 1.7 + u.anim) * 0.06; lean = moving ? -0.16 : 0; }
      tmpE.set(0, -u.angle, lean, 'YXZ');
      tmpQ.setFromEuler(tmpE);
      if (def.vehicle && !def.air) {
        // vehicles settle onto the slope under them (eased, so they rock over crater rims)
        let nrm = this.tilt.get(u.id);
        if (!nrm) { nrm = this.terrain.normalAt(X, Z, new THREE.Vector3()); this.tilt.set(u.id, nrm); }
        this.terrain.normalAt(X, Z, tmpN);
        nrm.lerp(tmpN, Math.min(1, dt * 6)).normalize();
        tmpQ.premultiply(tmpQ2.setFromUnitVectors(UP, nrm));
      }
      tmpM.compose(tmpV.set(X, Y, Z), tmpQ, tmpS.set(scl, scl, scl));
      if (B.body) { B.body.push(tmpM); B.glow?.push(tmpM); }
      for (const x of B.parts) x.push(tmpM);
      if (B.turret || B.tparts.length) {
        const pv = B.m.pivot || [0, 0, 0];
        tmpM2.makeRotationY(-((u.turret ?? u.angle) - u.angle));
        tmpM2.setPosition(pv[0], pv[1], pv[2]);
        tmpM2.premultiply(tmpM);
        B.turret?.push(tmpM2);
        B.turretGlow?.push(tmpM2);
        for (const x of B.tparts) x.push(tmpM2);
      }
      if (u.carry > 0 && Math.random() < dt * 3) this.fxAdd.spawn(X, Y + 0.45, Z, 0, 0.3, 0, 0.5, 0.1, 0, 1.0, 0.5, 1.6, 1, 1, 0);
    }
    for (const id of this.lastPos.keys()) if (!seen.has(id)) this.lastPos.delete(id);
    for (const id of this.tilt.keys()) if (!seen.has(id)) this.tilt.delete(id);
    all((x) => x.end());
    // units that are gone: play the death, then lie as the corpse (see syncCorpses) or sink away
    for (const [id, a] of this.actors) {
      if (seen.has(id)) continue;
      this.actors.delete(id);
      if (!a.obj.visible) { this.scene.remove(a.obj); continue; }
      a.deadT = 0;
      if (a.actions.death) {
        const d = a.actions.death;
        d.reset().setLoop(THREE.LoopOnce, 1);
        d.clampWhenFinished = true;
        d.fadeIn(0.1).play();
        if (a.cur && a.cur !== d) a.cur.fadeOut(0.1);
        a.cur = d;
        a.fall = 0;
      } else {
        a.fall = 1;
        if (a.cur) a.cur.halt(0.4);
      }
      this.dying.push(a);
    }
    for (const a of this.dying) {
      a.deadT += dt;
      if (a.air) {
        // aircraft drop out of the sky, spinning; a gunship becomes the wreck when it hits the ground
        const k = Math.min(1, a.deadT / 0.85);
        a.obj.position.y = this.terrain.heightAt(a.x / TILE, a.y / TILE) + a.air * (1 - k * k);
        if (k < 1) a.obj.rotation.set(0, -a.angle - a.deadT * 5, -0.5 * k, 'YXZ');
        if (a.vehicle && k >= 1) { a.gone = true; this.scene.remove(a.obj); continue; }
      } else if (a.fall && a.deadT < 0.5) {
        const k = Math.min(1, a.deadT / 0.45);
        a.obj.rotation.set(0, -a.angle, -k * k * 1.45, 'YXZ');
        a.obj.position.y = this.terrain.heightAt(a.x / TILE, a.y / TILE) + k * 0.06;
      }
      const lie = a.air && a.deadT < 0.85 ? 0 : a.corpse && !a.corpse.dead ? Math.max(0, 4 - a.corpse.life) : (a.deadT > 4 ? a.deadT - 4 : 0);
      if (lie > 0) a.obj.position.y = this.terrain.heightAt(a.x / TILE, a.y / TILE) - lie * 0.12;
      if (a.corpse && a.corpse.dead) a.gone = true;
      if (!a.corpse && a.deadT > 6) a.gone = true;
      if (a.gone) this.scene.remove(a.obj);
    }
    this.dying = this.dying.filter((a) => !a.gone);
    // animation: only what is on screen
    const fr = this.frustum || (this.frustum = new THREE.Frustum());
    fr.setFromProjectionMatrix(tmpM.multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse));
    const sphere = this.cullSphere || (this.cullSphere = new THREE.Sphere(new THREE.Vector3(), 1.2));
    const tick = (a) => {
      if (!a.mixer || !a.obj.visible) return;
      sphere.center.copy(a.obj.position);
      if (fr.intersectsSphere(sphere)) a.mixer.update(dt);
    };
    for (const a of this.actors.values()) tick(a);
    for (const a of this.dying) tick(a);
  }

  syncBuildings(dt) {
    const w = this.world, t = this.time;
    const alive = new Set();
    for (const b of w.buildings) {
      if (b.dead) continue;
      if (w.viewer >= 0 && b.owner !== w.viewer && !b.seen) continue;
      alive.add(b.id);
      let o = this.buildings.get(b.id);
      if (!o) o = this.addBuilding(b);
      const g = o.group;
      const pr = b.built ? 1 : b.progress;
      if (o.infected) {
        const s = (0.35 + 0.65 * pr) * (1 + Math.sin(t * 1.6 + b.anim) * 0.015);
        g.scale.set(s, s, s);
      } else {
        g.scale.set(1, b.built ? 1 : 0.12 + 0.88 * pr, 1);
      }
      if (o.scaffold) o.scaffold.visible = !b.built;
      if (o.mixers && this.vis(b.x, b.y)) for (const m of o.mixers) m.update(dt);
      if (o.turret && b.weapon) o.turret.rotation.y = -b.turret;
      if (o.spin) o.spin.rotation.y += dt * (o.kind === 'purifier' ? 1.2 : 0.8);
      if (o.spinGlow) o.spinGlow.rotation.y = o.spin ? o.spin.rotation.y : o.spinGlow.rotation.y + dt;
      if (o.spinGlow && o.kind === 'purifier') o.spinGlow.position.y = o.spinBase + Math.sin(t * 2) * 0.25;
      // damage smoke and fire
      const f = b.hp / b.maxHp;
      if (b.built && f < 0.6 && this.vis(b.x, b.y) && Math.random() < dt * (f < 0.3 ? 5 : 2)) {
        const X = b.x / TILE + (Math.random() - 0.5) * b.size * 0.6, Z = b.y / TILE + (Math.random() - 0.5) * b.size * 0.6;
        const Y = o.y + (o.h || 1) * 0.7;
        const gcol = 0.12 + Math.random() * 0.05;
        this.fxSmoke.spawn(X, Y, Z, 0.3, 1 + Math.random() * 0.5, 0.1, 1.8, 0.3, 0.5, gcol, gcol, gcol, 0.5, 0.7, -0.1);
        if (f < 0.3) this.fxAdd.spawn(X, Y - 0.2, Z, 0, 0.7, 0, 0.5, 0.35, 0.2, 1.4, 0.5, 0.1, 1, 1, -0.3);
      }
      if (o.infected && b.built && this.vis(b.x, b.y) && Math.random() < dt * 1.5) {
        const a = Math.random() * TAU;
        this.fxAdd.spawn(b.x / TILE + Math.cos(a) * b.size * 0.3, o.y + 0.2, b.y / TILE + Math.sin(a) * b.size * 0.3, 0, 0.35, 0, 1.4, 0.09, 0.05, 0.9, 0.35, 1.5, 0.9, 0.5, 0);
      }
    }
    for (const [id, o] of this.buildings) {
      if (!alive.has(id)) { this.scene.remove(o.group); o.cleanup?.(); this.buildings.delete(id); }
    }
  }

  addBuilding(b) {
    const w = this.world, p = w.players[b.owner];
    const m = getModel(b.kind, p.colorIdx);
    const g = new THREE.Group();
    const X = b.x / TILE, Z = b.y / TILE;
    const y = Math.max(...[[-0.4, -0.4], [0.4, -0.4], [-0.4, 0.4], [0.4, 0.4], [0, 0]].map(([dx, dz]) => this.terrain.heightAt(X + dx * b.size, Z + dz * b.size)));
    g.position.set(X, y, Z);
    const mk = (geo, mat, shadow) => { const mesh = new THREE.Mesh(geo, mat); mesh.castShadow = shadow; mesh.receiveShadow = shadow; return mesh; };
    const infected = b.def.faction === 'infected';
    const real = hasModel(b.kind) ? makeBuilding(b.kind, p.colorIdx, b.size) : null;
    const o = { group: g, kind: b.kind, infected, y, h: real ? real.height : m.height };
    if (real) {
      g.add(real.group);
      o.turret = real.turret;
      o.mixers = real.mixers;
      if (infected) {
        // living ground under organs (the old procedural base)
        if (this.fleshMat) {
          // the membrane drapes over the ground below the building
          const pad = mk(organPadGeometry(b.size, b.id * 0.37, (x, z) => Math.min(0, this.terrain.heightAt(X + x, Z + z) - y + 0.06)), this.fleshMat, false);
          pad.receiveShadow = true;
          pad.position.y = -0.06;
          g.add(pad);
        } else {
          const base = getModel(b.kind, p.colorIdx);
          if (base.body) { const pad = mk(base.body, this.mats.body, false); pad.scale.set(1, 0.18, 1); g.add(pad); }
        }
      } else if (this.padMat) {
        // concrete foundation slab, sunk into uneven ground
        const s = b.size * 0.98;
        let low = y;
        for (const [dx, dz] of [[-0.5, -0.5], [0.5, -0.5], [-0.5, 0.5], [0.5, 0.5], [0, -0.5], [0, 0.5], [-0.5, 0], [0.5, 0]]) low = Math.min(low, this.terrain.heightAt(X + dx * s, Z + dz * s));
        const depth = 0.45 + (y - low);
        const pg = new THREE.BoxGeometry(s, depth, s);
        const uv = pg.attributes.uv;
        for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * s * 0.35, uv.getY(i) * s * 0.35);
        const pad = mk(pg, this.padMat, false);
        pad.receiveShadow = true;
        pad.position.y = 0.05 - depth / 2;
        g.add(pad);
      }
    } else {
      g.add(mk(m.body, this.mats.body, true));
      if (m.glow) g.add(mk(m.glow, this.mats.glow, false));
    }
    if (!real && m.turret) {
      const tg = new THREE.Group();
      tg.position.set(...(m.pivot || [0, 0, 0]));
      tg.add(mk(m.turret, this.mats.body, true));
      if (m.turretGlow) tg.add(mk(m.turretGlow, this.mats.glow, false));
      g.add(tg);
      o.turret = tg;
    }
    if (!real && (m.spin || m.spinGlow)) {
      const pv = m.spinPivot || [0, 1, 0];
      if (m.spin) { o.spin = mk(m.spin, this.mats.body, true); o.spin.position.set(...pv); g.add(o.spin); }
      if (m.spinGlow) { o.spinGlow = mk(m.spinGlow, this.mats.glow, false); o.spinGlow.position.set(...pv); o.spinBase = pv[1]; g.add(o.spinGlow); }
    }
    if (!o.infected) {
      const s = b.size - 0.15, hh = o.h;
      const sc = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(s, hh * 1.05, s, 2, 3, 2)), this.mats.scaffold);
      sc.position.y = hh * 0.52;
      sc.scale.y = 1;
      o.scaffold = sc;
      // the scaffold stays full height while the building grows into it
      const holder = new THREE.Group();
      holder.position.copy(g.position);
      holder.add(sc);
      this.scene.add(holder);
      o.scaffoldHolder = holder;
      o.cleanup = () => this.scene.remove(holder);
    }
    this.scene.add(g);
    this.buildings.set(b.id, o);
    return o;
  }

  // spores drifting up from rich green zones in view
  syncFields(dt) {
    const w = this.world, map = w.map;
    this.sporeT = (this.sporeT || 0) - dt;
    if (this.sporeT > 0 || !w.fields.length) return;
    this.sporeT = 0.06;
    const t = this.target;
    for (let k = 0; k < 3; k++) {
      const tx = Math.floor(t.x + (Math.random() - 0.5) * 30), ty = Math.floor(t.z + (Math.random() - 0.5) * 24);
      if (!map.inside(tx, ty)) continue;
      const i = ty * map.w + tx;
      if (map.fieldId[i] < 0 || w.fieldAmt[i] < 20) continue;
      if (w.viewer >= 0 && !w.visible[i]) continue;
      const X = tx + Math.random(), Z = ty + Math.random(), Y = this.terrain.heightAt(X, Z) + 0.05;
      const f = w.fieldAmt[i] / w.fieldMax[i];
      this.fxAdd.spawn(X, Y, Z, (Math.random() - 0.5) * 0.2, 0.25 + Math.random() * 0.35, (Math.random() - 0.5) * 0.2, 2.2 + Math.random() * 1.5, 0.05 + 0.04 * f, 0, 0.75, 0.35, 1.0, 0.6, 0.4, -0.02);
    }
  }

  syncCorpses(dt) {
    const w = this.world, H = this.corpseBatches.human, I = this.corpseBatches.infected;
    H.begin(); I.begin();
    for (const c of w.corpses) {
      if (c.dead) continue;
      let ca = this.corpseActor.get(c);
      if (ca === undefined) {
        ca = this.dying.find((a) => !a.corpse && Math.abs(a.x - c.x) < 2 && Math.abs(a.y - c.y) < 2) || null;
        if (ca) ca.corpse = c;
        this.corpseActor.set(c, ca);
      }
      if (ca) {
        ca.obj.visible = w.isVisible(c);
        if (c.rise > 0 && ca.obj.visible) ca.obj.position.x = c.x / TILE + Math.sin(this.time * 30) * 0.02;
        if (c.rise > 0 && ca.obj.visible && Math.random() < dt * 8) this.fxAdd.spawn(c.x / TILE, this.terrain.heightAt(c.x / TILE, c.y / TILE) + 0.1, c.y / TILE, 0, 0.6, 0, 0.8, 0.12, 0.1, 1.0, 0.4, 1.5, 1, 1, 0);
        continue;
      }
      if (!w.isVisible(c)) continue;
      const X = c.x / TILE, Z = c.y / TILE;
      const fade = Math.min(1, c.life / 4);
      const shake = c.rise > 0 ? Math.sin(this.time * 30) * 0.03 : 0;
      tmpM.compose(tmpV.set(X + shake, this.terrain.heightAt(X, Z), Z), tmpQ.setFromAxisAngle(UP, -c.angle), tmpS.set(fade, fade, fade));
      (c.human ? H : I).push(tmpM);
      if (c.rise > 0 && Math.random() < dt * 8) this.fxAdd.spawn(X, this.terrain.heightAt(X, Z) + 0.1, Z, 0, 0.6, 0, 0.8, 0.12, 0.1, 1.0, 0.4, 1.5, 1, 1, 0);
    }
    H.end(); I.end();
    const WB = this.wreckBatch;
    WB.begin();
    this.wrecks = this.wrecks.filter((k) => (k.t -= dt) > 0);
    for (const k of this.wrecks) {
      const s = k.s * Math.min(1, k.t / 3);
      tmpM.compose(tmpV.set(k.X, this.terrain.heightAt(k.X, k.Z) - 0.03, k.Z), tmpQ.setFromAxisAngle(UP, -k.a), tmpS.set(s, s, s));
      WB.push(tmpM);
    }
    WB.end();
  }

  syncProjectiles(dt) {
    const P = this.fxProj;
    P.n = 0;
    for (const p of this.world.projectiles) {
      if (!this.vis(p.x, p.y)) continue;
      const X = p.x / TILE, Z = p.y / TILE;
      let Y = this.terrain.heightAt(X, Z) + 0.45 + (p.h || 0) / TILE;
      if (p.sa || p.ta) {
        const d0 = Math.hypot(p.tx - p.sx, p.ty - p.sy), k = d0 > 1 ? Math.min(1, Math.hypot(p.x - p.sx, p.y - p.sy) / d0) : 1;
        Y += (p.sa || 0) * (1 - k) + (p.ta || 0) * k - (p.sa ? 0.4 : 0.15 * k);
      }
      const prev = this.projPrev.get(p);
      this.projPrev.set(p, { X, Y, Z });
      if (p.kind === 'glob') {
        const c = p.w.color === '#9cff5a' ? [0.7, 1.6, 0.35] : [1.3, 0.55, 1.8];
        P.spawn(X, Y, Z, 0, 0, 0, 0.02, 0.32, 0, c[0], c[1], c[2], 1, 0, 0);
        P.spawn(X, Y, Z, 0, 0, 0, 0.02, 0.12, 0, c[0] * 1.6, c[1] * 1.6, c[2] * 1.6, 1, 0, 0);
        if (Math.random() < dt * 25) this.fxAdd.spawn(X, Y, Z, 0, -0.5, 0, 0.3, 0.1, 0, c[0], c[1], c[2], 0.8, 1, 3);
      } else if (p.kind === 'missile') {
        // hot core, a short exhaust flame and a smoke trail that lingers
        P.spawn(X, Y, Z, 0, 0, 0, 0.02, 0.34, 0, 1.6, 1.0, 0.4, 1, 0, 0);
        P.spawn(X, Y, Z, 0, 0, 0, 0.02, 0.12, 0, 2.2, 2.0, 1.6, 1, 0, 0);
        if (prev) {
          const bx = X - (X - prev.X) * 1.5, bz = Z - (Z - prev.Z) * 1.5;
          if (Math.random() < dt * 40) this.fxFire.spawn(bx, Y, bz, 0, 0, 0, 0.18, 0.22, 0.2, 1, 1, 1, 1, 0, 0);
          if (Math.random() < dt * 30) this.fxSmoke.spawn(bx, Y, bz, (Math.random() - 0.5) * 0.2, 0.15, (Math.random() - 0.5) * 0.2, 1.1 + Math.random() * 0.5, 0.14, 0.35, 0.6, 0.58, 0.55, 0.42, 1.5, -0.05);
        }
      } else {
        P.spawn(X, Y, Z, 0, 0, 0, 0.02, p.kind === 'arc' ? 0.3 : 0.2, 0, 1.6, 1.2, 0.5, 1, 0, 0);
        // a glowing streak behind the shell
        if (prev) this.tracers.add(prev.X, prev.Y, prev.Z, X, Y, Z, [1.0, 0.62, 0.25], 0.12, p.kind === 'arc' ? 0.06 : 0.045, false);
        if (p.kind === 'arc' && Math.random() < dt * 30) this.fxSmoke.spawn(X, Y, Z, 0, 0, 0, 0.9, 0.12, 0.35, 0.5, 0.48, 0.45, 0.4, 2, 0);
      }
    }
    P.update(0.002);
  }

  syncOverlays(dt) {
    const w = this.world;
    const R = this.ringBatch, G = this.rangeBatch, Pg = this.pingBatch;
    R.begin(); G.begin(); Pg.begin();
    const viewer = w.viewer;
    let rally = null;
    for (const e of this.selection) {
      if (e.dead) continue;
      const X = e.x / TILE, Z = e.y / TILE;
      const own = e.owner === viewer, enemy = e.owner >= 0 && !own;
      tmpC.set(own ? '#62ff8a' : enemy ? '#ff5a4a' : '#ffd25a');
      const r = e.type === 'building' ? e.size * 0.66 : e.type === 'resource' ? 0.5 : (e.radius / TILE) * 1.5 + 0.12;
      const y = (e.type === 'building' ? this.buildings.get(e.id)?.y ?? 0 : this.terrain.heightAt(X, Z)) + 0.04;
      tmpM.compose(tmpV.set(X, y, Z), tmpQ.identity(), tmpS.set(r, 1, r));
      if (e.type === 'building') { G.push(tmpM, tmpC); tmpM.compose(tmpV.set(X, y, Z), tmpQ.identity(), tmpS.set(r * 0.97, 1, r * 0.97)); G.push(tmpM, tmpC); }
      else R.push(tmpM, tmpC);
      if (own && e.type === 'building') {
        if (e.def.purify) { tmpC.set('#ffb35a'); tmpM.compose(tmpV.set(X, y, Z), tmpQ.identity(), tmpS.set(e.def.purify, 1, e.def.purify)); G.push(tmpM, tmpC); }
        if (e.weapon) { tmpC.set('#c8c8c8'); const rr = e.weapon.range; tmpM.compose(tmpV.set(X, y, Z), tmpQ.identity(), tmpS.set(rr, 1, rr)); G.push(tmpM, tmpC); }
        if (e.def.drainR) { tmpC.set('#c58bff'); const rr = e.def.drainR; tmpM.compose(tmpV.set(X, y, Z), tmpQ.identity(), tmpS.set(rr, 1, rr)); G.push(tmpM, tmpC); }
        if (e.rally && e.def.trains && this.selection.length === 1) rally = e;
      }
    }
    // ghost ranges
    const gh = this.ghost;
    if (gh) {
      const d = BUILDINGS[gh.kind];
      const X = gh.tx + d.size / 2, Z = gh.ty + d.size / 2, y = this.terrain.heightAt(X, Z) + 0.05;
      const add = (r, c) => { tmpC.set(c); tmpM.compose(tmpV.set(X, y, Z), tmpQ.identity(), tmpS.set(r, 1, r)); G.push(tmpM, tmpC); };
      if (d.drainR) add(d.drainR, '#c58bff');
      if (d.purify) add(d.purify, '#ffb35a');
      if (d.web) add(d.web, '#9b5cf0');
      if (d.weapon) add(WEAPONS[d.weapon].range, '#c8c8c8');
    }
    this.pings = this.pings.filter((p) => (p.t += dt) < 0.7);
    for (const p of this.pings) {
      const k = p.t / 0.7;
      tmpC.copy(p.color).multiplyScalar(1.6 * (1 - k));
      const r = 0.25 + k * 0.6;
      tmpM.compose(tmpV.set(p.X, this.terrain.heightAt(p.X, p.Z) + 0.05, p.Z), tmpQ.identity(), tmpS.set(r, 1, r));
      Pg.push(tmpM, tmpC);
    }
    R.end(); G.end(); Pg.end();
    // rally flag
    const f = this.rallyFlag;
    if (rally) {
      const rp = rally.rally.target && !rally.rally.target.dead ? rally.rally.target : rally.rally;
      const X = rp.x / TILE, Z = rp.y / TILE;
      f.visible = true;
      f.position.set(X, this.terrain.heightAt(X, Z), Z);
      f.userData.flag.material.color.set(SLOT_COLORS[w.players[viewer].colorIdx].light);
      f.userData.flag.rotation.y = Math.sin(this.time * 3) * 0.3;
      this.rallyFrom = rally;
    } else { f.visible = false; this.rallyFrom = null; }
    this.syncGhost();
  }

  syncGhost() {
    const gh = this.ghost;
    if (!gh) { if (this.ghostObj) this.ghostObj.visible = false; return; }
    const w = this.world, p = w.players[w.viewer];
    if (this.ghostKind !== gh.kind) {
      if (this.ghostObj) this.scene.remove(this.ghostObj);
      const m = getModel(gh.kind, p.colorIdx);
      const g = new THREE.Group();
      const size = BUILDINGS[gh.kind].size;
      const real = hasModel(gh.kind) ? makeBuilding(gh.kind, p.colorIdx, size) : null;
      if (real) {
        if (!this.mats.ghostReal) this.mats.ghostReal = new THREE.MeshStandardMaterial({ color: '#bfe6ff', transparent: true, opacity: 0.5, roughness: 0.6, depthWrite: false });
        real.group.traverse((o) => { if (o.isMesh) { o.material = this.mats.ghostReal; o.castShadow = false; } });
        g.add(real.group);
      } else {
        g.add(new THREE.Mesh(m.body, this.mats.ghost));
        if (m.glow) g.add(new THREE.Mesh(m.glow, this.mats.ghostGlow));
        if (m.turret) { const t = new THREE.Mesh(m.turret, this.mats.ghost); t.position.set(...(m.pivot || [0, 0, 0])); g.add(t); }
      }
      const foot = new THREE.Mesh(new THREE.PlaneGeometry(size, size, size, size).rotateX(-Math.PI / 2), this.mats.foot);
      foot.position.y = 0.06;
      foot.renderOrder = 9;
      g.add(foot);
      const grid = new THREE.LineSegments(new THREE.WireframeGeometry(new THREE.PlaneGeometry(size, size, size, size).rotateX(-Math.PI / 2)), new THREE.LineBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.35, depthTest: false }));
      grid.position.y = 0.07;
      grid.renderOrder = 10;
      g.add(grid);
      g.renderOrder = 9;
      this.ghostObj = g;
      this.ghostKind = gh.kind;
      this.ghostFoot = foot;
      this.scene.add(g);
    }
    const size = BUILDINGS[gh.kind].size;
    const X = gh.tx + size / 2, Z = gh.ty + size / 2;
    let y = -1;
    for (const [dx, dz] of [[-0.4, -0.4], [0.4, -0.4], [-0.4, 0.4], [0.4, 0.4], [0, 0]]) y = Math.max(y, this.terrain.heightAt(X + dx * size, Z + dz * size));
    this.ghostObj.visible = true;
    this.ghostObj.position.set(X, y, Z);
    this.ghostFoot.material.color.set(gh.valid ? '#4dff88' : '#ff4a3d');
  }

  // health bars, construction progress, selection box and rally line on a 2D layer above the 3D view
  drawOverlay() {
    const c = this.octx, w = this.world, k = this.odpr;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, this.overlay.width, this.overlay.height);
    c.setTransform(k, 0, 0, k, 0, 0);
    const sel = new Set(this.selection);
    const close = this.dist < 24;
    const bar = (x, y, wd, f, color) => {
      c.fillStyle = 'rgba(0,0,0,0.65)';
      c.fillRect(x - wd / 2 - 1, y - 1, wd + 2, 5);
      c.fillStyle = color;
      c.fillRect(x - wd / 2, y, wd * Math.max(0, f), 3);
    };
    const hpCol = (f) => (f > 0.6 ? '#5fdc7c' : f > 0.3 ? '#ffc24a' : '#ff5a4a');
    for (const u of w.units) {
      if (u.dead || !w.isVisible(u)) continue;
      const f = u.hp / u.maxHp;
      if (!sel.has(u) && (f >= 0.999 || !close)) continue;
      const s = this.worldToScreen(u.x, u.y, this.unitHeight(u.kind) + 0.18 + (u.def.air || 0));
      if (s.z > 1) continue;
      const wd = Math.max(18, Math.min(44, this.radiusPx(u.x, u.y, u.radius / TILE) * 2.2));
      bar(s.x, s.y, wd, f, hpCol(f));
    }
    for (const b of w.buildings) {
      if (b.dead || (w.viewer >= 0 && b.owner !== w.viewer && !b.seen)) continue;
      const f = b.hp / b.maxHp;
      const o = this.buildings.get(b.id);
      if (!sel.has(b) && f >= 0.999 && b.built) continue;
      if (!sel.has(b) && !close && b.built) continue;
      const s = this.worldToScreen(b.x, b.y, ((o && o.h) || 1.2) * (b.built ? 1 : 0.8) + 0.25);
      if (s.z > 1) continue;
      const wd = Math.max(36, Math.min(110, this.radiusPx(b.x, b.y, b.size * 0.45) * 2));
      bar(s.x, s.y, wd, f, hpCol(f));
      if (!b.built) bar(s.x, s.y + 6, wd, b.progress, '#ffb627');
      else if (b.owner === w.viewer && b.queue.length) {
        const q = b.queue[0];
        bar(s.x, s.y + 6, wd, q.t / UNITS[q.kind].time, '#8fd3ff');
      }
    }
    if (this.rallyFrom) {
      const r = this.rallyFrom;
      const rp = r.rally.target && !r.rally.target.dead ? r.rally.target : r.rally;
      const a = this.worldToScreen(r.x, r.y, 0.3), b = this.worldToScreen(rp.x, rp.y, 0.05);
      c.strokeStyle = 'rgba(255,255,255,0.65)';
      c.setLineDash([6, 6]);
      c.lineDashOffset = -this.time * 30;
      c.lineWidth = 1.5;
      c.beginPath(); c.moveTo(a.x, a.y); c.lineTo(b.x, b.y); c.stroke();
      c.setLineDash([]);
    }
    if (this.box) {
      const { x0, y0, x1, y1 } = this.box;
      c.fillStyle = 'rgba(98,255,138,0.12)';
      c.strokeStyle = 'rgba(98,255,138,0.9)';
      c.lineWidth = 1.5;
      c.fillRect(Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0), Math.abs(y1 - y0));
      c.strokeRect(Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0), Math.abs(y1 - y0));
    }
  }

  render(dt) {
    const w = this.world;
    if (!w || !this.scene) return;
    this.time += dt;
    U.uTime.value = this.time;
    this.updateLayers(dt);
    this.stepFx(dt);
    this.updateCamera();
    // the sun and its shadow box follow the view
    const t = this.target;
    const span = this.dist * 1.15;
    // a lowish sun so slopes, terraces and craters read in light and shade
    const cy = this.camY || 0;
    this.sun.position.set(t.x - 19, cy + 19, t.z - 9);
    this.sun.target.position.set(t.x, cy, t.z + 2);
    const sc = this.sun.shadow.camera;
    sc.left = -span; sc.right = span; sc.top = span; sc.bottom = -span; sc.near = 1; sc.far = 80;
    sc.updateProjectionMatrix();
    // below 'high' the shadow map is redrawn every other frame unless the view moved
    const sm = this.gl.shadowMap;
    if (sm.enabled) {
      const k = t.x * 1000 + t.z * 7 + this.dist;
      sm.autoUpdate = false;
      sm.needsUpdate = this.top || k !== this.shadowKey || (this.shadowTick = (this.shadowTick || 0) + 1) % 2 === 0;
      this.shadowKey = k;
    }
    this.waterN.offset.set(this.time * 0.012, this.time * 0.008);
    this.syncUnits(dt);
    this.syncBuildings(dt);
    this.syncFields(dt);
    this.syncCorpses(dt);
    this.syncProjectiles(dt);
    if (env.fx) { this.fxSmoke.setMap(env.fx.smoke); this.fxFire.setMap(env.fx.fire); this.fxFlash.setMap(env.fx.flash); }
    this.fxAdd.update(dt);
    this.fxSmoke.update(dt);
    this.fxFire.update(dt);
    this.fxFlash.update(dt);
    this.tracers.update(dt);
    this.syncOverlays(dt);
    if (this.composer) this.composer.render(dt);
    else this.gl.render(this.scene, this.camera);
    this.drawOverlay();
  }

  // ---------------- minimap ----------------
  minimapBase() {
    const map = this.world.map, PXT = 8;
    const c = document.createElement('canvas');
    c.width = map.w * 2; c.height = map.h * 2;
    const ctx = c.getContext('2d');
    ctx.drawImage(this.terrain.canvas, BORDER * PXT, BORDER * PXT, map.w * PXT, map.h * PXT, 0, 0, c.width, c.height);
    // streets light, buildings dark, so the radar reads clearly
    for (let y = 0; y < map.h; y++) for (let x = 0; x < map.w; x++) {
      const tt = map.terrain[y * map.w + x];
      if (tt === T.WATER) { ctx.fillStyle = 'rgba(30,80,100,0.75)'; ctx.fillRect(x * 2, y * 2, 2, 2); }
      else if (tt === T.ROAD) { ctx.fillStyle = 'rgba(120,122,128,0.35)'; ctx.fillRect(x * 2, y * 2, 2, 2); }
      else if (tt === T.BUILDING) { ctx.fillStyle = 'rgba(25,24,28,0.7)'; ctx.fillRect(x * 2, y * 2, 2, 2); }
    }
    this.miniBase = c;
    this.miniT = 0;
    this.miniCache = null;
  }

  drawMinimap(mctx, size, dt) {
    const w = this.world;
    if (!w || !this.miniBase) return;
    this.miniT -= dt;
    const map = w.map, k = size / map.w;
    if (this.miniT <= 0 || !this.miniCache || this.miniCache.width !== size) {
      this.miniT = 0.25;
      if (!this.miniCache || this.miniCache.width !== size) { this.miniCache = document.createElement('canvas'); this.miniCache.width = this.miniCache.height = size; }
      const c = this.miniCache.getContext('2d');
      c.imageSmoothingEnabled = true;
      c.drawImage(this.miniBase, 0, 0, size, size);
      c.fillStyle = 'rgba(150,60,200,0.55)';
      for (let y = 0; y < map.h; y++) for (let x = 0; x < map.w; x++) if (w.web[y * map.w + x] > 0.3) c.fillRect(x * k, y * k, k + 0.5, k + 0.5);
      // green zones: green while rich in virit, fading out as they are mined
      for (const f of w.fields) for (const i of f.tiles) {
        if (w.viewer >= 0 && !w.explored[i]) continue;
        const a = w.fieldAmt[i] / (w.fieldMax[i] || 1);
        c.fillStyle = a > 0.05 ? `rgba(${Math.round(120 - 30 * a)},${Math.round(150 + 50 * a)},${Math.round(70 + 20 * a)},0.85)` : 'rgba(110,100,70,0.6)';
        c.fillRect((i % map.w) * k, Math.floor(i / map.w) * k, k + 0.5, k + 0.5);
      }
      for (const b of w.buildings) {
        if (b.dead || (w.viewer >= 0 && b.owner !== w.viewer && !b.seen)) continue;
        c.fillStyle = w.players[b.owner].color.main;
        c.fillRect(b.tx * k, b.ty * k, Math.max(3, b.size * k), Math.max(3, b.size * k));
        c.strokeStyle = 'rgba(0,0,0,0.6)';
        c.strokeRect(b.tx * k + 0.5, b.ty * k + 0.5, Math.max(3, b.size * k) - 1, Math.max(3, b.size * k) - 1);
      }
      for (const u of w.units) {
        if (u.dead || !w.isVisible(u)) continue;
        c.fillStyle = w.players[u.owner].color.light;
        c.fillRect(u.x / TILE * k - 1, u.y / TILE * k - 1, 2.5, 2.5);
      }
      if (w.viewer >= 0) {
        const img = c.getImageData(0, 0, size, size);
        const d = img.data;
        for (let py = 0; py < size; py++) {
          const ty = Math.min(map.h - 1, Math.floor(py / k));
          for (let px = 0; px < size; px++) {
            const tx = Math.min(map.w - 1, Math.floor(px / k));
            const f = this.fowCur ? this.fowCur[ty * map.w + tx] / 255 : 1;
            const o = (py * size + px) * 4;
            const m = 0.12 + 0.88 * f;
            d[o] *= m; d[o + 1] *= m; d[o + 2] *= m;
          }
        }
        c.putImageData(img, 0, 0);
      }
    }
    mctx.clearRect(0, 0, size, size);
    mctx.drawImage(this.miniCache, 0, 0);
    // view trapezoid
    const pts = [[0, 0], [this.w, 0], [this.w, this.h], [0, this.h]].map(([sx, sy]) => this.ground(sx, sy, new THREE.Vector3()));
    mctx.strokeStyle = 'rgba(255,255,255,0.9)';
    mctx.lineWidth = 1.2;
    mctx.beginPath();
    pts.forEach((p, i) => (i ? mctx.lineTo(p.x * k, p.z * k) : mctx.moveTo(p.x * k, p.z * k)));
    mctx.closePath();
    mctx.stroke();
    for (const pg of this.alerts || []) {
      const a = 1 - pg.t / 3;
      mctx.strokeStyle = `rgba(255,80,60,${a})`;
      mctx.lineWidth = 1.5;
      mctx.beginPath(); mctx.arc(pg.x / TILE * k, pg.y / TILE * k, 4 + (pg.t % 1) * 9, 0, TAU); mctx.stroke();
    }
  }

  // ---------------- cameo icons rendered from the 3D models ----------------
  icon(kind, colorIdx = 0, size = 128) {
    const key = kind + '|' + colorIdx + '|' + size;
    let c = this.icons.get(key);
    if (c) return c;
    c = document.createElement('canvas');
    c.width = c.height = size;
    const ctx = c.getContext('2d');
    if (kind === 'virit' || kind === 'biomass') {
      drawResIcon(ctx, kind, size);
      this.icons.set(key, c);
      return c;
    }
    if (!this.iconScene) {
      const s = new THREE.Scene();
      s.add(new THREE.HemisphereLight('#dfe7ff', '#3a3028', 1.4));
      const d = new THREE.DirectionalLight('#fff4e0', 2.6);
      d.position.set(-3, 6, 4);
      s.add(d);
      this.iconScene = s;
      this.iconCam = new THREE.PerspectiveCamera(30, 1, 0.1, 100);
      this.iconMats = {
        body: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0.15 }),
        glow: new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false, color: new THREE.Color(1.4, 1.4, 1.4) }),
      };
    }
    const g = new THREE.Group();
    let real = null;
    if (hasModel(kind)) {
      if (UNITS[kind] && isAnimated(kind)) {
        const a = makeActor(kind, colorIdx);
        if (a) { if (a.mixer) { this.actorState(a, 'idle'); a.cur?.reset(); a.mixer.update(0.01); } real = a.obj; }
      } else if (UNITS[kind]) {
        const vm = vehicleModel(kind);
        if (vm) {
          real = new THREE.Group();
          for (const p of vm.parts) real.add(new THREE.Mesh(p.geo, teamMaterial(p.mat, colorIdx, DEFS[kind])));
          if (vm.turret) { const tg = new THREE.Group(); tg.position.set(...vm.pivot); for (const p of vm.turret) tg.add(new THREE.Mesh(p.geo, teamMaterial(p.mat, colorIdx, DEFS[kind]))); real.add(tg); }
        }
      } else real = makeBuilding(kind, colorIdx, BUILDINGS[kind].size)?.group || null;
    }
    if (real) g.add(real);
    else {
      const m = getModel(kind, colorIdx);
      g.add(new THREE.Mesh(m.body, this.iconMats.body));
      if (m.glow) g.add(new THREE.Mesh(m.glow, this.iconMats.glow));
      for (const part of ['turret', 'turretGlow']) if (m[part]) { const t = new THREE.Mesh(m[part], part === 'turret' ? this.iconMats.body : this.iconMats.glow); t.position.set(...(m.pivot || [0, 0, 0])); g.add(t); }
      for (const part of ['spin', 'spinGlow']) if (m[part]) { const t = new THREE.Mesh(m[part], part === 'spin' ? this.iconMats.body : this.iconMats.glow); t.position.set(...(m.spinPivot || [0, 1, 0])); g.add(t); }
    }
    g.rotation.y = UNITS[kind] ? -0.6 : 0.5;
    this.iconScene.add(g);
    this.iconScene.environment = this.envTex || null;
    // icons are drawn without fog of war
    if (!this.whiteTex) { this.whiteTex = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1); this.whiteTex.needsUpdate = true; }
    const keepFow = U.uFow.value, keepSize = U.uMapSize.value.clone();
    U.uFow.value = this.whiteTex; U.uMapSize.value.set(1e5, 1e5);
    const box = real ? measure(g) : new THREE.Box3().setFromObject(g);
    const ctr = box.getCenter(new THREE.Vector3());
    const rad = box.getSize(new THREE.Vector3()).length() * 0.5;
    const cam = this.iconCam;
    const dist = rad / Math.sin(THREE.MathUtils.degToRad(cam.fov / 2)) * 0.92;
    cam.position.set(ctr.x + dist * 0.55, ctr.y + dist * 0.6, ctr.z + dist * 0.58);
    cam.lookAt(ctr);
    const rt = new THREE.WebGLRenderTarget(size, size, { samples: 4 });
    rt.texture.colorSpace = THREE.SRGBColorSpace;
    const gl = this.gl;
    const prevTarget = gl.getRenderTarget();
    const prevClear = gl.getClearAlpha();
    gl.setRenderTarget(rt);
    gl.setClearColor(0x000000, 0);
    gl.clear();
    gl.render(this.iconScene, cam);
    const px = new Uint8Array(size * size * 4);
    gl.readRenderTargetPixels(rt, 0, 0, size, size, px);
    gl.setRenderTarget(prevTarget);
    gl.setClearColor(0x0d0c11, prevClear);
    rt.dispose();
    this.iconScene.remove(g);
    U.uFow.value = keepFow; U.uMapSize.value.copy(keepSize);
    const img = ctx.createImageData(size, size);
    for (let y = 0; y < size; y++) img.data.set(px.subarray((size - 1 - y) * size * 4, (size - y) * size * 4), y * size * 4);
    const tmp = document.createElement('canvas');
    tmp.width = tmp.height = size;
    tmp.getContext('2d').putImageData(img, 0, 0);
    ctx.drawImage(tmp, 0, 0);
    this.icons.set(key, c);
    return c;
  }
}

function drawResIcon(ctx, kind, s) {
  ctx.save();
  ctx.scale(s / 32, s / 32);
  if (kind === 'virit') {
    const g = ctx.createLinearGradient(8, 4, 24, 28);
    g.addColorStop(0, '#f0dcff'); g.addColorStop(0.5, '#b56cff'); g.addColorStop(1, '#5a1fa8');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.moveTo(16, 2); ctx.lineTo(23, 12); ctx.lineTo(19, 30); ctx.lineTo(13, 30); ctx.lineTo(9, 12); ctx.closePath(); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.45)';
    ctx.beginPath(); ctx.moveTo(16, 2); ctx.lineTo(16, 30); ctx.lineTo(13, 30); ctx.lineTo(9, 12); ctx.closePath(); ctx.fill();
  } else {
    const g = ctx.createRadialGradient(13, 12, 2, 16, 17, 14);
    g.addColorStop(0, '#ffb4e8'); g.addColorStop(0.5, '#c0407f'); g.addColorStop(1, '#4a1036');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.ellipse(16, 17, 12, 11, 0.3, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#ff9be0'; ctx.lineWidth = 1.6;
    ctx.beginPath(); ctx.moveTo(8, 16); ctx.quadraticCurveTo(15, 9, 24, 14); ctx.stroke();
  }
  ctx.restore();
}
