// GPU particles (fire, sparks, smoke, flashes, spores) and tracer ribbons.
// Particles are camera-facing quads drawn in one instanced call per system. A system is either a
// soft round glow, or textured: smoke puffs and muzzle flashes pick one of the atlas variants and
// spin, the fireball plays a flipbook over the particle's life (see scripts/gen-fx.mjs).
import * as THREE from 'three';

const VERT = `
attribute vec3 iPos;
attribute float iSize;
attribute vec4 iCol;
attribute vec2 iAux;
varying vec4 vColor;
varying vec2 vLocal;
varying vec2 vUv0;
varying vec2 vUv1;
varying float vBlend;
uniform float uScale;
uniform float uMaxPx;
uniform float uGrid;
vec2 cellUv(float cell, vec2 c) {
  float gx = mod(cell, uGrid), gy = floor(cell / uGrid);
  return (vec2(gx, gy) + vec2(c.x + 0.5, 0.5 - c.y)) / uGrid;
}
void main() {
  vColor = iCol;
  vec4 mv = modelViewMatrix * vec4(iPos, 1.0);
  // big sprites cost fill rate on phones, so cap their size on screen
  float px = iSize * uScale / max(0.1, -mv.z);
  float s = iSize * min(1.0, uMaxPx / max(px, 1e-3));
  float c = cos(iAux.x), sn = sin(iAux.x);
  vec2 q = position.xy;
  mv.xy += vec2(c * q.x - sn * q.y, sn * q.x + c * q.y) * s;
  gl_Position = projectionMatrix * mv;
  vLocal = q * 2.0;
  float f0 = floor(iAux.y);
  vBlend = iAux.y - f0;
  vUv0 = cellUv(f0, q);
  vUv1 = cellUv(min(f0 + 1.0, uGrid * uGrid - 1.0), q);
}`;

const FRAG = `
varying vec4 vColor;
varying vec2 vLocal;
varying vec2 vUv0;
varying vec2 vUv1;
varying float vBlend;
uniform float uSoft;
uniform sampler2D uMap;
uniform float uHasMap;
vec3 heatRamp(float h) {
  vec3 c = mix(vec3(0.22, 0.03, 0.0), vec3(1.0, 0.32, 0.04), smoothstep(0.0, 0.35, h));
  c = mix(c, vec3(1.0, 0.72, 0.22), smoothstep(0.35, 0.65, h));
  c = mix(c, vec3(1.0, 0.96, 0.84), smoothstep(0.65, 0.95, h));
  return c * (h * 1.5 + 0.03);
}
void main() {
  float d = length(vLocal);
  if (uHasMap < 0.5 || MODE == 0) {
    if (d > 1.0) discard;
    float a = pow(1.0 - d, uSoft);
    gl_FragColor = vec4(vColor.rgb, vColor.a * a);
    return;
  }
  vec4 t = texture2D(uMap, vUv0);
  if (MODE == 2) t = mix(t, texture2D(uMap, vUv1), vBlend);
  if (MODE == 1) {
    // smoke: the atlas holds the light on the puff, the particle colour tints it
    gl_FragColor = vec4(vColor.rgb * (0.35 + t.r * 1.25), vColor.a * t.a);
  } else {
    // fire and flashes: heat becomes colour; the tint turns it into acid or spore fire
    gl_FragColor = vec4(heatRamp(t.r) * vColor.rgb, vColor.a * t.a);
  }
}`;

const MODES = { glow: 0, smoke: 1, fire: 2, flash: 3 };
const S = 17; // floats per particle

export class Particles {
  // mode: glow | smoke (atlas variants) | fire (flipbook over life) | flash (atlas variants)
  constructor(max, additive, soft = 1.6, mode = 'glow', grid = 1) {
    this.max = max;
    this.n = 0;
    this.mode = mode;
    this.frames = grid * grid;
    this.p = new Float32Array(max * S); // x y z vx vy vz life t size grow r g b a drag grav rot
    this.extra = new Float32Array(max * 2); // spin, atlas variant
    const quad = new THREE.PlaneGeometry(1, 1);
    const g = new THREE.InstancedBufferGeometry();
    g.index = quad.index;
    g.setAttribute('position', quad.attributes.position);
    this.pos = new Float32Array(max * 3);
    this.col = new Float32Array(max * 4);
    this.siz = new Float32Array(max);
    this.aux = new Float32Array(max * 2);
    const ia = (arr, n) => new THREE.InstancedBufferAttribute(arr, n).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('iPos', ia(this.pos, 3));
    g.setAttribute('iCol', ia(this.col, 4));
    g.setAttribute('iSize', ia(this.siz, 1));
    g.setAttribute('iAux', ia(this.aux, 2));
    g.instanceCount = 0;
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
    this.uniforms = {
      uScale: { value: 400 }, uSoft: { value: soft }, uMaxPx: { value: 160 },
      uGrid: { value: grid }, uMap: { value: null }, uHasMap: { value: 0 },
    };
    this.mat = new THREE.ShaderMaterial({
      vertexShader: VERT, fragmentShader: FRAG, uniforms: this.uniforms,
      defines: { MODE: MODES[mode] },
      transparent: true, depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    this.points = new THREE.Mesh(g, this.mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = additive ? 6 : 5;
    this.geo = g;
  }

  setMap(tex) {
    if (!tex || this.uniforms.uMap.value === tex) return;
    this.uniforms.uMap.value = tex;
    this.uniforms.uHasMap.value = 1;
  }

  spawn(x, y, z, vx, vy, vz, life, size, grow, r, g, b, a, drag = 1.5, grav = 0) {
    let i;
    if (this.n < this.max) i = this.n++;
    else i = Math.floor(Math.random() * this.max);
    const o = i * S;
    const p = this.p;
    p[o] = x; p[o + 1] = y; p[o + 2] = z; p[o + 3] = vx; p[o + 4] = vy; p[o + 5] = vz;
    p[o + 6] = life; p[o + 7] = 0; p[o + 8] = size; p[o + 9] = grow;
    p[o + 10] = r; p[o + 11] = g; p[o + 12] = b; p[o + 13] = a;
    p[o + 14] = drag; p[o + 15] = grav;
    p[o + 16] = Math.random() * 6.283;
    this.extra[i * 2] = (Math.random() - 0.5) * (this.mode === 'smoke' ? 0.9 : 0.4);
    this.extra[i * 2 + 1] = Math.floor(Math.random() * this.frames);
    return i;
  }

  update(dt) {
    const p = this.p, ex = this.extra;
    const flip = this.mode === 'fire', last = this.frames - 1;
    let w = 0;
    for (let i = 0; i < this.n; i++) {
      const o = i * S;
      const t = p[o + 7] + dt;
      if (t >= p[o + 6]) continue;
      const drag = Math.exp(-p[o + 14] * dt), grav = p[o + 15];
      const vx = p[o + 3] * drag, vy = (p[o + 4] - grav * dt) * drag, vz = p[o + 5] * drag;
      let y = p[o + 1] + vy * dt;
      let vyy = vy;
      if (y < 0.02 && grav > 0) { y = 0.02; vyy = -vy * 0.3; }
      if (w !== i) {
        p.copyWithin(w * S, o, o + S);
        ex[w * 2] = ex[i * 2]; ex[w * 2 + 1] = ex[i * 2 + 1];
      }
      const q = w * S;
      p[q] += vx * dt; p[q + 1] = y; p[q + 2] += vz * dt;
      p[q + 3] = vx; p[q + 4] = vyy; p[q + 5] = vz; p[q + 7] = t;
      const k = t / p[q + 6];
      this.pos[w * 3] = p[q]; this.pos[w * 3 + 1] = p[q + 1]; this.pos[w * 3 + 2] = p[q + 2];
      // the flipbook fades by itself; everything else fades in quickly and out slowly
      const fade = flip ? Math.min(1, k * 12) : k < 0.1 ? k / 0.1 : 1 - (k - 0.1) / 0.9;
      this.col[w * 4] = p[q + 10]; this.col[w * 4 + 1] = p[q + 11]; this.col[w * 4 + 2] = p[q + 12]; this.col[w * 4 + 3] = p[q + 13] * fade;
      this.siz[w] = p[q + 8] + p[q + 9] * t;
      this.aux[w * 2] = p[q + 16] + ex[w * 2] * t;
      this.aux[w * 2 + 1] = flip ? Math.min(last - 0.001, k * last) : ex[w * 2 + 1];
      w++;
    }
    this.n = w;
    this.geo.instanceCount = w;
    for (const nm of ['iPos', 'iCol', 'iSize', 'iAux']) this.geo.attributes[nm].needsUpdate = true;
  }
}

// Bullet tracers and shell streaks: glowing ribbons that always face the camera.
const TVERT = `
attribute vec3 iA;
attribute vec3 iB;
attribute vec4 iCol;
attribute float iW;
uniform float uPx;
varying vec2 vUv;
varying vec4 vColor;
void main() {
  vec3 p = mix(iA, iB, position.x);
  vec3 toCam = cameraPosition - p;
  vec3 side = normalize(cross(iB - iA, toCam) + vec3(1e-6));
  // never thinner than about a pixel and a half, or it shimmers when zoomed out
  float w = max(iW, length(toCam) * uPx);
  p += side * position.y * w;
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
  vUv = vec2(position.x, position.y * 2.0);
  vColor = iCol;
}`;
const TFRAG = `
varying vec2 vUv;
varying vec4 vColor;
void main() {
  float across = 1.0 - abs(vUv.y);
  float core = pow(across, 4.0) * 1.8 + pow(across, 1.5) * 0.4;
  float along = mix(0.1, 1.0, vUv.x * vUv.x);
  gl_FragColor = vec4(vColor.rgb * core * along, vColor.a);
}`;

export class Tracers {
  constructor(max = 320) {
    this.max = max;
    this.list = [];
    const g = new THREE.InstancedBufferGeometry();
    // x along the segment 0..1, y across -0.5..0.5
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([0, -0.5, 0, 1, -0.5, 0, 1, 0.5, 0, 0, 0.5, 0]), 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    this.a = new Float32Array(max * 3);
    this.b = new Float32Array(max * 3);
    this.col = new Float32Array(max * 4);
    this.w = new Float32Array(max);
    const ia = (arr, n) => new THREE.InstancedBufferAttribute(arr, n).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('iA', ia(this.a, 3));
    g.setAttribute('iB', ia(this.b, 3));
    g.setAttribute('iCol', ia(this.col, 4));
    g.setAttribute('iW', ia(this.w, 1));
    g.instanceCount = 0;
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
    this.geo = g;
    this.uniforms = { uPx: { value: 0.0015 } };
    this.mat = new THREE.ShaderMaterial({
      vertexShader: TVERT, fragmentShader: TFRAG, uniforms: this.uniforms,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    });
    this.lines = new THREE.Mesh(g, this.mat);
    this.lines.frustumCulled = false;
    this.lines.renderOrder = 7;
  }
  // travel: the streak runs from muzzle to target; otherwise it stays put and fades (shell trails)
  add(x0, y0, z0, x1, y1, z1, color, life = 0.07, width = 0.028, travel = true) {
    if (this.list.length >= this.max) this.list.shift();
    this.list.push({ x0, y0, z0, x1, y1, z1, color, life, t: 0, width, travel });
  }
  update(dt) {
    this.list = this.list.filter((l) => (l.t += dt) < l.life);
    let i = 0;
    for (const l of this.list) {
      const f = 1 - l.t / l.life;
      let a = 1, b = 0;
      if (l.travel) { a = Math.min(1, (l.t / l.life) * 1.6); b = Math.max(0, a - 0.5); }
      this.a.set([l.x0 + (l.x1 - l.x0) * b, l.y0 + (l.y1 - l.y0) * b, l.z0 + (l.z1 - l.z0) * b], i * 3);
      this.b.set([l.x0 + (l.x1 - l.x0) * a, l.y0 + (l.y1 - l.y0) * a, l.z0 + (l.z1 - l.z0) * a], i * 3);
      const c = l.color, k = l.travel ? 1.6 : 1.2 * f;
      this.col.set([c[0] * k, c[1] * k, c[2] * k, 1], i * 4);
      this.w[i] = l.width * (l.travel ? 1 : 0.6 + 0.4 * f);
      i++;
    }
    this.geo.instanceCount = i;
    for (const nm of ['iA', 'iB', 'iCol', 'iW']) this.geo.attributes[nm].needsUpdate = true;
  }
}
