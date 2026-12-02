// GPU point particles (fire, sparks, smoke, spores) and tracer lines.
import * as THREE from 'three';

const VERT = `
attribute float size;
attribute vec4 rgba;
varying vec4 vColor;
uniform float uScale;
uniform float uMaxPx;
void main() {
  vColor = rgba;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  // big sprites cost fill rate on phones, so cap their size on screen
  gl_PointSize = min(size * uScale / max(0.1, -mv.z), uMaxPx);
  gl_Position = projectionMatrix * mv;
}`;
const FRAG = `
varying vec4 vColor;
uniform float uSoft;
void main() {
  vec2 c = gl_PointCoord - 0.5;
  float d = length(c) * 2.0;
  if (d > 1.0) discard;
  float a = pow(1.0 - d, uSoft);
  gl_FragColor = vec4(vColor.rgb, vColor.a * a);
}`;

export class Particles {
  constructor(max, additive, soft = 1.6) {
    this.max = max;
    this.n = 0;
    this.p = new Float32Array(max * 14); // x y z vx vy vz life t size grow r g b a  (+ drag/grav packed below)
    this.extra = new Float32Array(max * 2);
    const g = new THREE.BufferGeometry();
    this.pos = new Float32Array(max * 3);
    this.col = new Float32Array(max * 4);
    this.siz = new Float32Array(max);
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('rgba', new THREE.BufferAttribute(this.col, 4).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('size', new THREE.BufferAttribute(this.siz, 1).setUsage(THREE.DynamicDrawUsage));
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
    this.uniforms = { uScale: { value: 400 }, uSoft: { value: soft }, uMaxPx: { value: 160 } };
    this.mat = new THREE.ShaderMaterial({
      vertexShader: VERT, fragmentShader: FRAG, uniforms: this.uniforms,
      transparent: true, depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    this.points = new THREE.Points(g, this.mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = additive ? 6 : 5;
    this.geo = g;
  }

  // o: {x,y,z, vx,vy,vz, life, size, grow, r,g,b,a, drag, grav}
  spawn(x, y, z, vx, vy, vz, life, size, grow, r, g, b, a, drag = 1.5, grav = 0) {
    let i;
    if (this.n < this.max) i = this.n++;
    else i = Math.floor(Math.random() * this.max);
    const o = i * 14;
    const p = this.p;
    p[o] = x; p[o + 1] = y; p[o + 2] = z; p[o + 3] = vx; p[o + 4] = vy; p[o + 5] = vz;
    p[o + 6] = life; p[o + 7] = 0; p[o + 8] = size; p[o + 9] = grow;
    p[o + 10] = r; p[o + 11] = g; p[o + 12] = b; p[o + 13] = a;
    this.extra[i * 2] = drag; this.extra[i * 2 + 1] = grav;
  }

  update(dt) {
    const p = this.p, ex = this.extra;
    let w = 0;
    for (let i = 0; i < this.n; i++) {
      const o = i * 14;
      const t = p[o + 7] + dt;
      if (t >= p[o + 6]) continue;
      const drag = Math.exp(-ex[i * 2] * dt), grav = ex[i * 2 + 1];
      const vx = p[o + 3] * drag, vy = (p[o + 4] - grav * dt) * drag, vz = p[o + 5] * drag;
      let y = p[o + 1] + vy * dt;
      let vyy = vy;
      if (y < 0.02 && grav > 0) { y = 0.02; vyy = -vy * 0.3; }
      if (w !== i) {
        const q = w * 14;
        for (let k = 0; k < 14; k++) p[q + k] = p[o + k];
        ex[w * 2] = ex[i * 2]; ex[w * 2 + 1] = ex[i * 2 + 1];
      }
      const q = w * 14;
      p[q] += vx * dt; p[q + 1] = y; p[q + 2] += vz * dt;
      p[q + 3] = vx; p[q + 4] = vyy; p[q + 5] = vz; p[q + 7] = t;
      const k = t / p[q + 6];
      this.pos[w * 3] = p[q]; this.pos[w * 3 + 1] = p[q + 1]; this.pos[w * 3 + 2] = p[q + 2];
      const fade = k < 0.1 ? k / 0.1 : 1 - (k - 0.1) / 0.9;
      this.col[w * 4] = p[q + 10]; this.col[w * 4 + 1] = p[q + 11]; this.col[w * 4 + 2] = p[q + 12]; this.col[w * 4 + 3] = p[q + 13] * fade;
      this.siz[w] = p[q + 8] + p[q + 9] * t;
      w++;
    }
    this.n = w;
    this.geo.setDrawRange(0, w);
    this.geo.attributes.position.needsUpdate = true;
    this.geo.attributes.rgba.needsUpdate = true;
    this.geo.attributes.size.needsUpdate = true;
  }
}

// Short-lived additive line segments for bullets and beams
export class Tracers {
  constructor(max = 256) {
    this.max = max;
    this.list = [];
    const g = new THREE.BufferGeometry();
    this.pos = new Float32Array(max * 6);
    this.col = new Float32Array(max * 6);
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('color', new THREE.BufferAttribute(this.col, 3).setUsage(THREE.DynamicDrawUsage));
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
    this.geo = g;
    this.lines = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }));
    this.lines.frustumCulled = false;
    this.lines.renderOrder = 7;
  }
  add(x0, y0, z0, x1, y1, z1, color, life = 0.07) {
    if (this.list.length >= this.max) this.list.shift();
    this.list.push({ x0, y0, z0, x1, y1, z1, color, life, t: 0 });
  }
  update(dt) {
    this.list = this.list.filter((l) => (l.t += dt) < l.life);
    let i = 0;
    for (const l of this.list) {
      const f = 1 - l.t / l.life;
      // the visible streak travels from muzzle to target
      const a = Math.min(1, l.t / l.life * 1.6), b = Math.max(0, a - 0.45);
      const ax = l.x0 + (l.x1 - l.x0) * b, ay = l.y0 + (l.y1 - l.y0) * b, az = l.z0 + (l.z1 - l.z0) * b;
      const bx = l.x0 + (l.x1 - l.x0) * a, by = l.y0 + (l.y1 - l.y0) * a, bz = l.z0 + (l.z1 - l.z0) * a;
      this.pos.set([ax, ay, az, bx, by, bz], i * 6);
      const c = l.color;
      this.col.set([c[0] * f * 0.4, c[1] * f * 0.4, c[2] * f * 0.4, c[0] * f * 2, c[1] * f * 2, c[2] * f * 2], i * 6);
      i++;
    }
    this.geo.setDrawRange(0, i * 2);
    this.geo.attributes.position.needsUpdate = true;
    this.geo.attributes.color.needsUpdate = true;
  }
}
